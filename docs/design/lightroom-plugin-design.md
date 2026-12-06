# Lightroom Classic plugin: convert negatives without leaving raw

## What the owner asked for
"As simple and user friendly as possible, which means not converting to TIFF and keeping it raw for people to do their own edits on later."

## Approach
The plugin never makes a new file. For each selected negative scan it writes Lightroom develop settings onto the photo itself: one inverted tone curve per color channel, placed on that frame's own black and white points, and a crop to the detected frame. The raw stays raw; everything is undoable in Lightroom's History and removable with one command.

Lightroom's SDK gives a plugin no pixel access, so the plugin asks Lightroom for a small JPEG rendering of the photo and hands it to a helper program built from FNG's engine, which measures it and prints the settings to apply.

```mermaid
sequenceDiagram
  participant U as Photographer
  participant P as FilmNegativeGuide.lrplugin (Lua)
  participant L as Lightroom Classic
  participant H as fng-lr helper (Rust)
  U->>P: Library > Plug-in Extras > Convert Negatives
  P->>L: for each photo: apply neutral base (linear curves, no crop)
  P->>L: requestJpegThumbnail(1024)
  L-->>P: JPEG bytes
  P->>H: fng-lr analyze <jpeg> --json
  H-->>P: curves R,G,B + crop + notes
  P->>L: applyDevelopSettings(curves, crop), one history step
  P-->>U: summary: converted n, skipped m (why)
```

## Parts
| Part | Where | Job |
|---|---|---|
| `fng-lr` | `crates/fng-lr` (new binary crate) | `fng-lr analyze <image> [--no-crop] --json`: decode a JPEG/TIFF/PNG, find the frame, measure tones inside it (the engine's `analyze_inner`, neutral profile from `Tuning::default()`), print JSON. No LibRaw: it must run on any Mac or Windows PC with no installed libraries. |
| `fng-engine` feature `raw` | `crates/fng-engine` | Default on. With it off, the C++ shim and LibRaw are not compiled or linked and RAW files return `EngineError::Unsupported`. `fng-lr` depends on the engine with `default-features = false`. |
| `FilmNegativeGuide.lrplugin` | `lightroom/FilmNegativeGuide.lrplugin/` | Lua plugin for Lightroom Classic (SDK 6.0 minimum, so LrC 6 and later). |
| `lightroom/build.sh` | | Builds `fng-lr` (release) and assembles `dist/FilmNegativeGuide.lrplugin` with the helper under `bin/mac/fng-lr` (and `bin/win/fng-lr.exe` when given). |
| `lightroom/README.md` | | Install, use, limits. |

## Helper output (exact)
```json
{
  "version": 1,
  "curves": { "red": [0,255, ...], "green": [...], "blue": [...] },
  "crop": { "left": 0.031, "top": 0.022, "right": 0.969, "bottom": 0.978, "angle": 0.0, "confidence": 0.94 } ,
  "frame_status": "auto",
  "notes": []
}
```
- A curve is a flat list of x,y pairs, 0..255, x strictly increasing, in the form Lightroom's `ToneCurvePV2012Red/Green/Blue` settings take. The curve maps a rendered negative value v to the positive: with `x = 1 - v/255`, `y = clamp((x - black) / (white - black), 0, 1)`, sampled at 16 evenly spaced x plus the two points where it meets 0 and 1, so the straight section is exact and both ends are flat. Black and white are the engine's `levels()` for zero adjustments.
- `crop` is null when the frame was not found with confidence (`frame_status` `needs_review`) or `--no-crop` was given. Values are fractions of the image; the plugin converts them to Lightroom's `CropLeft/Top/Right/Bottom` and `CropAngle` and sets `HasCrop`.
- Errors: non-zero exit and one line on stderr.
- As built, the JSON also carries `"size": [w, h]` (the analyzed image in pixels) and `crop.corners` (TL, TR, BR, BL of the crop rectangle in fractions of the unturned image), which the plugin converts to Lightroom's corner-and-angle crop for the photo's orientation. `--no-crop` still measures on the detected frame; only the crop is left out.

## Plugin behavior
- Menu, under Library > Plug-in Extras and File > Plug-in Extras:
  - **Convert Negatives**: all selected photos. Progress bar with cancel (`LrProgressScope`). Skips videos and virtual-copy edge cases it cannot write to. Ends with one dialog: converted, skipped and why.
  - **Convert Negatives (no crop)**.
  - **Remove Conversion**: sets the three channel curves back to linear and removes the crop the plugin set, only on photos the plugin converted.
- Per photo, inside `catalog:withWriteAccessDo` with an undo name "Film Negative Guide: Convert":
  1. Apply the neutral base so the measurement sees the negative itself: `ToneCurvePV2012`, `...Red`, `...Green`, `...Blue` all linear `{0,0,255,255}`, `ToneCurveName2012 = "Linear"`, crop removed, and the Basic tone sliders the photo has are left alone.
  2. `photo:requestJpegThumbnail(1024, 1024, cb)`. Lightroom may first return a stale or small cached preview: keep the callback's holder alive, wait until a result at least 512 px on its long edge arrives, time out after 20 s with a "preview not ready" skip.
  3. Write the bytes to a temp file (`LrPathUtils.getStandardFilePath("temp")`), run the helper with `LrTasks.execute`, output redirected to a second temp file, read and parse it (a small JSON reader in Lua is included; no external Lua libraries), delete both files.
  4. Apply the curves and crop. Mark the photo with the plugin's custom metadata field `fngConverted = "1"` and the helper's version, so Remove Conversion and re-runs know.
- Re-running Convert on a converted photo starts from step 1, so it is idempotent. As built, step 1 is skipped when the photo already has linear curves and no crop, so a fresh conversion is one history step; the rendering is fetched outside the write gate, and if a later step fails the curves and crop from before step 1 are put back.
- Helper lookup: `bin/mac/fng-lr` or `bin/win/fng-lr.exe` inside the plugin folder; the path is quoted for spaces; on macOS the plugin clears the quarantine flag on its own helper with `xattr -d com.apple.quarantine` if present, ignoring failure.
- No network access, nothing sent anywhere, no license check.

## Known limits (go in the README, plainly)
- Not tested in Lightroom: the build machine has none. First run may need fixes.
- After conversion Lightroom's Exposure, Highlights, Shadows, Whites and Blacks sliders work in reverse on the picture, and Temperature and Tint are inverted too, because Lightroom still sees a negative under the curve. This is inherent to converting inside Lightroom without making a new file.
- The measurement is made on Lightroom's rendering with the photo's current profile and Basic settings; changing those afterwards shifts the result, so convert first, or convert again.
- Lightroom Classic only. The cloud Lightroom has no plugin interface for this.

## Test cases
- `fng-lr analyze` on a generated negative (known black and white points per channel, known border): curves hit 0 and 255 at the expected inputs within 1 level, x strictly increasing, 0..255, at most 20 points per channel; crop within 1% of the known frame.
- `--no-crop` prints `"crop": null`; a blank image prints `frame_status: needs_review` and `crop: null` but still prints curves.
- Unsupported input (a RAW file name) exits non-zero with a one-line message.
- `cargo build -p fng-lr --release` links no LibRaw (`otool -L` on macOS shows only system libraries).
- `cargo test --workspace` still passes with the `raw` feature on by default.
- Lua: every `.lua` file passes `luac -p` (Lua 5.1 syntax, which Lightroom uses); the JSON reader and the curve/crop conversion functions are pure Lua modules with a small test script run under a stock `lua` 5.1-compatible interpreter (LuaJIT or lua5.1) with the `Lr*` namespaces stubbed.
