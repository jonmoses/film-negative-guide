# Film Negative Guide (FNG)

docs/PROJECT.html says what the project is; docs/NOW.md says what is in flight; README.md says how to run and test.

## Product
- American spelling everywhere a user or developer reads: "Color", never "Colour".
- Product name "Film Negative Guide"; bundle identifier `com.filmnegativeguide.fng`; default library root `<Pictures>/Film Negative Guide`.

## Library
- Importing copies originals; no code path moves, renames or deletes a file outside the library root, and nothing inside `Originals/` is ever modified or deleted.
- `roll.json` and `config.json` are written to a temporary file in the same folder and renamed into place.
- Exports never overwrite: an existing name gets `-2`, `-3`, and so on before the extension.

## Engine
- Ranges: vividness -10.0 to 10.0 (step 0.1); brightness, temperature and tint -100 to 100 (step 1). A frame's effective adjust is `roll.adjust.combined(&frame.adjust)`.
- Corners are stored normalized 0..1 in scan coordinates, order TL, TR, BR, BL, before rotation and flip.
- Analysis always runs on the proxy frame, and the same `Analysis` drives both preview and export.
- Only one LibRaw call runs at a time (RAW_GATE); import decodes at half size, full size is for export and 100% views.

## Interface
- docs/design/lights-on-pro.html is the visual reference.
- The stage behind a photo is neutral gray; red glow only in Library and Import.

## Git
- No commit message carries a Co-Authored-By or Claude-Session trailer.
