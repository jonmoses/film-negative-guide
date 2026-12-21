# Interface cleanup: "Darkroom timer"

Visual reference: option C in `.maktub/notes/cleanup-mockups-2.html` (copied to `docs/design/darkroom-timer.html` with its `img/` and `fonts/`; it replaces `docs/design/lights-on-pro.html` as the reference named in CLAUDE.md).

## Approach

Restyle, not rebuild. Screens keep their structure, state and API calls. Three kinds of change:

1. **Tokens and type** (`app/src/styles/tokens.css`, `base.css`): new palette and type rules, so most of the look changes in one place.
2. **Two new kit parts** (`app/src/ui/`): a `Menu` (the "More ⋯" button with a popup) and a collapsible `Section`.
3. **Each screen** moves its less-used controls into the menu or a closed section, and drops decoration.

### Tokens

| Token | Value | Use |
|---|---|---|
| `--bg` | `#0d0d0d` | window, bars |
| `--pan` | `#111111` | side panels |
| `--well` | `#000000` | value readouts, histogram, segmented track |
| `--raise` | `#262626` | buttons, selected segment |
| `--line` | `#2c2c2c` | the few dividers that stay |
| `--stage-a`, `--stage-b` | `#222222`, `#222222` | flat neutral stage |
| `--ink` | `#e9e1d8` | text |
| `--dim` | `#8b8178` | secondary text |
| `--red` | `#ff3b1f` | current step, readout values, selection, main action |
| `--amber` | `#d99a3c` | status line, "needs review" |
| `--ok` | `#5fd67a` | confirmed |
| `--paper` | `#f4ecdf` | Library roll mats only |

Removed tokens: `--deep`, `--edge`, `--hi`, `--sel` (replaced by the ones above).

### Type rules

- Controls, labels, titles: IBM Plex Sans, 13px, sentence case. Section titles 12.5px weight 600. Roll name 15px weight 600.
- Numbers (slider values, coordinates, sizes, status line): IBM Plex Mono.
- Fraunces is used in exactly one place: the roll names on the Library wall (upright, weight 600). No italics anywhere.
- No `text-transform: uppercase`, no `letter-spacing` above `.01em`.
- No glows: the only `text-shadow` is on readout values (`0 0 8px rgba(255,70,40,.7)`); no `box-shadow` glow on buttons; the red radial gradients in Library and Import are removed.

### Parts

- **Step switch**: three keys in a black track; the current one is solid red with dark text (`#120503`). No roman numerals.
- **Readout**: slider value in a black box, red mono text with the glow; read-only, never typed (adjustments are slider or curve only).
- **Buttons**: `--raise` fill, 6px radius, no border. Quiet buttons (Undo, Redo, Library): no fill, `--dim` text. One main action per screen (Confirm, Export, Import scans): solid red, dark text, no glow.
- **Status line**: amber mono, one line, top border.
- **Title bar**: the 28px bar from the last fix stays, restyled to these tokens (text in `--dim`, sans, no capitals).
- **White light switch**: removed, with `whiteLight` in the store, the `fng.whiteLight` key and the `data-light` attribute.

### What moves

| Screen | Stays visible | In "More ⋯" | Section closed by default |
|---|---|---|---|
| Color | Fit / 100%, Before / After, Undo, Redo, histogram, Roll / Frame, Exposure, Brightness, Temperature, Tint, Vividness, filmstrip | Clipping overlay (J), Grid (G), Pixel readout (I), Show negative (N), Zoom to 200%, Copy settings (⌘C), Paste settings (⌘V), Sync to selected frames, Auto points, Reset frame / Reset roll | Black and white points, Scan details, History, Tuning |
| Frame | Fit / 100%, Show result (P), Undo, frame list, Detection, rotate and flip, Inset, Straighten, Result, Confirm | Loupe (L), Thirds (G), Zoom to 200%, Re-detect (D), Re-detect all, Apply to all frames | Corners |
| Export | Presets, format and size settings, destination, frame grid, Select all / None, Export | Adjusted only, Save as preset, Delete preset | File naming |
| Library | Search, Wall / List, Import scans | Sort order, Change library folder | — |

Keyboard shortcuts keep working whether or not the menu is open. A toggle that is on shows a check mark in the menu, and the "More ⋯" button shows a small red dot while any toggle in it is on, so a hidden overlay is never a mystery. Open/closed state of each section is remembered in `localStorage` under `fng.section.<screen>.<title>`.

## Files touched

- `app/src/styles/tokens.css`, `app/src/styles/base.css`
- `app/src/ui/Menu.tsx` (new), `app/src/ui/Panel.tsx` (`Section` gains `collapsible`, `defaultOpen`, `storageKey`), `app/src/ui/TopBar.tsx`, `Toolbar.tsx`, `Slider.tsx`, `NumberField.tsx`, `StatusBar.tsx`, `Filmstrip.tsx`, `index.ts`, `ui.test.tsx`
- `app/src/store.ts` (drop `whiteLight`), `app/src/App.tsx`, `App.test.tsx`
- `app/src/screens/ColorStep.tsx`, `FrameStep.tsx`, `ExportStep.tsx`, `Library.tsx`, `Import.tsx`, `JobProgress.tsx` and their `.css` and `.test.tsx` files
- `docs/design/darkroom-timer.html` (+ `img/`, `fonts/`), `docs/design/lights-on-pro.html` removed, `CLAUDE.md` Interface section

No Rust changes.

## Test cases

- Menu: click "More ⋯" → popup with `role="menu"`; click an item → its action runs and the menu closes; Escape or a click outside closes it; arrow keys move between items.
- Menu: a toggle item that is on has `aria-checked="true"`; the button shows the dot while any toggle is on.
- Section: a collapsible section that starts closed hides its content; clicking the title shows it; the choice is restored from `localStorage` on the next mount.
- Color: Clipping, Grid, Readout, Copy, Paste, Sync, Auto points and Reset are not in the toolbar and are in the menu; pressing J still toggles clipping with the menu closed.
- Color: Black and white points, Scan details and History start closed; Exposure and the other four sliders are visible.
- Frame: Loupe, Thirds, Re-detect, Re-detect all, Apply to all are in the menu; Corners starts closed; pressing D still re-detects.
- Export: naming field is hidden until File naming is opened; Save as preset is in the menu.
- Library: Sort and Change library folder are in the menu; no footer path button.
- App: no element has a `data-light` attribute; there is no "White light" switch.
- Styles (checked by reading the built CSS in a test): no `italic`, no `uppercase`, and `Fraunces` appears only in `library.css`.
- By eye, in a test browser on the simulated backend: each of the five screens captured and compared with the reference.

## Ember revision (2026-12-20)
The owner found the red too intense and the interface hard to read. What changed from the values above:
- `--red` is `#dc5a40` and is used only for the main action button, slider fills and the current frame or corner. Selected tabs and the scope switch are gray or panel-colored with cream text (the scope keeps a 2px red or amber underline).
- Readouts are cream with no glow; the app has no `text-shadow`.
- Text is 12, 14 or 16px (was 11, 13, 15). `--dim` is `#aaa198`. Panels are `#181818` on a `#131313` window; the stage is `#262626`.
- The status line is `--dim`; amber is for warnings and the whole-roll scope.
