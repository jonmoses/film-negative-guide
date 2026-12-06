# Film Negative Guide for Lightroom Classic

A Lightroom Classic plug-in that converts camera scans of color negatives in place. It makes no new file: for each selected photo it writes one inverted tone curve per color channel, set on that frame's own black and white points, and a crop to the detected frame, onto the photo's develop settings. The raw stays raw, and you can keep editing it. Every change is a step in Lightroom's History, and **Remove Conversion** takes it off again.

Lightroom gives a plug-in no pixel access. The plug-in therefore asks Lightroom for its JPEG rendering of the photo (about 1024 pixels) and passes it to `fng-lr`, a small helper built from Film Negative Guide's engine. The helper finds the frame, measures the tones inside it with the app's neutral automatic profile, and prints the curves and crop as JSON. Nothing is sent over the network.

## Install

1. Build it (see below), or take the `FilmNegativeGuide.lrplugin` folder you were given.
2. Put `FilmNegativeGuide.lrplugin` somewhere permanent, for example `~/Library/Application Support/Adobe/Lightroom/Modules/` on a Mac or `%APPDATA%\Adobe\Lightroom\Modules\` on Windows. Lightroom loads plug-ins from that `Modules` folder automatically.
3. Alternatively, in Lightroom open **File > Plug-in Manager**, click **Add**, and choose the `FilmNegativeGuide.lrplugin` folder.

## Use

Select one or more negative scans in the Library, then choose one of these commands under **Library > Plug-in Extras** (or **File > Plug-in Extras**):

- **Convert Negatives**: converts the photos and crops them to the frame.
- **Convert Negatives (no crop)**: converts the photos and leaves them uncropped.
- **Remove Conversion**: sets the three channel curves back to linear and removes the crop the plug-in set. It only acts on photos this plug-in converted.

A progress bar with Cancel shows while the plug-in works. One dialog at the end lists how many photos were converted, which ones were converted without a crop, and which were skipped and why.

Converting a photo again starts from its negative again, so a second run gives the same result.

## Known limits

- **Not tested in Lightroom.** The build machine has no Lightroom, so the first run may need fixes. See "Unverified" below and the checklist at the end.
- **Some sliders work in reverse.** After a conversion, Lightroom's Exposure, Highlights, Shadows, Whites and Blacks act backwards on the picture, and so do Temperature and Tint. Lightroom still sees a negative under the curves, and this is unavoidable when converting inside Lightroom without making a new file. Use the Tone Curve, HSL and Color Grading panels, or the curves themselves, for further edits.
- **Convert before editing.** The measurement is made on Lightroom's rendering with the photo's current profile and Basic panel settings. If you change those afterwards, the result shifts: convert first, or convert again.
- **The master curve is reset.** A conversion sets the master Point Curve (`ToneCurvePV2012`) to linear. Edits you made in the parametric curve are left alone.
- **Lightroom Classic only.** The cloud-based Lightroom has no plug-in interface for this.

## Build and test

```sh
lightroom/build.sh                       # macOS helper only
lightroom/build.sh path/to/fng-lr.exe    # also include a Windows helper built on Windows
```

`build.sh` does the following:

- Runs `cargo build -p fng-lr --release`. Built on its own like this, the engine's `raw` feature is off, so the helper links no LibRaw. The script checks this with `otool -L` and stops if the helper links anything outside the system.
- Checks the syntax of every `.lua` file with `luajit -bl` and runs the Lua tests.
- Assembles `lightroom/dist/FilmNegativeGuide.lrplugin`, with the helper at `bin/mac/fng-lr` and, if you passed one, `bin/win/fng-lr.exe`.

The `dist/` folder is ignored by git.

To build the Windows helper, run `cargo build -p fng-lr --release` on Windows (the helper has no native dependencies) and pass the resulting `target\release\fng-lr.exe` to `build.sh`.

Tests:

```sh
cargo test -p fng-lr                     # curves, crop, command line, and the rendering check
cargo test -p fng-lr -- --ignored        # release build links no LibRaw (otool -L)
luajit lightroom/tests/run.lua           # Lua modules, and the glue with Lightroom stubbed
FNG_LR_HELPER=lightroom/dist/FilmNegativeGuide.lrplugin/bin/mac/fng-lr \
FNG_LR_JPEG=some-negative.jpg luajit lightroom/tests/run.lua   # glue + the real helper
```

The rendering check (`curves_reproduce_the_engine_conversion`) applies the helper's three curves to a synthetic negative as 8-bit lookups, with linear interpolation between the curve's points, and compares the result with the engine's own `convert` at zero adjustments. The mean difference must be under 2 levels of 255, and is about 0.2.

## Helper

`fng-lr analyze <image> [--no-crop] [--json]` reads a JPEG, TIFF or PNG and refuses RAW files. On success it prints one line of JSON. On error it exits non-zero and prints one line to stderr. The JSON looks like this:

```json
{"version":1,
 "curves":{"red":[0,255,17,255,...],"green":[...],"blue":[...]},
 "crop":{"left":0.27,"top":0.118,"right":0.786,"bottom":0.901,"angle":-0.22,
         "corners":[[0.269,0.120],[0.785,0.117],[0.787,0.899],[0.271,0.902]],"confidence":0.64},
 "frame_status":"auto","size":[1024,684],"notes":[]}
```

**Curves.** Each curve is a flat list of whole-number x,y pairs from 0 to 255, with x strictly increasing and at most 20 points. It maps a rendered negative value `v` to `y = clamp((1 - v/255 - black) / (white - black), 0, 1)`, where black and white are the engine's `levels()` with `Tuning::default()` and zero adjustments, measured by `analyze_inner` on the detected frame.

The curve is sampled at 16 evenly spaced inputs. For each point where the line meets 0 or 255, the whole inputs on both sides of that point are added as well.

**Crop.** The crop describes the image as it was given, upright as displayed:

- `angle` is in degrees, positive when the frame is turned clockwise.
- `left`, `top`, `right` and `bottom` describe the rectangle in the image turned straight about its center.
- `corners` gives the same rectangle's TL, TR, BR and BL corners as fractions of the unturned image. The plug-in uses these.
- The rectangle is the largest axis-aligned one inside the detected quadrilateral once it is straightened, trimmed by 1% on each side, as in the app's default inset.

`crop` is `null` with `--no-crop`, or when the frame was not found with confidence (`frame_status` is then `needs_review`). In that case the tones are measured on the middle of the whole image.

## SDK facts this rests on

The following were confirmed in the Lightroom Classic SDK API Reference (the HTML reference that ships with the SDK, mirrored at https://github.com/Jovenjr/lightroom-sdk-docs/tree/main/API%20Reference/modules) or in the SDK Programmers Guide:

- **Info.lua keys**
  - `LrSdkVersion`, `LrSdkMinimumVersion`, `LrToolkitIdentifier`, `LrPluginName`, `LrMetadataProvider` and `VERSION` (`{major, minor, revision, build, display}`).
  - `LrLibraryMenuItems` puts items under Library > Plug-in Extras, and `LrExportMenuItems` under File > Plug-in Extras. Items take `title`, `file` and `enabledWhen = "photosSelected"`.
- **Metadata provider:** fields without a `title` are hidden ("useful for storing private, per-image plug-in information").
- **Plug-in properties:** `photo:setPropertyForPlugin` must be called inside a `withWriteAccessDo` gate, and `photo:getPropertyForPlugin` needs no gate.
- **Catalog**
  - `catalog:withWriteAccessDo(actionName, func, timeoutParams)`. With `timeoutParams` it returns `"executed"`, `"queued"` or `"aborted"`.
  - `catalog:getTargetPhotos()` returns the selection, or the whole filmstrip when nothing is selected. The menu items are only enabled with a selection.
- **Photo calls**
  - `photo:applyDevelopSettings(settings, historyName)` (SDK 6.0, so 6.0 is the minimum).
  - `photo:getDevelopSettings()`, which includes `orientation` (a string) and `ToneCurvePV2012*` (SDK 4.0).
  - `photo:requestJpegThumbnail(w, h, callback)` (SDK 5.0). Sizes are minimums, and the returned request must be held until the callback has run.
  - `photo:getRawMetadata("isVideo")`, `photo:getFormattedMetadata("fileName")` and `photo.localIdentifier` (SDK 4.0).
- **Tasks and shell commands**
  - `LrTasks.execute(cmd)` returns the shell's exit status.
  - On Windows the whole command line must be wrapped in one more pair of double quotes (Programmers Guide, and the SDK sample `creatorfilter`).
  - `LrTasks.sleep` and `LrTasks.pcall`.
- **Progress, dialogs and context**
  - `LrFunctionContext.postAsyncTaskWithContext(name, func)`.
  - `LrDialogs.attachErrorDialogToFunctionContext` and `LrDialogs.message(message, info, style)`.
  - `LrProgressScope{title, functionContext}` with `setCancelable`, `isCanceled`, `setCaption`, `setPortionComplete(done, total)` and `done`.
- **Dates, paths and files**
  - `LrDate.currentTime()`, which returns seconds.
  - `LrPathUtils.getStandardFilePath("temp")`.
  - `LrFileUtils.exists`, `readFile` and `delete`. The SDK has no write function, so the plug-in uses `io.open`.
- **Environment:** `_PLUGIN.path`, `WIN_ENV` and `MAC_ENV`, and Lua 5.1.

## Unverified

None of the following could be confirmed from Adobe's documentation. Each entry says what the plug-in assumes.

1. **Crop coordinate space.** The plug-in assumes `CropLeft`, `CropTop`, `CropRight` and `CropBottom` are fractions of the image in its stored orientation, before the `orientation` setting is applied. It also assumes `(CropLeft, CropTop)` is the top-left corner and `(CropRight, CropBottom)` the bottom-right corner of the turned crop rectangle, not a bounding box. These assumptions come from darktable's Lightroom import (`src/develop/lightroom.c`), from John R. Ellis's `Crop.lua` (in the Focus-Points plug-in), and from the measurements in the autocrop-lr project's notes. The three sources agree. The conversion is `FngSettings.crop`.
2. **`CropAngle` sign.** The plug-in assumes a positive angle means the crop rectangle is turned clockwise in stored-image coordinates, which is Ellis's convention. If crops come out tilted the wrong way, set `FngSettings.ANGLE_SIGN = -1`.
3. **Mirrored photos.** For orientations `BA`, `CB`, `DC` and `AD`, the plug-in computes the angle in stored coordinates, which reverses its sign. That follows Ellis; autocrop-lr reported that LrC 15 does not reverse it. Crops on mirrored photos are the least certain.
4. **Orientation codes.** The plug-in maps the codes to EXIF orientations as follows: `AB` 1, `BA` 2, `CD` 3, `DC` 4, `AD` 5, `BC` 6, `CB` 7, `DA` 8. Ellis and LrGenius agree on `AB`, `BC`, `CD` and `DA`; the mirrored codes are inferred.
5. **`HasCrop = true` is needed, and `CropConstrainToWarp = 0` is harmless.** Neither key is in the SDK reference. The plug-in writes both.
6. **Curve values.** The plug-in assumes Lightroom accepts per-channel curves through `applyDevelopSettings` as flat lists of whole numbers 0..255, including falling (inverted) curves. In the interface, an inverted curve is the usual way to invert a negative.
7. **Curve interpolation.** Lightroom's point curve is probably a smooth spline through the points, not straight lines between them. The helper adds points on both sides of each corner of the curve, so the spline should stay close to the straight line. It may overshoot slightly near the corners, where Lightroom clips the output to 0..255. The rendering check uses linear interpolation.
8. **Both curve families.** Newer LrC versions also keep `ExtendedToneCurvePV2012`, `...Red`, `...Green` and `...Blue`, and versions differ in which family they honor on apply. The plug-in writes both families with the same points, plus `EnableToneCurve = true` and `ToneCurveName2012 = "Custom"`.
9. **Color space of the measurement.** The helper measures Lightroom's JPEG preview, which is assumed to be sRGB. The point curve is applied in Lightroom's internal working space, which is not sRGB, so per-channel values differ somewhat for strongly colored areas such as the orange mask. A slight color cast after conversion would come from this. Converting the preview to Lightroom's working space before measuring would be the fix.
10. **The preview reflects the settings just applied.** After the neutral base is applied, the plug-in keeps asking for a preview until it gets one different from the one taken before (or 20 s pass). It assumes `requestJpegThumbnail` re-renders after `applyDevelopSettings`.
11. **Preview orientation.** The JPEG is assumed to be upright as displayed, with no EXIF orientation tag left to apply. The helper does not read EXIF orientation.
12. **Write gate.** The plug-in assumes `applyDevelopSettings` works inside `withWriteAccessDo` from the Library module; the reference does not say whether the gate is required. The plug-in fetches the preview outside the gate.
13. **Windows.** The plug-in assumes `bin\win\fng-lr.exe` runs without a console window flashing. That is untested, as is the whole plug-in on Windows.

## First run in Lightroom: checklist

1. Copy `lightroom/dist/FilmNegativeGuide.lrplugin` to `~/Library/Application Support/Adobe/Lightroom/Modules/`, or anywhere else and add it with **File > Plug-in Manager > Add**.
2. In **Plug-in Manager**, check that "Film Negative Guide" is listed as **Installed and running**, with no error under it.
3. Import or pick two or three raw negative scans, ideally one landscape and one shot in portrait orientation (so its `orientation` is `BC` or `DA`). Make a virtual copy of each as a backup.
4. Select them in Library and choose **Library > Plug-in Extras > Convert Negatives**.
5. Look for the following:
   - **Progress bar:** one shows, and a dialog at the end says "Converted N photos."
   - **Positive:** each photo turns positive, with neutral colors and no strong cast.
   - **Tone Curve panel:** Develop > Tone Curve, Point Curve, Red/Green/Blue shows falling curves.
   - **Crop:** the crop sits on the picture inside the film border, straight, on both the landscape and the portrait photo.
   - **History:** it shows "Film Negative Guide: Convert".
6. Run **Convert Negatives** again on the same photos. The result should be the same.
7. Run **Remove Conversion**. The photos should go back to negatives, uncropped.
8. If something fails, report back:
   - The dialog text, or a screenshot of the error.
   - Your Lightroom Classic version (Help > System Info, first lines).
   - The photo's orientation. For a photo that cropped wrongly, say whether the crop was mirrored, rotated 90 degrees, tilted the wrong way, or in the wrong place.
   - Whether the Tone Curve panel shows the Red/Green/Blue curves at all.
   - Any error text Plug-in Manager shows under the plug-in (its status section), copied exactly.
