# Invertr

Invertr (formerly Film Negative Guide, FNG) is a desktop app for macOS and Windows that turns camera scans of color film negatives into finished positives. It imports RAW, TIFF, JPEG or PNG scans as a roll or as loose frames, finds each frame's corners on its own, converts the negatives to positives with roll-wide and per-frame adjustments, and exports them with presets.

## Prerequisites

- macOS: Xcode command line tools; no Homebrew LibRaw. LibRaw 0.22.2 is vendored in `crates/fng-engine/vendor/LibRaw` and compiled with the engine on macOS and iOS (see its `NOTICE.md`).
- Windows: see [Windows](#windows) below
- Rust (stable, with Cargo)
- Node
- pnpm

## Run, test, build, sample check

```sh
# Run the app
pnpm -C app tauri dev

# Test (the whole suite)
cargo test --workspace && pnpm -C app test

# Build check: the debug app bundle only (disk-image packaging is out of scope)
pnpm -C app tauri build --debug --bundles app

# Real-sample check: detects and converts every scan in the folder into target/fng-samples
FNG_SAMPLES="/Users/jonmoses/film-negative-guide/samples" cargo test -p fng-cli --test samples -- --ignored --nocapture

# Speed check: imports the 36 samples as one roll, then exports 4 frames with Highest Quality
FNG_SAMPLES="/Users/jonmoses/film-negative-guide/samples" cargo test -p fng-app --test speed -- --ignored --nocapture
```

## Windows

Windows x64 builds the same app from the same code; CI (`.github/workflows/ci.yml`, job `windows`) builds, tests and packages it on every push to `main` and `windows-port` and on pull requests.

Prerequisites:

- Visual Studio 2022 Build Tools with "Desktop development with C++" (MSVC and the Windows SDK)
- Rust stable, MSVC toolchain (`x86_64-pc-windows-msvc`)
- Node and pnpm
- LibRaw through vcpkg, built for the static C runtime:

```powershell
git clone https://github.com/microsoft/vcpkg C:\vcpkg
C:\vcpkg\bootstrap-vcpkg.bat
C:\vcpkg\vcpkg install libraw:x64-windows-static
$env:VCPKG_ROOT = "C:\vcpkg"
```

`.cargo/config.toml` builds Windows with `+crt-static`, so the `vcpkg` crate links the `x64-windows-static` LibRaw (and its lcms2, jasper and zlib) into the executable; the installed app needs no LibRaw DLL and no Visual C++ redistributable. CI uses `.github/vcpkg-triplets/x64-windows-static.cmake` (release libraries only) to save build time.

Build and test exactly as above (`cargo test --workspace`, `pnpm -C app test`, `pnpm -C app tauri dev`). The installer:

```powershell
pnpm -C app tauri build --bundles nsis
# target\release\bundle\nsis\Invertr_<version>_x64-setup.exe
```

It installs per user (no administrator rights) and downloads the WebView2 runtime only if Windows lacks it. It is not signed, so SmartScreen warns on first run. CI uploads it as the artifact `film-negative-guide-windows-x64-setup`: `gh run download <run-id> -n film-negative-guide-windows-x64-setup`.

On Windows the app keeps the native title bar, shortcuts use Ctrl where macOS uses Cmd, and "Show in Explorer" replaces "Show in Finder". Settings live in `%APPDATA%\com.filmnegativeguide.fng\config.json`; the library defaults to `<Pictures>\Invertr` (or `<Pictures>\Film Negative Guide` when only that folder exists).

CI also decodes one real RAW, a CC0 Fujifilm FinePix S5000 RAF from raw.pixls.us, under a non-ASCII folder (`FNG_RAW_SAMPLE=<file> cargo test -p fng-engine raw_sample -- --ignored`).

## App Store

Invertr is sold on the Mac App Store and the iPad App Store under the owner's personal Apple Developer account, as one universal purchase: free, with exports capped at 1600 pixels on the long edge until the $19.99 non-consumable `com.filmnegativeguide.fng.unlock`. Listing text, privacy answers, review notes and the one-time account steps are in `appstore/metadata/` (start with its `README.md`).

```sh
# Mac App Store package: dist-appstore/Invertr.pkg (universal-apple-darwin, sandboxed)
APPLE_TEAM_ID=<team> APPLE_PROVISIONING_PROFILE_MAC=<path/to/profile.provisionprofile> scripts/appstore/build-mac.sh

# iPad package: dist-appstore/Invertr.ipa (Xcode signs automatically with the team)
APPLE_TEAM_ID=<team> scripts/appstore/build-ipad.sh

# iPad simulator build, no signing needed
pnpm -C app tauri ios build --target aarch64-sim --debug
```

Environment variables (none is committed; the scripts stop with a message when a required one is missing):

| Variable | Used by | Meaning |
| --- | --- | --- |
| `APPLE_TEAM_ID` | both | The Apple Developer team ID of the owner's personal account (required) |
| `APPLE_PROVISIONING_PROFILE_MAC` | `build-mac.sh` | Path to the Mac App Store provisioning profile (required) |
| `APPLE_SIGNING_IDENTITY_APP` | `build-mac.sh` | Signs the app; default `3rd Party Mac Developer Application` |
| `APPLE_SIGNING_IDENTITY_INSTALLER` | `build-mac.sh` | Signs the pkg; default `3rd Party Mac Developer Installer` |

`build-ipad.sh` passes `APPLE_TEAM_ID` to Tauri as `APPLE_DEVELOPMENT_TEAM`. Upload both packages with Transporter. The simulator build needs the iOS Simulator runtime that matches the installed Xcode's SDK (`xcodebuild -downloadPlatform iOS`).

The iPad build needs Rust's `llvm-tools` component (`rustup component add llvm-tools`): on Xcode 27 the Swift plugins' entry points stay hidden without it and the link fails with undefined `init_plugin_*` symbols. The team is the owner's personal one, `3LVC33G4FB`; Xcode, signed in to that account, makes the distribution certificate and profile itself. To send a build to TestFlight, raise the build number in `app/src-tauri/tauri.conf.json` (`version`), run `build-ipad.sh`, then upload the archive with Xcode's account:

```sh
xcodebuild -exportArchive -archivePath app/src-tauri/gen/apple/build/fng-app_iOS.xcarchive \
  -exportOptionsPlist <plist with method app-store-connect, destination upload, teamID 3LVC33G4FB> \
  -exportPath /tmp/invertr-upload -allowProvisioningUpdates
```

For the Mac, `APPLE_TEAM_ID=3LVC33G4FB scripts/appstore/testflight-mac.sh` builds the sandboxed app (Apple silicon only for now), wraps it in an Xcode archive and uploads it; Xcode makes the Mac App Store certificate and profile itself.

App Store Connect: app "Invertr – Negative Converter" (id 6850012546, SKU `invertr`, iOS and macOS); TestFlight internal group "Owner" with automatic distribution.

## Speed

Measured with the speed check above (test profile, unoptimized, on the owner's Mac):

| Step | Limit | Measured |
| --- | --- | --- |
| Import 36 RAF scans as one roll | 108 s | 46.1 s total, mean `frame_ms` 5029 |
| Export 4 frames, Highest Quality (16-bit TIFF, full size) | 40 s | 27.6 s |

Import decodes each RAW at half size for its proxy, on 4 threads; only one LibRaw call runs at a time. Export decodes at full size, on 2 threads. The `fng` CLI does the same: `detect`, `convert` and `batch` detect and analyze on a half-size decode and decode at full size only for the written positive.

## Auto-rotate

After a frame is detected and converted at import, the orientation model in `crates/fng-orient` (a small MobileNetV3-large trained for this project, run by a few hundred lines of plain Rust in `src/net.rs`; see `crates/fng-orient/model/NOTICE.md` and `crates/fng-orient/training/`) looks at the positive, turned four ways. When it is confident (0.86 or more) the frame's rotation is set upright; otherwise the frame is left as scanned and the Frame screen shows "Check rotation". The Frame screen's More menu has "Auto-rotate roll" (frames turned by hand are skipped) and "Rotation is right". It adds about 0.12 s per frame to an import (release build) and about 6 MB to the app binary (the 6 MB model and its code).

```sh
# Which way up: prints <file> <turn> <confidence> per image
cargo run --release -p fng-cli -- orient <image>...

# Real scans end to end: imports them with the model and writes each frame's preview to the folder
FNG_ORIENT_SCANS="<scan>:<scan>" FNG_ORIENT_OUT=<folder> cargo test --release -p fng-app --test orient -- --ignored --nocapture
```

## Lightroom Classic plug-in

`lightroom/` holds a Lightroom Classic plug-in that converts negatives in place on the raw, with the `fng-lr` helper (`crates/fng-lr`). `lightroom/build.sh` builds it into `lightroom/dist/FilmNegativeGuide.lrplugin`; lightroom/README.md says how to install, use and test it. The engine's `raw` feature (default on) gates LibRaw; `fng-lr` builds without it.

## Shortcuts

`mod` is Cmd on macOS and Ctrl on Windows; the labels in the app follow the platform. Keys typed into a text field are ignored except `mod` combinations.

| Screen | Key | Action |
| --- | --- | --- |
| Frame | Left / Right | Previous / next frame |
| Frame | Enter | Confirm the frame |
| Frame | Esc | Deselect the corner |
| Frame | Tab / Shift+Tab | Next / previous corner (with a corner selected) |
| Frame | Arrows / Shift+Arrows | Nudge the selected corner 1 / 10 pixels |
| Frame | L | Loupe |
| Frame | G | Thirds grid |
| Frame | P | Show the result |
| Frame | D | Detect again |
| Color | Left / Right | Previous / next frame |
| Color | \ (hold) | Show the negative |
| Color | Z | Fit / 100% |
| Color | J | Clipping |
| Color | G | Grid |
| Color | I | Readout |
| Color | mod+Z / Shift+mod+Z | Undo / redo |
| Color | mod+C / mod+V | Copy / paste the adjustments |
| Color | Shift+mod+T | Tuning panel |
| Filmstrip | Left / Right | Previous / next frame |

## Library layout

```
<library_root>/                      default: <Pictures>/Invertr (or <Pictures>/Film Negative Guide when only that exists)
  Rolls/<Roll Name>/roll.json
  Rolls/<Roll Name>/Originals/<copied files>
  Rolls/<Roll Name>/Exports/<Preset Name>/<exported files>
  Frames/roll.json                   the loose-frames collection, id "loose"
  Frames/Originals/
  Frames/Exports/<Preset Name>/
  .cache/<roll_id>/<frame_id>.tif    16-bit RGB proxy, long edge 1600
```

Settings live in `<config_dir>/com.filmnegativeguide.fng/config.json` (`~/Library/Application Support` on macOS, `%APPDATA%` on Windows).

## Tuning panel

Cmd+Shift+T shows or hides the hidden `Tuning` panel, which switches the clip rule live:

- **Same offset** (`offset`): every channel's white and black points move inward by the same amount, the vividness divided by 100.
- **Same fraction of width** (`width_fraction`): every channel's white and black points move inward by the same fraction of that channel's range.
- **Same share of pixels** (`pixel_share`): every channel clips the same share of its pixels at white and at black.

## Frame detection changes from the real samples

Running the sample check on the owner's 36 scans (11 `lomography92`, 11 `kodakGold200`, 14 `MegaExpiredFilm`) first gave 5 of 11 `auto` on `lomography92`. On several medium-format frames the right or left side landed on the outer edge of the film-base strip instead of on the picture.

- **Base level per side (step 5).** The base level used to be one value for the whole opening. On the real scans the backlight and the film base are uneven: the top and bottom strips of a 120 frame read about 0.73 while the side strips read about 0.63, and the holder pegs inside the opening box pushed the global level up further. With `BORDER_RATIO` 0.90 the side strips then stopped counting as border-like, and the side fell back to the box edge. Each side now takes its base level (the `BASE_PERCENTILE` quantile of the bright-mask pixels) from the pixels its own scanlines cross. This changes no Task 3 test.
- **`INLIER_PX` 2.0 to 3.0.** Medium-format film is not perfectly flat in the holder, so its picture edges bow by a pixel or two at working resolution.
- **`MIN_CONFIDENCE` 0.5 to 0.4.** Where the picture is as bright as the film base next to it, some scanlines can't find the edge and become outliers, even though the fitted line is right. At 0.4 the frames whose lines are visibly correct report `auto`. The three that stay `needs_review` (`_DSF9292` and `_DSF9293` of `kodakGold200`, `_DSF9325` of `lomography92`, all with confidence 0.39 or lower) are the ones whose top edge is visibly tilted into the picture.

- **Side trim for 35mm (after step 9, new constant `HOLDER_RATIO = 1.25`).** On the 35mm strip the left and right scanlines meet no border-like pixel, so step 6 put those sides on the opening box edge. That edge is set by the bare light above and below the tilted strip, so it lies outside the film gate: the holder and the gate's glowing edge were inside the frame, and the crop was a parallelogram with vertical sides that sheared the picture about 3.5 degrees. Now, when the sprocket trim saw bare light, each side whose points are mostly the box edge is made perpendicular to the fitted top and bottom (so the frame is a rotated rectangle) and moved inward past the run of columns, from the outer end, that hold holder pixels: at least `HOLDER_RATIO` times the frame's median luma and its median blue-to-red ratio (the film is orange, the holder glow is not). A gap of more than `RUN` columns ends the run, so bright parts of the picture further in are not trimmed. Test `frame_strip_holder_glow` (and its tilted twin) covers it; no other Task 3 test changed.

Result: `lomography92` 10 of 11 `auto`, `kodakGold200` 9 of 11 `auto`, `MegaExpiredFilm` 14 of 14 `auto`, and no bare-light pixel inside the quadrilateral on any of the 14 35mm frames.

## Converted frames at the default inset (0.01)

- `lomography92`: 11 of 11 look right, with no white or black border at the edges.
- `kodakGold200`: 9 of 11 look right. `_DSF9300` keeps a thin white line of film base along the bottom, and `_DSF9302` keeps a thin black line along the left.
- `MegaExpiredFilm`: 13 of 14 look right. Since the side trim the left and right sides sit on the film inside the gate, with no holder band, and the picture is rotated, not sheared. `DSCF1570` still shows the end of the strip (film base and the gap past it) at the left. The 35mm scan holds about one and a half pictures across the strip, so the crop is not one picture anyway.
