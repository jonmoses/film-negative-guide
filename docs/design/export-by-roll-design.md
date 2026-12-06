# Export: into a folder named after the roll, or straight into a folder

## Behavior
The Export screen's Settings section gets a "Destination" group replacing today's single Folder row:

1. **Where** (read-only path line plus buttons, as today): the library's own export folder by default (`…/<roll>/Exports/<preset>`), or a folder picked with "Choose…". "Default" returns to the library folder. The last chosen folder is remembered between launches (`localStorage` key `fng.export.dest`); if it no longer exists at export time the backend's error is shown as today.
2. **Arrange** (a two-option switch, shown only when a folder has been chosen):
   - **Roll folder** (default): files go into a subfolder of the chosen folder named after the roll, e.g. `~/Desktop/Scans/Slab/DSF9317.tif`. The subfolder is created if missing. If it already exists the files join it; names never overwrite (the existing `-2`, `-3` rule).
   - **This folder**: files go straight into the chosen folder, as today.
   The choice is remembered (`localStorage` key `fng.export.arrange`, values `roll` | `flat`).
3. Under the switch, one line shows the exact final folder, e.g. `~/Desktop/Scans/Slab`.

- The roll's folder name is the roll's name passed through the library's existing `sanitize` (the function used for preset folder names); an empty result becomes `Roll`. A loose-frames collection uses its own name the same way.
- The library default destination is unchanged and has no Arrange switch (it is already inside the roll).
- After an export, "Show in Finder" opens the final folder (the roll subfolder when used).

## Interface
- `Api.exportFrames(rollId, frameIds, preset, destDir, rollFolder, onProgress)`: new boolean `rollFolder` before `onProgress`. Tauri command `export_frames` gains `roll_folder: bool`. When `dest_dir` is `Some` and `roll_folder` is true the destination is `dest_dir.join(sanitize(roll.name))`; when `dest_dir` is `None` the flag is ignored.
- `ExportOutcome.dest_dir` is the final folder.
- `estimateExport` is unchanged (free space is still reported for the library; do not extend it).

## Files
`app/src-tauri/src/pipeline.rs`, `commands.rs`, `app/src-tauri/tests/pipeline.rs`, `crates/fng-library/src/store.rs` (export `sanitize` if it is private), `app/src/api/types.ts`, `tauri.ts`, `mock.ts`, `app/src/screens/ExportStep.tsx`, `export.css`, `ExportStep.test.tsx`.

## Test cases
- Rust: export with a chosen folder and `roll_folder = true` writes into `<chosen>/<roll name>/` and the outcome's `dest_dir` is that folder; with `false` writes into `<chosen>/`; with no chosen folder the flag changes nothing.
- Rust: a roll named `A/B: C` produces one safe folder name, not nested folders; a second export into the same roll folder adds `-2` names instead of overwriting.
- UI: no folder chosen → no Arrange switch; `exportFrames` called with `destDir` null.
- UI: folder chosen → switch shows with Roll folder selected, the path line ends with the roll's name, `exportFrames` gets `rollFolder: true`; switching to This folder → path line is the chosen folder, `rollFolder: false`.
- UI: the chosen folder and the Arrange choice are restored after remounting the screen.
