# Roll labels: title, film stock, ISO, date shot, development notes

## Behavior
- **Import screen**, "Import as a roll": the form has five fields, in this order:
  1. Title (required, text; today's "Roll name").
  2. Film stock (text, optional; placeholder "Kodak Gold 200"; a `datalist` offers the stocks already used in the library).
  3. ISO (optional; a select with "—" and 25, 50, 64, 100, 125, 160, 200, 250, 320, 400, 500, 800, 1600, 3200).
  4. Date shot (optional; `<input type="date">`).
  5. Development notes (optional; a four-line text area; placeholder "Lab, developer, push or pull, anything worth remembering").
  "Import as frames" (loose) shows none of them, as today.
- **Editing later**: a "Roll details…" entry in the More menu of the Frame, Color and Export screens, and a "Details" button on each roll card and list row in the Library, open one dialog with the same five fields, Save and Cancel. Save is disabled while Title is empty. Escape cancels. The dialog is not offered for the loose-frames collection.
- **Library**: a card's first meta line reads `<film stock> · ISO <iso> · <n> frames` (parts that are empty are left out); when a date shot is set the last line starts `Shot <YYYY-MM-DD>` in place of `Scanned <date>`. The list view gains ISO and Shot columns. Search also matches development notes, ISO and date shot.
- **Top bar** of Frame, Color and Export: the line after the title reads `<film stock> · ISO <iso> · Frame n of m` (empty parts left out).
- These are labels, not image adjustments, so typed fields are right here.

## Data
- `Roll` gains `iso: Option<u32>`, `shot_on: Option<String>` (`YYYY-MM-DD`), `dev_notes: String`, each `#[serde(default)]` so existing `roll.json` files load.
- `RollSummary` gains `iso`, `shot_on`, `dev_notes` the same way.
- `ImportTarget::Roll` gains `iso`, `shot_on`, `dev_notes`, each `#[serde(default)]`.
- Validation in the library: title trimmed and not empty ("Roll title is required"); `iso` 1..=102400; `shot_on` must parse as a date; `dev_notes` at most 4000 characters. Importing into an existing roll of the same title keeps that roll's labels (today's merge rule for name and stock decides; do not overwrite stored labels with empty ones).

## Interface
- `interface RollInfo { name: string; film_stock: string; iso: number | null; shot_on: string | null; dev_notes: string }`
- `Api.setRollInfo(rollId, info: RollInfo): Promise<Roll>` replaces `Api.renameRoll`; Tauri command `set_roll_info` replaces `rename_roll`.
- TypeScript `Roll`, `RollSummary` and the roll variant of `ImportTarget` gain the three fields.

## Files
`crates/fng-library/src/model.rs`, `store.rs`, `import.rs`, tests; `app/src-tauri/src/commands.rs`, `lib.rs` (command list), tests; `app/src/api/types.ts`, `tauri.ts`, `mock.ts`; `app/src/screens/Import.tsx`, `Library.tsx`, `FrameStep.tsx`, `ColorStep.tsx`, `ExportStep.tsx` and their tests and CSS; new `app/src/ui/RollDetails.tsx` (the dialog) with tests; `app/src/ui/TopBar.tsx` if the sub line is built there.

## Test cases
- Rust: a `roll.json` without the new fields loads with `iso` none, `shot_on` none, `dev_notes` empty.
- Rust: import as a roll with all five labels stores them; `set_roll_info` updates them and the summary; empty title, ISO 0, `shot_on` "tomorrow" and 4001-character notes are each refused with a message.
- UI Import: the five fields show for a roll and not for loose frames; submitting passes them in the target; Import is disabled with an empty title.
- UI dialog: opens from the More menu and from a Library card with the stored values; Save calls `setRollInfo` and the screen shows the new title; Cancel and Escape change nothing.
- UI Library: card shows stock, ISO and Shot date; search for a word in the notes finds the roll.

## Also in this change: JPEG quality is a slider
On the Export screen the JPEG quality number box becomes the kit `Slider` (label "Quality", 1 to 100, step 1, neutral = the selected preset's quality so double-click returns to it, read-only readout). It shows only when the format is JPEG, as today. Test: no `spinbutton` named Quality; moving the slider changes the preset's quality and marks the settings modified.
