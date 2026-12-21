# Film Negative Guide (FNG)

docs/PROJECT.html says what the project is; docs/NOW.md says what is in flight; README.md says how to run and test.

## Product
- American spelling everywhere a user or developer reads: "Color", never "Colour".
- Product name "Invertr" (formerly Film Negative Guide); bundle identifier `com.filmnegativeguide.fng`, unchanged on every platform, and so is the `com.filmnegativeguide.fng` config folder.
- Default library root `<Pictures>/Invertr` on macOS and Windows, but `<Pictures>/Film Negative Guide` when that folder exists and `<Pictures>/Invertr` does not; on iOS `<Documents>/Invertr Library`. Default export root on iOS `<Documents>/Exports`.

## Library
- Importing copies originals; no code path moves, renames or deletes a file outside the library root, and nothing inside `Originals/` is ever modified or deleted.
- `roll.json` and `config.json` are written to a temporary file in the same folder and renamed into place.
- On iPad, picked files land in `<library root>/.staging/<id>/`, the only place outside `Originals/` they go; a staging folder is removed after its import finishes or is canceled, and every leftover one at launch.
- Exports never overwrite: an existing name gets `-2`, `-3`, and so on before the extension.

## Engine
- Ranges: vividness -10.0 to 10.0 (step 0.1); exposure -3.00 to 3.00 stops (step 0.05); brightness, temperature and tint -100 to 100 (step 1); black and white point trims -0.2 to 0.2 (step 0.001); straighten -10.0 to 10.0 degrees; inset 0 to 5 percent. A frame's effective adjust is `roll.adjust.combined(&frame.adjust)`.
- Corners are stored normalized 0..1 in scan coordinates, order TL, TR, BR, BL, before rotation and flip.
- The automatic profile is neutral: the white point sits 8% of the histogram width above the high edge and the black point 4% below the low edge (`Tuning.white_room`, `black_room`); Whites and Blacks pull them in.
- Analysis measures only the inner frame, skipping 10% along each edge (`ANALYSIS_MARGIN`), so film border never sets the points.
- Analysis always runs on the proxy frame, and the same `Analysis` drives both preview and export.
- Only one LibRaw call runs at a time (RAW_GATE); import decodes at half size, full size is for export and 100% views.

## Auto-rotate
- No default rotation: each frame is judged on its own picture (`fng-orient`), at import and by "Auto-rotate roll".
- Act only at confidence >= 0.86 (`ORIENT_MIN_CONFIDENCE`); below it the frame stays as scanned and is marked `unsure` ("Check rotation").
- A frame the photographer turned or confirmed (`Geometry.orientation == "manual"`) is never changed by auto-rotate.
- The model is `crates/fng-orient/model/orientation.bin` (MobileNetV3-large, 6 MB, trained for this project and run by the plain-Rust `net.rs`); its data, base weights, licenses and sha256 are in `crates/fng-orient/model/NOTICE.md`, the training scripts in `crates/fng-orient/training/`.

## Jobs
- One import (or resume) and one export run at a time; a second start is refused.
- A cancel never interrupts a frame in progress; frames not started stay pending (`width == 0`) or unwritten.
- A new field in `roll.json` or `config.json` carries a serde default, so older files load.

## Interface
- docs/design/darkroom-timer.html (option C) is the visual reference; docs/design/darkroom-timer-design.md says what moved where.
- The stage behind a photo is flat neutral gray.
- One typeface, IBM Plex Sans, at 12, 14 or 16px (larger only for a screen title or countdown); numbers use tabular figures, not a monospace font. No italics, no uppercase labels.
- Less-used controls live in each screen's More menu.
- Adjustments are never typed: sliders (later curves) only; values are read-only readouts.
- No label, hint or message names the conversion method (clipping, percentiles, histogram edges, trims, detection confidence). Labels follow Lightroom Classic, then Capture One. The Tuning section and its status-bar readouts show only in development builds (`lib/internals.ts`).
- The "Contrast" slider is the stored `vividness`.
- The icon source is `app/icon-source/invertr.svg` (the owner's design); `make-icons.sh` renders the Mac set (padded on a transparent canvas) and the iPad set (square, opaque, no alpha). Palette tokens follow its colors: `--ink #f6e9d6`, `--amber #ffae4e`; `--red` is the icon red turned down to `#dc5a40`.
- Red is for three things only: the one main action button, slider fills, and the current frame or corner. Selected tabs are gray with cream text; readouts are cream with no glow; red text on a panel uses `--red-text #f08a72`. Secondary text is `--dim #aaa198`.
- On iPad the desktop layout is shown whole: below a 1180 by 760 viewport the root is scaled by `min(innerWidth / 1180, innerHeight / 760)`, never above 1.

## Platforms
- macOS and Windows x64 are both first-class; a feature is not done until it works on both. CI (`.github/workflows/ci.yml`) tests both and builds the Windows installer.
- Platform code is `cfg` (Rust) or `lib/platform.ts` (front end) and nothing else; prefer portable std APIs. New Rust dependencies must build with MSVC and `+crt-static` (pure Rust is safest).
- iPadOS is an App Store platform beside the Mac App Store: one bundle identifier and one universal purchase, published under the owner's personal Apple Developer account. `scripts/appstore/build-mac.sh` and `build-ipad.sh` read the team, certificates and profiles from the environment; none is ever committed.
- LibRaw 0.22.2 is vendored at `crates/fng-engine/vendor/LibRaw/` under its CDDL-1.0 license choice and compiled by `build.rs` on `target_vendor = "apple"` (macOS and iOS) with `USE_ZLIB` (SDK zlib), without LCMS, libjpeg or OpenMP; the vendored sources are never modified. Windows uses vcpkg `x64-windows-static`, linked statically; paths reach the shim as UTF-16 on Windows, so non-ASCII paths work.
- Mac App Store entitlements are exactly app-sandbox, files.user-selected.read-write, assets.pictures.read-write, files.bookmarks.app-scope and network.client. The last is there only because WebKit's helper processes exit at launch without it (a blank window); the app itself opens no connection. The Mac build is universal, macOS 13.0 or later.
- The iPad build: device family 2, iPadOS 17.0 or later, landscape only with `UIRequiresFullScreen`, status bar hidden, `com.apple.developer.kernel.increased-memory-limit`, Files sharing on. `gen/apple/project.yml` is the source of these settings (xcodegen rewrites the plists and the entitlements from it).
- Every pointer-driven control (Slider, CornerEditor, Viewer pan, Menu, RollDetails) uses pointer events with `setPointerCapture`, `touch-action: none` on its drag surface, and a hit area of at least 28 by 28 CSS pixels before scaling.
- The free tier changes only export size: import, frames, color, previews and 100% views are never limited, and nothing is watermarked.
- File and folder names made from user text go through `fng_engine::names::portable_name` (mirrored in `app/src/lib/rollFolder.ts`): no Windows-forbidden characters, device names or trailing dots, at most 100 characters. Name collisions are compared ignoring case.
- The front end never assumes macOS: shortcut labels via `keyLabel`, handlers accept Cmd or Ctrl, paths shown via `joinPath`, the drawn title bar only on macOS, "Show in Finder" / "Show in Explorer" via `revealLabel`.
- Tests never hard-code `/` roots, `/tmp` or Unix permissions; they use `tempfile` and `Path::join`.

## Git
- No commit message carries a Co-Authored-By or Claude-Session trailer.
