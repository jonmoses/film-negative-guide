# FNG Lights On: fast import, live progress, pro interface

**Branch:** 2026-12-05-fng-lights-on
**Suite:** `cargo test --workspace && pnpm -C app test`

## Goal
- Importing the 36 sample scans takes at most 108 seconds on this Mac (3 seconds a frame; it was several minutes for 11).
- Import and export show a progress ring or bar, the frame count, the stage of each file and a time-remaining estimate, and both can be canceled.
- All five screens (Library, Import, Frame, Color, Export) match `docs/design/lights-on-pro.html`.
- Color has an Exposure control in stops, before/after, clipping overlay, zoom to 100%, pixel readout, per-channel black and white point trims, undo history and scan details; Frame has typed corners, loupe and straighten.

## Design

```mermaid
flowchart LR
  subgraph UI["app/src (React)"]
    S[screens: Library, Import, FrameStep, ColorStep, ExportStep]
    K[ui/ kit + store.ts]
    A[api/types.ts Api]
  end
  subgraph T["app/src-tauri"]
    C[commands.rs]
    P[pipeline.rs: import, export, jobs]
    V[view.rs: render_view, probe, thumbnails]
    ST[state.rs: caches, cancel flags]
  end
  subgraph E["crates/fng-engine"]
    D[decode.rs + raw_shim.cpp: RAW_GATE, half-size decode, scan_info]
    AN[analyze.rs: levels with trims, clip_shares]
    CV[convert.rs: render, probe]
    W[warp.rs: straighten, flip_v, output_size, crop]
  end
  L[crates/fng-library: import_with, summaries]
  S --> K --> A -->|invoke + events| C
  C --> P --> D
  C --> V --> CV
  P --> L
  V --> W
  P --> AN
  P --> ST
  V --> ST
```

Figure 1. (1) Screens call the `Api`; (2) commands run pipelines on blocking threads; (3) the import pipeline decodes each RAW at half size, one LibRaw call at a time through `RAW_GATE`, and saves each frame as it finishes; (4) `view.rs` renders regions, thumbnails and probes from cached frames; (5) progress events flow back to the UI.

```mermaid
sequenceDiagram
  participant UI as Import screen
  participant P as pipeline.rs
  participant L as Library
  participant D as decode.rs
  UI->>P: import_files(paths, target)
  P->>L: import_with(paths, target, on_copied)
  L-->>UI: import-progress stage=copying
  loop each frame, 4 worker threads
    P->>D: scan_info + decode_file_sized(Half) under RAW_GATE
    P-->>UI: stage=reading, then edges, then color
    P->>L: save this frame into roll.json (rolls lock)
    P-->>UI: stage=done, frame_id, frame_ms, eta_ms
    UI->>P: get_thumbnail(frame_id, positive)
  end
  P-->>UI: ImportOutcome
```

Figure 2. One import. A cancel request stops new frames from starting; frames not yet processed stay in the roll as pending.

| Component | Responsibility | Depends on |
|---|---|---|
| `decode.rs`, `raw_shim.cpp` | RAW decode at full or half size, scan details, the gate that allows one LibRaw call at a time | LibRaw |
| `analyze.rs`, `convert.rs`, `warp.rs` | Levels with trims, clipped shares, positive/negative/clipping render, probe, straighten, crop | types |
| `fng-library` | Copy with progress, roll summaries with counts and sizes | fng-engine types |
| `pipeline.rs` | Import, resume of pending frames, export, progress and ETA, cancel | engine, library, state |
| `view.rs` | Region render from proxy or full-resolution frame, thumbnails, probe, frame size, export estimate | engine, state |
| `ui/` kit, `store.ts` | Tokens, fonts, shared controls, history, selection | Api |
| Screens | The five screens of the mockup | ui kit, Api |

Why it was slow: LibRaw's X-Trans demosaic uses every core through OpenMP, and the app ran four of them at once inside one process, so they starved each other (11 frames took about 7 minutes). Measured alone on this Mac: full decode 2.6 s, half-size decode 0.3 to 1.5 s. Import now needs only the half-size decode; full decodes (export, 100% view) run one at a time.

## Interfaces

### Rust types (`crates/fng-engine/src/types.rs`, `crates/fng-library/src/model.rs`)
Every new field carries `#[serde(default)]` so existing `roll.json` and `config.json` files load.

```rust
pub struct Adjust { pub vividness: f32, pub exposure: f32, pub brightness: f32, pub temperature: f32, pub tint: f32,
    pub black_trim: [f32; 3], pub white_trim: [f32; 3] }           // exposure in stops, default 0.0, clamp -3.0..=3.0; trims default [0.0; 3], clamp -0.2..=0.2 in combined()
pub struct Geometry { /* existing */ pub straighten: f32, pub flip_v: bool }   // straighten degrees, -10.0..=10.0
pub struct ExportPreset { /* existing */ pub naming: String }      // serde default "{name}"; built-ins use "{name}"
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct ScanMeta { pub camera: String, pub lens: String, pub iso: Option<f32>, pub shutter_s: Option<f32>,
    pub aperture: Option<f32>, pub focal_mm: Option<f32>, pub taken_at: Option<String>, pub file_bytes: u64 }  // taken_at RFC 3339 UTC
pub struct Frame { /* existing */ pub meta: Option<ScanMeta>, pub exported_at: Option<String> }
pub struct RollSummary { /* existing */ pub needs_review: usize, pub pending: usize, pub adjusted: usize,
    pub exported: usize, pub disk_bytes: u64, pub cover_frame_ids: Vec<String>, pub scanned_at: String }
pub struct ImportResult { /* existing */ pub canceled: bool }
```
A frame is pending when `width == 0`. `adjusted` counts frames whose `adjust != Adjust::default()`. `cover_frame_ids` is the first three non-pending frame ids. `scanned_at` is the earliest `meta.taken_at` in the roll, else `created_at`. `disk_bytes` is the sum of the sizes of the files in `Originals/` (for the loose collection, in `Frames/`).

### Engine functions
```rust
// decode.rs
pub enum RawSize { Full, Half }
pub struct ScanInfo { pub width: u32, pub height: u32, pub meta: ScanMeta }   // width, height: the Full decode's dimensions
pub fn decode_file_sized(path: &Path, size: RawSize) -> Result<Image16, EngineError>;  // raster files ignore size
pub fn decode_file(path: &Path) -> Result<Image16, EngineError>;              // = decode_file_sized(path, RawSize::Full)
pub fn scan_info(path: &Path) -> Result<ScanInfo, EngineError>;
// raw_shim.cpp
FngRawImage fng_raw_decode(const char* path, int half);   // half != 0 sets params.half_size = 1
struct FngRawInfo { int32_t error; uint32_t width, height; char make[64], model[64], lens[128];
                    float iso, shutter, aperture, focal; int64_t timestamp; };
FngRawInfo fng_raw_info(const char* path);                // open_file + adjust_sizes_info_only(); sizes.iwidth, sizes.iheight
// analyze.rs
pub fn levels(analysis: &Analysis, adjust: &Adjust, tuning: &Tuning) -> Levels;  // now adds black_trim, white_trim per channel
pub fn clip_shares(analysis: &Analysis, levels: &Levels, adjust: &Adjust) -> ([f32; 3], [f32; 3]);  // (low, high) percent 0..100
// convert.rs
pub enum RenderMode { Positive, Negative }
pub fn render(frame: &Image16, analysis: &Analysis, adjust: &Adjust, tuning: &Tuning, mode: RenderMode, clipping: bool) -> Image16;
pub fn probe(frame: &Image16, analysis: &Analysis, adjust: &Adjust, tuning: &Tuning, x: f32, y: f32) -> ([f32; 3], [u8; 3]);
// warp.rs
pub fn straightened_corners(corners: [[f32; 2]; 4], width: u32, height: u32, degrees: f32) -> [[f32; 2]; 4];
pub fn output_size(width: u32, height: u32, geom: &Geometry) -> (u32, u32);   // the size extract_frame returns for a width x height scan
pub fn crop(img: &Image16, rect: [f32; 4]) -> Image16;                        // [x, y, w, h] normalized, clamped, at least 1 px
// export.rs
pub fn resize_to(img: &Image16, width: u32, height: u32) -> Image16;
pub fn export_name(pattern: &str, roll_name: &str, frame_index: usize, original_stem: &str) -> String;
```

### Library
```rust
pub fn import_with(&self, paths: &[PathBuf], target: &ImportTarget, on_copied: &dyn Fn(usize, usize, &str)) -> Result<ImportResult, LibraryError>;
pub fn import(&self, paths: &[PathBuf], target: &ImportTarget) -> Result<ImportResult, LibraryError>;  // import_with and a no-op
```

### Api (`app/src/api/types.ts`) and commands
Tauri command name = snake_case of the Api method. Changed and new types:

```ts
export type Triple = [number, number, number];
export interface Adjust { vividness: number; exposure: number; brightness: number; temperature: number; tint: number; black_trim: Triple; white_trim: Triple }
export interface Geometry { /* existing */ straighten: number; flip_v: boolean }
export interface ScanMeta { camera: string; lens: string; iso: number | null; shutter_s: number | null; aperture: number | null; focal_mm: number | null; taken_at: string | null; file_bytes: number }
export interface Frame { /* existing */ meta: ScanMeta | null; exported_at: string | null }
export interface RollSummary { /* existing */ needs_review: number; pending: number; adjusted: number; exported: number; disk_bytes: number; cover_frame_ids: Id[]; scanned_at: string }
export type Stage = "copying" | "reading" | "edges" | "color" | "writing" | "done" | "failed";
export interface Progress { job: "import" | "export"; roll_id: Id; frame_id: Id | null; file_name: string; stage: Stage; status: FrameStatus | null;
  done: number; total: number; fraction: number; elapsed_ms: number; eta_ms: number | null; frame_ms: number | null }
export interface AnalysisView { /* existing */ auto_black: number[]; auto_white: number[]; clip_low: number[]; clip_high: number[] }
export interface ViewRequest { source: "proxy" | "full"; rect: [number, number, number, number]; out_width: number; out_height: number; mode: "positive" | "negative"; clipping: boolean }
export interface Probe { x: number; y: number; negative: Triple; positive: Triple }   // x, y: pixels of the full-resolution frame; negative 0..1; positive 0..255
export interface ExportPreset { /* existing */ naming: string }
export interface ExportEstimate { files: number; bytes: number; free_bytes: number | null; frames: { frame_id: Id; width: number; height: number; bytes: number }[] }
export interface ImportOutcome { /* existing */ canceled: boolean }
export interface ExportOutcome { /* existing */ canceled: boolean }
// new Api members
renderView(rollId: Id, frameId: Id, view: ViewRequest, override?: AdjustOverride): Promise<Blob>;
probePixel(rollId: Id, frameId: Id, x: number, y: number, override?: AdjustOverride): Promise<Probe>;   // x, y normalized 0..1 in the oriented frame
getThumbnail(rollId: Id, frameId: Id, kind: "positive" | "scan"): Promise<Blob>;
getFrameSize(rollId: Id, frameId: Id, geometry: Geometry): Promise<[number, number]>;
processPending(rollId: Id, onProgress: (p: Progress) => void): Promise<ImportOutcome>;
cancelJob(job: "import" | "export"): Promise<void>;
estimateExport(rollId: Id, frameIds: Id[], preset: ExportPreset): Promise<ExportEstimate>;
```
Events stay `import-progress` and `export-progress`; `processPending` uses `import-progress`. Existing members keep their signatures.

### Design tokens (`app/src/styles/tokens.css`)
`--red: #ff4a2a; --ink: #f1ddd3; --dim: #b3776a; --deep: #7d4a40; --line: #3a1710; --paper: #f4ecdf; --bg: #0d0706; --pan: #120908; --well: #060303; --stage-a: #262626; --stage-b: #141414; --ok: #5fd67a; --warn: #ffc24a; --ch-r: #ff6a6a; --ch-g: #5fd67a; --ch-b: #6aa2ff;`
Fonts: Fraunces (headings, labels, italic 400 and 600), IBM Plex Sans (body, 13px base), IBM Plex Mono (numbers, small caps labels), bundled through `@fontsource/fraunces`, `@fontsource/ibm-plex-sans`, `@fontsource/ibm-plex-mono`. No network font loading.

## Constraints
1. `docs/design/lights-on-pro.html` is the visual reference: take sizes, spacing, colors and layout from its CSS. Its numbers are illustrative.
2. Only one LibRaw call runs at a time in the process: every `fng_raw_decode` and `fng_raw_info` call holds `RAW_GATE`.
3. Import builds proxies from `RawSize::Half`; `RawSize::Full` is used only by export and by `source: "full"` views.
4. `IMPORT_THREADS = 4`, `EXPORT_THREADS = 2`, `PROXY_EDGE = 1600`, thumbnail long edge 320, view JPEG quality 90, `out_width` and `out_height` at most 4096.
5. Import fraction = `(0.15 * copied + 0.85 * processed) / total`; resume and export fraction = `done / total`. `eta_ms` is null until `fraction >= 0.05` and `elapsed_ms >= 1000`, then `elapsed_ms * (1 - fraction) / fraction`.
6. A cancel request never interrupts a frame in progress; frames not started stay pending (import) or unwritten (export).
7. The stage behind the photo in Frame, Color and Export is neutral gray (`--stage-a` to `--stage-b`); no red glow or red fill inside the stage area. Library and Import use the red glow.
8. Ranges: exposure -3.00 to 3.00 stops (step 0.05); trims -0.2 to 0.2 (step 0.001); straighten -10.0 to 10.0 degrees (step 0.1); inset 0 to 5 percent (step 0.1). Existing ranges unchanged.
9. American spelling; importing never modifies or deletes anything in `Originals/`; `roll.json` writes stay atomic and under the `rolls` lock; exports never overwrite.
10. No commit message carries a Co-Authored-By or Claude-Session trailer.
11. Real scans are at the absolute path `/Users/jonmoses/film-negative-guide/samples` (36 RAF files, not in git).

## Review focus
- A roll imported by the old build (frames with `width == 0`, no proxies, like the owner's "Slab" roll): opening it offers Resume and nothing crashes.
- Cancel during import, then quit and reopen: the roll opens, finished frames keep their edges, the rest are pending.
- Zoom to 100% on a 40-megapixel frame while dragging a slider: the view stays responsive and never shows a stale frame after the newest request returns.
- Two exports started back to back, or an export during an import: neither corrupts `roll.json` or the other's progress.
- Typing a black point above the white point: the value is rejected or clamped, and the picture never inverts.

## Out of scope
"Match to frame", "Save as look", luma histogram, color profiles other than sRGB, deleting rolls, single-frame detection on 35mm strips, Windows, signing, bundling LibRaw.

## Tracks
| Track | Tasks | Runs |
|---|---|---|
| foundation | 1, 2 | first, alone |
| core | 3, 4, 5, 6, 7 | in parallel |
| screens-a | 8, 9 | in parallel |
| screens-b | 10, 11, 12 | in parallel |
| integration | 13 | last, alone |

## Task 1: Contract types

**Track:** foundation
**Model:** opus-medium
**Depends on:** none
**Files:**
- Modify: crates/fng-engine/src/types.rs
- Modify: crates/fng-library/src/model.rs
- Modify: crates/fng-library/src/store.rs
- Modify: crates/fng-cli/src/main.rs
- Modify: app/src-tauri/src/pipeline.rs
- Modify: app/src-tauri/tests/pipeline.rs
- Modify: app/src/api/types.ts
- Modify: app/src/api/tauri.ts
- Modify: app/src/api/mock.ts
- Test: app/src/api/mock.test.ts
**Interfaces:**
- Produces: `ContractTypes`, `ApiV2`, `mockApi`
- Consumes: none
**Test:** `cargo test -p fng-engine types && cargo test -p fng-library model && pnpm -C app exec vitest run src/api`

Add every type and field in "Rust types" and "Api" above, with `#[serde(default)]` on each new Rust field and a `Default` for `ExportPreset.naming` of `"{name}"`. `Adjust::combined` also sums and clamps `exposure` and the trims. Fix every place that constructs these structs or objects, in Rust and in TypeScript (the existing screens and their tests included), so the workspace compiles and `pnpm -C app exec tsc --noEmit` passes; behaviour of existing code is unchanged (new summary counts may be filled with zeros and empty lists here; Task 5 computes them). `Progress` in `pipeline.rs` gains the new fields: fill `job`, `roll_id`, `fraction = done / total`, `stage = "done"`, and nulls for the rest.

`tauri.ts`: bind all new Api members (`render_view`, `probe_pixel`, `get_thumbnail`, `get_frame_size`, `process_pending`, `cancel_job`, `estimate_export`); blobs as in `renderPreview`.

`mock.ts`: implement the whole `Api` in memory with three rolls (36, 11 and 14 frames, one with 2 `needs_review` frames, one with 3 pending frames) and realistic `ScanMeta`. `importFiles`, `processPending` and `exportFrames` emit one `Progress` per stage per frame on a 20 ms timer and honor `cancelJob`. `renderView`, `getThumbnail` return a 1x1 JPEG blob. `getAnalysis` returns 256-bin histograms and non-zero clip shares.

Tests:
- `Adjust` JSON without trims deserializes with `[0,0,0]` trims; `Geometry` JSON without `straighten` gives 0.0 and `flip_v` false.
- `combined`: trims 0.15 + 0.15 clamp to 0.2; exposure 2.0 + 2.0 clamps to 3.0; JSON without `exposure` gives 0.0.
- A `roll.json` written by the current `main` (frame without `meta`, `exported_at`) loads.
- Mock: `importFiles` for 3 paths yields stages in order `copying, reading, edges, color, done` per frame, `fraction` never decreases, last event has `done == total`.
- Mock: `cancelJob("import")` mid-run resolves `importFiles` with `canceled: true`.

## Task 2: UI kit, fonts, store

**Track:** foundation
**Model:** opus-medium
**Depends on:** Task 1
**Files:**
- Create: app/src/styles/tokens.css
- Create: app/src/styles/base.css
- Create: app/src/ui/TopBar.tsx
- Create: app/src/ui/Toolbar.tsx
- Create: app/src/ui/Panel.tsx
- Create: app/src/ui/Slider.tsx
- Create: app/src/ui/NumberField.tsx
- Create: app/src/ui/ProgressRing.tsx
- Create: app/src/ui/ProgressBar.tsx
- Create: app/src/ui/StatusBar.tsx
- Create: app/src/ui/Filmstrip.tsx
- Create: app/src/ui/Histogram.tsx
- Create: app/src/ui/Thumb.tsx
- Create: app/src/ui/index.ts
- Create: app/src/lib/format.ts
- Create: app/src/lib/countdown.ts
- Create: app/src/lib/shortcuts.ts
- Modify: app/src/store.ts
- Modify: app/src/main.tsx
- Modify: app/package.json
- Test: app/src/ui/ui.test.tsx
- Test: app/src/lib/format.test.ts
- Test: app/src/store.test.ts
**Interfaces:**
- Produces: `UiKit`, `StoreV2`, `formatHelpers`
- Consumes: `ApiV2`, `mockApi`
**Test:** `pnpm -C app exec vitest run src/ui src/lib/format.test.ts src/store.test.ts`

Add the three `@fontsource` packages and import their 400 and 600 weights (Fraunces also italic) in `main.tsx`, with `styles/tokens.css` and `styles/base.css`. `base.css` holds the tokens' use: body, scrollbars, focus ring (2px `--red` outline), and the classes of the kit, taken from the mockup's CSS. The existing `app.css` and `components/` stay untouched in this task (the old screens keep working until their tasks replace them).

Kit (all exported from `ui/index.ts`):
- `TopBar({ title, sub, step, onStep, right })`: traffic-light spacer (left padding 76px, `data-tauri-drag-region`), title in Fraunces italic, sub in mono, tabs `I Frame`, `II Color`, `III Export` (`aria-current="step"` on the active one; omitted when `step` is undefined), a `White light` switch bound to `store.whiteLight`, then `right`.
- `Toolbar`, `Segmented({ options, value, onChange, label })` (radio group), `ToggleButton({ pressed, onChange, hint })` (`aria-pressed`, hint shown as `<kbd>`), `ToolButton`.
- `Panel({ side: "left" | "right" })`, `Section({ title, aside })`, `KeyValue({ rows: [string, string][] })`.
- `NumberField({ value, onCommit, min, max, step, decimals, suffix, label })`: text input; Enter or blur commits the parsed value clamped to min..max; Escape restores; Up/Down step by `step`, with Shift by `step * 10`; a non-number restores the old value.
- `Slider({ label, value, min, max, step, decimals, neutral, note, onChange, onCommit })`: label, range input with a tick at `neutral`, `NumberField`, optional `note` line. Double-click on the track sets `neutral`. While Shift is held, pointer movement changes the value at one tenth the speed. `onChange` fires while dragging, `onCommit` on release or field commit.
- `ProgressRing({ fraction, size, children })` (SVG circle, `role="progressbar"`, `aria-valuenow` 0..100), `ProgressBar({ fraction })`.
- `StatusBar({ left: string[], right: string[] })`.
- `Thumb({ rollId, frameId, kind, version })`: loads `api.getThumbnail`, shows a `--well` box until loaded, revokes its object URL; reloads when `version` changes.
- `Filmstrip({ frames, selectedId, selectedIds, kind, badge, onSelect })`: each item shows `Thumb`, the 2-digit index and `badge(frame)`; click selects; Cmd-click toggles membership in `selectedIds`; Shift-click selects the range; Left/Right keys move the selection.
- `Histogram({ view, mode })`: `mode` is `"rgb" | "r" | "g" | "b"`; draws the 256-bin channels, solid lines at `black`, dashed at `white`, in channel colors.

`lib/format.ts`: `formatBytes(n)` ("988 MB", "1.18 GB", base 1000, 3 significant digits); `formatEta(ms | null)` ("Estimating…" for null, "about 14 seconds left", "about 1 minute left", "about 3 minutes left" from 90 s up rounded to minutes, "almost done" under 2 s); `formatClock(ms)` ("0:07", "12:40"); `formatShutter(s)` ("1/15", "2 s"); `formatStage(stage)` ("Copying", "Reading scan", "Finding edges", "Measuring color", "Writing", "Done", "Failed").
`lib/countdown.ts`: `useCountdown(etaMs: number | null)` returns a number that falls by 1000 each second between updates and never rises by less than 2000 on a new estimate (so the display does not jitter).
`lib/shortcuts.ts`: `useShortcuts(map: Record<string, (e: KeyboardEvent) => void>)` with keys like `"mod+z"`, `"shift+mod+z"`, `"ArrowLeft"`, `"j"`; ignores events from inputs except for `mod+` combinations.

`store.ts` additions: `whiteLight: boolean` (default true, persisted in `localStorage` key `fng.whiteLight`), `selectedIds: Id[]`, `history: HistoryEntry[]`, `cursor: number`, and actions `setWhiteLight`, `setSelectedIds`, `pushHistory(entry)`, `undo(): Promise<void>`, `redo(): Promise<void>`, `clearHistory()`.
```ts
export type Patch = { kind: "roll_adjust"; adjust: Adjust } | { kind: "frame_adjust"; frameId: Id; adjust: Adjust } | { kind: "geometry"; frameId: Id; geometry: Geometry };
export interface HistoryEntry { label: string; detail: string; undo: Patch; redo: Patch }
```
`pushHistory` drops entries after `cursor`, appends, keeps the newest 100. `undo` applies `history[cursor - 1].undo` through the Api (`setRollAdjust`, `setFrameAdjust`, `setGeometry`), updates `roll` in the store and moves the cursor; `redo` mirrors it. `openRoll` and `setRoll` with a different roll id clear the history and `selectedIds`.

Tests:
- `NumberField`: typing `12` + Enter with max 10 commits 10; typing `abc` + Enter keeps the old value; ArrowUp with step 0.1 from 1.0 commits 1.1.
- `Slider`: double-click commits `neutral`.
- `Segmented`: clicking an option calls `onChange` with its value; the active one has `aria-checked="true"`.
- `Filmstrip`: Cmd-click adds an id to `selectedIds`; ArrowRight selects the next frame.
- `formatEta(14000)` = "about 14 seconds left"; `formatEta(null)` = "Estimating…"; `formatEta(200000)` = "about 3 minutes left"; `formatBytes(1180000000)` = "1.18 GB".
- Store: push A, push B, undo, push C leaves `[A, C]`; a following undo calls the Api with C's undo patch; opening another roll empties the history.

## Task 3: Fast decode, gate, scan details

**Track:** core
**Model:** opus-medium
**Depends on:** Task 1
**Files:**
- Modify: crates/fng-engine/src/decode.rs
- Modify: crates/fng-engine/src/raw_shim.cpp
- Modify: crates/fng-engine/build.rs
**Interfaces:**
- Produces: `decode_file_sized`, `scan_info`, `RAW_GATE`
- Consumes: `ContractTypes`
**Test:** `cargo test -p fng-engine decode`

Implement the decode.rs and raw_shim.cpp interfaces above. `static RAW_GATE: std::sync::Mutex<()>`; every call into the shim holds it (a poisoned lock is recovered with `into_inner`). `fng_raw_decode(path, half)` sets `params.half_size = half ? 1 : 0`; all other parameters stay as they are. `fng_raw_info` opens the file, calls `adjust_sizes_info_only()`, and fills width and height from `sizes.iwidth` and `sizes.iheight`, make and model from `idata`, lens from `lens.Lens`, iso, shutter, aperture, focal length and timestamp from `other`. `scan_info`: for RAW, map the struct (`camera` = model, or "make model" when the model does not start with the make; zero numbers become `None`; timestamp 0 becomes `None`, else RFC 3339 UTC); for raster files read only the image dimensions without decoding pixels (`image::image_dimensions`), `meta` default. `file_bytes` is the file's size in both cases.

Tests:
- Raster: `scan_info` on a 20x10 JPEG gives width 20, height 10, `file_bytes` equal to the file size, `camera` empty.
- `decode_file_sized(png, Half)` equals `decode_file(png)`.
- `scan_info` on a text file named `bad.raf` is `Err(Decode)`.
- Ignored, with `FNG_SAMPLES`: for the first RAF, `scan_info` width and height equal `decode_file` dimensions; the Half decode is within 2 px of half of each; `camera` is not empty; `iso` is `Some`.
- Ignored, with `FNG_SAMPLES`: four threads each calling `decode_file_sized(Half)` on different RAFs all succeed and the whole run takes under 12 seconds.

## Task 4: Trims, clip shares, render modes, straighten

**Track:** core
**Model:** opus-medium
**Depends on:** Task 1
**Files:**
- Modify: crates/fng-engine/src/analyze.rs
- Modify: crates/fng-engine/src/convert.rs
- Modify: crates/fng-engine/src/warp.rs
- Modify: crates/fng-engine/src/export.rs
**Interfaces:**
- Produces: `clip_shares`, `render`, `probe`, `straightened_corners`, `output_size`, `crop`, `resize_to`, `export_name`
- Consumes: `ContractTypes`
**Test:** `cargo test -p fng-engine analyze && cargo test -p fng-engine convert && cargo test -p fng-engine warp && cargo test -p fng-engine export`

- `levels`: after the clip rule, `black[c] += adjust.black_trim[c]`, `white[c] += adjust.white_trim[c]`; then if `white[c] - black[c] < 0.01`, set `white[c] = black[c] + 0.01`.
- Exposure in `convert`: with `e = 2^(exposure / 2.2)` (a gain of `2^exposure` in linear light under a 2.2 gamma), the per-channel formula becomes `y = clamp((x - black) / (white - black) * gain[c] * e)`, then the brightness power as today. Exposure 0 leaves every output value identical to the current build.
- `clip_shares`: with `gain[c] = [2^(T/200), 2^(-tint/200), 2^(-T/200)][c] * 2^(exposure / 2.2)`, matching `convert`, low = percent of the channel's histogram mass with `x < black`, high = percent with `x > black + (white - black) / gain`.
- `render`: `Positive` is `convert`; `Negative` returns the frame unchanged; with `clipping` and `Positive`, a pixel with any output channel equal to 65535 becomes `[65535, 8192, 8192]`, else one with any channel equal to 0 becomes `[0, 16384, 65535]`.
- `probe`: nearest pixel at normalized `x, y` (clamped); negative = stored value / 65535 per channel; positive = converted value >> 8.
- `straightened_corners`: rotate each corner about the quad's centroid in pixel space: with `dx, dy` the offsets in pixels and `θ` in radians, `x' = cx + dx cos θ + dy sin θ`, `y' = cy - dx sin θ + dy cos θ`, back to normalized. `extract_frame` applies it when `straighten != 0` before computing the homography, and applies `flip_v` after `flip_h`.
- `output_size`: factor the size computation out of `extract_frame` and call it there.
- `crop`, `resize_to` (Triangle filter), `export_name`: tokens `{name}` = original stem, `{roll}` = roll name, `{frame}` = 1-based index padded to 2 digits; a blank pattern means `{name}`; `/`, `\` and `:` in the result become `-`.

Tests:
- Trims: `black_trim[0] = 0.05` raises `levels.black[0]` by 0.05 and leaves channels 1 and 2 equal to the untrimmed levels.
- Guard: `black_trim = 0.2`, `white_trim = -0.2` on a narrow histogram gives `white - black == 0.01`.
- `clip_shares` on a histogram with 10 percent of pixels below `black` and 5 percent above `white`, zero temperature: `(10, 5)` within 0.5.
- Exposure: with exposure 0 the output equals the current `convert` output for the existing test frames; exposure +1.0 maps a pixel whose `y` was 0.5 to `0.5 * 2^(1/2.2)` (0.685) within 1/255; exposure +3.0 clips a `y` of 0.5 to 65535; `clip_shares` high rises when exposure rises.
- `render` Negative equals the input; clipping marks a pixel converted to 65535 as `[65535, 8192, 8192]`.
- `straightened_corners(full corners, 100, 100, 90.0)` = `[[0,1],[0,0],[1,0],[1,1]]` within 1e-4; degrees 0 returns the input.
- `flip_v` on a 2x2 frame swaps the rows; `output_size` equals the dimensions `extract_frame` returns for three geometries (rotation 0, rotation 90, inset 0.05).
- `crop` rect `[0.5, 0.5, 0.5, 0.5]` of an 8x6 image is 4x3 and its first pixel is the source pixel (4, 3).
- `export_name("{roll}-{frame}", "Slab", 3, "_DSF9316")` = `Slab-03`; `export_name("", ...)` = `_DSF9316`; `"a/b:{name}"` gives `a-b-_DSF9316`.

## Task 5: Library: copy progress and roll summaries

**Track:** core
**Model:** opus-low
**Depends on:** Task 1
**Files:**
- Modify: crates/fng-library/src/store.rs
- Modify: crates/fng-library/src/lib.rs
**Interfaces:**
- Produces: `import_with`, `RollSummaryCounts`
- Consumes: `ContractTypes`
**Test:** `cargo test -p fng-library`

`import_with` is the current `import` with `on_copied(done, total, file_name)` called after each file is copied; `import` delegates with a no-op. `list_rolls` fills the new `RollSummary` fields as defined under "Rust types". New frames from an import have `meta: None`, `exported_at: None`, `width: 0`.

Tests:
- `import_with` of 3 files calls back `(1,3)`, `(2,3)`, `(3,3)` with the file names in order.
- Summary of a roll with 4 frames, of which one has `width == 0`, one is `NeedsReview` with a width, one has `vividness = 1.0`, one has `exported_at`: `pending 1`, `needs_review 1`, `adjusted 1`, `exported 1`, `cover_frame_ids` holds the three non-pending ids in order, `disk_bytes` is the sum of the four file sizes.
- `scanned_at` is the earliest `taken_at`; with no `taken_at` it equals `created_at`.

## Task 6: Import pipeline: stages, ETA, cancel, resume

**Track:** core
**Model:** opus-medium
**Depends on:** Task 3, Task 5
**Files:**
- Modify: app/src-tauri/src/pipeline.rs
- Modify: app/src-tauri/src/state.rs
- Modify: app/src-tauri/src/commands.rs
- Modify: app/src-tauri/src/lib.rs
- Test: app/src-tauri/tests/pipeline.rs
**Interfaces:**
- Produces: `import_pipeline`, `process_pending`, `cancel_job`, `ProgressClock`
- Consumes: `decode_file_sized`, `scan_info`, `import_with`, `ContractTypes`
**Test:** `cargo test -p fng-app --test pipeline import`

`state.rs`: add `cancel_import: AtomicBool`, `cancel_export: AtomicBool`. `pub fn cancel_job(state, job: &str)` sets the matching flag; each pipeline clears its flag when it starts.

`ProgressClock` in `pipeline.rs`: created with the job, roll id and total; holds the start `Instant`; `event(frame, stage, status, copied, processed, frame_ms) -> Progress` computes `done = processed`, `fraction` and `eta_ms` by Constraint 5.

`import_pipeline(state, paths, target, on_progress)`:
1. Under the `rolls` lock, `lib.import_with(...)`, emitting `stage: "copying"` per copied file.
2. `process_frames` over the new frame ids.
3. Returns the reloaded roll, `new_frame_ids`, `skipped`, `canceled`.

`process_pending(state, roll_id, on_progress)`: `process_frames` over the roll's frames with `width == 0`; `new_frame_ids` lists them.

`process_frames`, on a pool of `IMPORT_THREADS`, per frame, unless the cancel flag is set when the frame's turn comes:
1. emit `reading`; `scan_info(original)`; `decode_file_sized(original, RawSize::Half)`; `make_proxy(.., PROXY_EDGE)`; save the proxy TIFF.
2. emit `edges`; `detect_frame(&proxy)`; geometry as `detected_geometry` builds it today.
3. emit `color`; extract the proxy frame and analyze it; put it in `state.frames` (so the first view is instant).
4. Under the `rolls` lock: load the roll, set the frame's `width`, `height` (from `scan_info`), `meta`, `geometry`; save.
5. emit `done` with `frame_id`, `status` and `frame_ms`.
A frame whose decode fails: emit `failed`; under the lock remove that frame from the roll; add its original's path to `skipped`. The file in `Originals/` stays.

Commands: `import_files` unchanged in signature; add `process_pending(roll_id)` (events on `import-progress`) and `cancel_job(job)`; register them in `lib.rs`.

Tests (synthetic PNG scans as in the existing test file):
- Import of 2 scans emits, per frame, `reading, edges, color, done` in that order after 2 `copying` events; `fraction` never decreases and ends at 1.0; the saved roll has both widths 600 and status `auto`.
- After the first `done` event, `roll.json` on disk already has that frame's width (read inside the callback).
- `eta_ms` is `None` on the first event.
- Cancel set from the callback at the first `done` with `IMPORT_THREADS` forced to 1 through a test-only parameter: result `canceled: true`, one frame processed, the other has `width == 0`; `process_pending` then finishes it and returns `canceled: false`.
- A corrupt `bad.png` among the inputs is in `skipped`, is not in the roll, and its copy still exists in `Originals/`.

## Task 7: Views, thumbnails, probe, export pipeline

**Track:** core
**Model:** opus-medium
**Depends on:** Task 4, Task 6
**Files:**
- Create: app/src-tauri/src/view.rs
- Modify: app/src-tauri/src/pipeline.rs
- Modify: app/src-tauri/src/state.rs
- Modify: app/src-tauri/src/commands.rs
- Modify: app/src-tauri/src/lib.rs
- Modify: app/src-tauri/Cargo.toml
- Test: app/src-tauri/tests/view.rs
- Test: app/src-tauri/tests/pipeline.rs
**Interfaces:**
- Produces: `render_view`, `probe_pixel`, `get_thumbnail`, `get_frame_size`, `estimate_export`, `export_pipeline`
- Consumes: `render`, `probe`, `crop`, `resize_to`, `output_size`, `export_name`, `clip_shares`, `ProgressClock`, `cancel_job`, `decode_file_sized`
**Test:** `cargo test -p fng-app --test view && cargo test -p fng-app --test pipeline export`

`state.rs`: `full: Mutex<Option<FullFrame>>` with `FullFrame { frame_id, geometry, frame: Arc<Image16> }`; `thumbs: Mutex<HashMap<String, Arc<Vec<u8>>>>` cleared when it reaches 512 entries. `set_library_root` clears both.

`view.rs`:
- `render_view(state, roll_id, frame_id, view, override)`: source `proxy` uses `cached_frame`; source `full` uses the `FullFrame` when its `frame_id` and `geometry` match, else decodes `RawSize::Full`, extracts with `Interp::Bicubic`, stores it (replacing the previous one) and uses it. Then `crop(rect)`, `render(mode, clipping)` with the proxy frame's `Analysis`, `resize_to(out_width, out_height)`, JPEG quality 90. `out_width` or `out_height` of 0 or above 4096 is the error `"View size out of range"`.
- `probe_pixel`: `probe` on the proxy frame; `x`, `y` in the result are `round(x * W)`, `round(y * H)` with `(W, H) = output_size(frame.width, frame.height, &frame.geometry)`.
- `get_thumbnail(kind)`: `positive` = the proxy frame rendered with the frame's effective adjust; `scan` = the proxy itself; both resized to long edge 320, JPEG quality 85. Cache key: frame id, kind and a hash of the JSON of geometry, effective adjust and tuning. A pending frame gives the error `"Frame is not processed yet"`.
- `get_frame_size(roll_id, frame_id, geometry)`: `output_size` with the frame's width and height.
- `estimate_export(roll_id, frame_ids, preset)`: per frame, `output_size` scaled so the long edge is `preset.long_edge` when set and smaller; bytes = `w * h * 3 * bit_depth / 8` for TIFF, `w * h * 3 * (0.04 + 0.26 * (quality / 100)^3)` for JPEG; `free_bytes` from `libc::statvfs` on the destination's volume on unix, `None` elsewhere.
- `analysis_view` (in `pipeline.rs`) also fills `auto_black`, `auto_white` (levels with zero trims in the effective adjust) and `clip_low`, `clip_high`.

`export_pipeline`: clears `cancel_export`; uses `ProgressClock` (job `export`); per frame on `EXPORT_THREADS`: skip when canceled; emit `reading`; decode Full (the gate serializes it); extract Bicubic; convert; emit `writing`; encode to `export_name(preset.naming, roll.name, index, stem)` made unique as today; emit `done` with `frame_ms`. A pending frame is the error `"<file>: not processed yet"`. At the end, under the `rolls` lock, set `exported_at` (now, RFC 3339 UTC) on the frames written. Result carries `canceled`.

Commands for all of the above, registered in `lib.rs`; blobs returned as `Response` like `render_preview`.

Tests:
- `render_view` proxy, rect `[0,0,1,1]`, out 200x100: a JPEG that decodes to 200x100.
- `render_view` full on a 600x400 PNG scan, rect `[0.25,0.25,0.5,0.5]`: succeeds; a second call with the same frame does not decode again (assert through `pub static FULL_DECODES: AtomicUsize` in `view.rs`, incremented at each full decode).
- `render_view` with `out_width: 5000` is `Err("View size out of range")`.
- `probe_pixel(0.5, 0.5)`: `negative` values in 0..=1, `x`, `y` at half the output size.
- `get_thumbnail` twice returns the same bytes; after `set_frame_adjust` it returns different bytes.
- `estimate_export` for a TIFF 16 preset: `bytes == w * h * 6` per frame and `files == frame_ids.len()`.
- Export with naming `{roll}-{frame}` writes `<roll>-01.tif`; afterwards the frame's `exported_at` is set; progress stages per frame are `reading, writing, done`.
- Export canceled from the callback at the first `done` (one thread): `canceled: true` and one file written.

## Task 8: Library screen

**Track:** screens-a
**Model:** opus-low
**Depends on:** Task 2
**Files:**
- Modify: app/src/screens/Library.tsx
- Create: app/src/screens/library.css
- Test: app/src/screens/Library.test.tsx
**Interfaces:**
- Produces: `LibraryScreen`
- Consumes: `UiKit`, `StoreV2`, `formatHelpers`, `ApiV2`
**Test:** `pnpm -C app exec vitest run src/screens/Library`

Rebuild the screen after the mockup's Library section, with the red glow. Header: `Rolls`, the line `<n> ROLLS · <frames> FRAMES · <size>`, a search field (placeholder `Search rolls, stocks, dates`), `Segmented` Wall/List (persisted in `localStorage` key `fng.libraryView`), a sort control (`Newest`, `Oldest`, `Name`), a `LOOSE FRAMES · <n>` pill when the loose collection has frames (opens it), and the primary button `Import scans`.
Wall: one card per roll: a matted cover of up to three `Thumb`s (`cover_frame_ids`; a plain `--paper` mat when empty), the name, and three meta lines: `<STOCK> · <n> FRAMES`; `<framed> framed · <adjusted> adjusted · <exported> exported`, where framed = frames − pending − needs_review, with `· <n> need review` and `· <n> not processed` appended when above zero; `Scanned <YYYY-MM-DD> · <size>`. A thin `ProgressBar` with fraction `(adjusted + exported) / (2 * frame_count)`.
List: a table with columns Name, Stock, Frames, Review, Adjusted, Exported, Scanned, Size.
Search filters by case-insensitive substring over name, film stock and the scanned date. Opening a roll goes to the Frame step when `pending + needs_review > 0`, else to Color. Keep the existing rename, library-folder row (now a footer bar) and the library problem message.

Tests (mock Api):
- Three rolls render with their meta lines; the roll with pending frames shows `3 not processed`.
- Typing `gold` leaves only the Kodak Gold roll.
- Sort `Name` orders the cards alphabetically.
- Switching to List shows a table with one row per roll and survives a remount.
- Clicking a roll with `needs_review > 0` sets the screen to `frame`; one without sets `color`.

## Task 9: Import screen with live progress

**Track:** screens-a
**Model:** opus-low
**Depends on:** Task 8
**Files:**
- Modify: app/src/screens/Import.tsx
- Create: app/src/screens/import.css
- Create: app/src/screens/JobProgress.tsx
- Test: app/src/screens/Import.test.tsx
**Interfaces:**
- Produces: `ImportScreen`, `JobProgress`
- Consumes: `UiKit`, `StoreV2`, `formatHelpers`, `ApiV2`
**Test:** `pnpm -C app exec vitest run src/screens/Import`

The form keeps its fields and rules (roll or frames, roll name required, film stock, choose files), restyled with the kit on the red-glow background.

`JobProgress({ title, sub, events, rollId, onCancel })` is the mockup's "Developing" view: `ProgressRing` at the latest `fraction` holding the `Thumb` (kind `positive`) of the latest frame whose stage is `done`, fading in over 1 second; the countdown from `useCountdown(eta_ms)` shown as a large number with `SECONDS LEFT` (or `MINUTES LEFT` from 90 s; `Estimating…` while null); `Frame <done> of <total>`; a `KeyValue` with `Elapsed` (`formatClock`), `Speed` (`<elapsed / done> s / frame`, one decimal, a dash until one is done) and `Edges found` (`<a> auto · <r> review`, counted from `status` on `done` events); a file table of the 8 rows around the work in progress: file name, `formatStage(stage)` (`done` in `--ok`, `failed` in `--warn`), and `frame_ms` in seconds with one decimal; and a `CANCEL` pill that calls `onCancel` once and then reads `Canceling…`.

`Import` shows `JobProgress` while the import runs, with title `Developing` and sub `“<roll name>” · <film stock>`. On finish: with skipped files, the existing message and `Continue`; when canceled, the message `Import canceled. <n> scans are not processed yet.` with `Continue`; else straight to the Frame step.

Tests (mock Api):
- The Import button is disabled until files are chosen and, for a roll, a name is typed.
- During a mock import the ring's `aria-valuenow` rises and the text `Frame 2 of 3` appears.
- A `done` event with status `needs_review` raises the review count in `Edges found`.
- Clicking `CANCEL` calls `cancelJob("import")` once and the canceled message appears.
- After a full import the screen is `frame` and the store's roll has the new frames.

## Task 10: Frame step

**Track:** screens-b
**Model:** opus-medium
**Depends on:** Task 2
**Files:**
- Modify: app/src/screens/FrameStep.tsx
- Create: app/src/screens/frame/CornerEditor.tsx
- Create: app/src/screens/frame/frame.css
- Modify: app/src/lib/geometry.ts
- Test: app/src/screens/FrameStep.test.tsx
- Test: app/src/lib/geometry.test.ts
**Interfaces:**
- Produces: `FrameScreen`
- Consumes: `UiKit`, `StoreV2`, `formatHelpers`, `ApiV2`
**Test:** `pnpm -C app exec vitest run src/screens/FrameStep src/lib/geometry`

Rebuild after the mockup's Frame section. `frame/CornerEditor.tsx` starts from `components/CornerEditor.tsx` (which stays in place) and adds: the dimmed area outside the quad, the thirds grid inside it, a selected corner (filled `--red`), and a loupe: a 150px circle showing the scan at 4x around the selected corner with red crosshairs, placed inside the quad next to that corner, shown while a corner is selected and `Loupe` is on.

- Toolbar: `Segmented` Fit/100%/200% (CSS scale of the scan preview with scrolling), toggles `Loupe` (L), `Thirds` (G), `Show result` (P: replaces the editor with `renderView` proxy positive of the saved geometry), the count line `<a> auto · <r> need review · <c> confirmed`, then `Undo`, `Re-detect` (D), `Re-detect all`, `Apply to all frames`.
- Left panel: the frame list: 2-digit number, `Auto` / `Needs review` (in `--warn`) / `Confirmed` (in `--ok`) / `Not processed`, and the confidence with 2 decimals.
- When the roll has pending frames: a banner above the stage `<n> scans are not processed yet` with the button `Resume`, which runs `processPending` and shows the `ProgressBar` and `formatEta` in the banner; pending frames show no editor.
- Right panel: `Detection` (status, confidence); `Corners (px)`: a table TL, TR, BR, BL with X and Y `NumberField`s in scan pixels (normalized × frame width or height, integers), the selected corner marked; `Orientation`: buttons `⟲ 90°`, `⟳ 90°`, `Flip ↔`, `Flip ↕`, sliders `Inset` (0 to 5 %, step 0.1, stored as a fraction) and `Straighten` (−10 to 10°, step 0.1, neutral 0); `Result` from `getFrameSize` (debounced 150 ms): `Size`, `Aspect` (width / height, 2 decimals), `Megapixels` (1 decimal). The primary button `Confirm · next frame` (Enter) sets status `confirmed`, saves, and selects the next frame; on the last frame it goes to Color.
- Keys: Tab and Shift+Tab cycle the selected corner; arrows move it 1 scan pixel, with Shift 10; Left/Right change frame only when no corner is selected (Escape clears the corner selection).
- Geometry is saved with `setGeometry` 300 ms after the last change and at once on release of a drag; each committed change pushes a history entry (`label` such as `Frame 03 · Corner TL`, `Frame 03 · Straighten`). `Undo` is `store.undo`.
- `lib/geometry.ts` gains `toPixels(corners, width, height)`, `fromPixels`, and `nudge(corners, index, dx, dy, width, height)` clamped to the scan.

Tests (mock Api):
- The list shows one row per frame with statuses; the count line matches.
- Typing 1200 in TL X saves a geometry whose first corner x is `1200 / width`.
- ArrowRight with TL selected moves x by `1 / width`; Shift+ArrowRight by `10 / width`.
- `⟳ 90°` saves rotation 90, then 180; `Flip ↕` saves `flip_v: true`.
- `Confirm · next frame` saves status `confirmed` and selects the second frame.
- A roll with pending frames shows the banner; `Resume` calls `processPending`.
- `nudge` does not move a corner outside 0..1.

## Task 11: Color step

**Track:** screens-b
**Model:** opus-medium
**Depends on:** Task 10
**Files:**
- Modify: app/src/screens/ColorStep.tsx
- Create: app/src/screens/color/Viewer.tsx
- Create: app/src/screens/color/PointsTable.tsx
- Create: app/src/screens/color/color.css
- Create: app/src/screens/color/TuningPanel.tsx
- Test: app/src/screens/ColorStep.test.tsx
- Test: app/src/screens/color/Viewer.test.tsx
**Interfaces:**
- Produces: `ColorScreen`
- Consumes: `UiKit`, `StoreV2`, `formatHelpers`, `ApiV2`, `FrameScreen`
**Test:** `pnpm -C app exec vitest run src/screens/ColorStep src/screens/color`

Rebuild after the mockup's Color section. Keep the existing rules: effective adjust = roll + frame, live preview through an `AdjustOverride` using `lib/latest.ts` so only the newest response is shown, saves debounced 300 ms, copy and paste of a frame's adjust, the tuning panel on Cmd+Shift+T (`color/TuningPanel.tsx` is the existing panel restyled with the kit; `components/TuningPanel.tsx` stays in place).

`Viewer({ rollId, frameId, override, zoom, mode, clipping, grid, readout, frameSize, onRenderMs })`:
- `zoom` is `"fit" | 0.5 | 1 | 2`. Fit requests `source: "proxy"`, rect `[0,0,1,1]`, at the stage's size × `devicePixelRatio`. Other zooms request `source: "full"` with the rect of the visible region (`viewport / (frameSize × zoom)`, centered on the pan position) and show `Loading full resolution…` over the proxy image until the first full response arrives. Dragging pans; requests are debounced 80 ms.
- `mode` `"positive" | "negative" | "split"`: split shows the positive with the negative clipped to the right of a draggable vertical divider, with `AFTER` and `BEFORE` labels.
- `clipping` passes `clipping: true` for the positive image. `grid` draws thirds. With `readout`, pointer movement (throttled 60 ms) calls `probePixel` and shows the tooltip: `x <x>  y <y>`, `R G B` in channel colors with percentages (value / 255), and `negative` with 2 decimals.

Screen:
- Toolbar: zoom `Segmented` (Fit, 50%, 100%, 200%); view `Segmented` (Positive, Negative, Split); toggles `Clipping` (J), `Grid` (G), `Readout` (I); the file name; `Undo` (Cmd+Z), `Redo` (Shift+Cmd+Z), `Copy` (Cmd+C), `Paste` (Cmd+V), and `Reset frame` or `Reset roll` by scope.
- Left panel: `Scan` (`Camera`, `Lens`, `Exposure` as `1/15 · f/8 · ISO 125`, `Scanned`, `Sensor`, `Frame` from `getFrameSize`, `File` as size and extension; a dash for missing values), `Frame edges` (status, confidence, rotation, inset, straighten), `History` (the store's entries, the current one highlighted; clicking an entry undoes or redoes to it).
- Right panel: `Histogram` with a mode `Segmented` (RGB, R, G, B); `PointsTable`: rows R, G, B with `Black` and `White` `NumberField`s (3 decimals, step 0.001) and `CLIP ▼`, `CLIP ▲` percentages with one decimal (in `--warn` above 1.5). Committing a point adds `typed − shown` to that channel's trim in the current scope, clamped to ±0.2; a point whose effective trim (roll + frame) is not zero shows the trim after the value in `--red` (for example `−.006`). Then the scope toggle `Whole roll` / `This frame` (loose frames: `This frame` only), five `Slider`s in the order Exposure (−3.00 to 3.00, step 0.05, 2 decimals, shown with a sign), Vividness, Brightness, Temperature, Tint, each with the note `<roll value> roll  <frame value> frame` (the mockup shows four; Exposure is added above them in the same style), and the buttons `Auto points` (zeros the six trims of the scope), `Sync to selected` (copies this frame's frame adjust to every frame in `selectedIds`, disabled when it is empty), and the primary `Next: Export`.
- `Filmstrip` with kind `positive`, badge `● adj` for frames whose adjust is not the default, `version` bumped when a frame's adjust or the roll adjust is saved.
- `StatusBar`: left `<zoom> · <w> × <h> px`, `sRGB · 16-bit`, `Clip rule: <rule>`, `Edge percentile <v>`, `Render <n> ms`; right the hints `← → frame`, `\ before/after`, `Z zoom`, `⇧ drag = fine`, `double-click = reset`.
- Keys: Left/Right frame; `\` held shows the negative; Z toggles Fit and 100%; J, G, I; the Cmd combinations above.
- Every committed change pushes a history entry: `Roll · Exposure` / `+0.35`, `Roll · Vividness` / `+1.0`, `Frame · Red white pt` / `−0.006`, `Frame · Paste`, `Roll · Auto points`.

Tests (mock Api):
- Committing `0.5` in the Exposure field in frame scope saves `exposure: 0.5` on the frame's adjust.
- Dragging Vividness in roll scope calls `renderView` with an override and, after the debounce, `setRollAdjust` once; the note shows the roll and frame parts.
- Committing `0.300` in the Red black field when the shown value is `0.280` saves `black_trim[0] ≈ 0.02` in the current scope; the trim `+.020` appears.
- `Auto points` saves zero trims and pushes a history entry; `Undo` restores the previous trims through the Api.
- `Sync to selected` with two other frames selected calls `setFrameAdjust` for both.
- Zoom `100%` requests `source: "full"` with a rect narrower than 1; Fit requests `proxy` and `[0,0,1,1]`.
- Toggling `Clipping` requests `clipping: true`; holding `\` requests `mode: "negative"`.
- A slow older response arriving after a newer one is not shown (`Viewer` test with two deferred promises).
- Cmd+C then Cmd+V on another frame saves the copied adjust there.

## Task 12: Export step

**Track:** screens-b
**Model:** opus-low
**Depends on:** Task 11
**Files:**
- Modify: app/src/screens/ExportStep.tsx
- Create: app/src/screens/export.css
- Test: app/src/screens/ExportStep.test.tsx
**Interfaces:**
- Produces: `ExportScreen`
- Consumes: `UiKit`, `StoreV2`, `formatHelpers`, `ApiV2`, `ColorScreen`
**Test:** `pnpm -C app exec vitest run src/screens/ExportStep`

Rebuild after the mockup's Export section, keeping the existing preset rules (built-ins cannot be changed or deleted; editing one makes an unsaved custom preset that can be saved under a new name).

- Toolbar: `Select all`, `None`, `Adjusted only`, and `<n> of <total> selected`. Pending frames cannot be selected and read `Not processed`.
- Grid: one tile per frame with `Thumb` (positive), a checkbox with the 2-digit number, the output size `<w>×<h>` and the format and size (`TIFF 16`, `148 MB`) from `estimateExport` (called 200 ms after the selection or preset changes).
- Right panel: `Presets` list with `+ new`; `Settings`: Format (JPEG, TIFF), Bit depth (8, 16; TIFF only), Quality (1 to 100; JPEG only), Long edge (`Full size` or a number of pixels), Profile (the fixed text `sRGB`), Naming (text, placeholder `{name}`, with the hint `{name} {roll} {frame}`), Folder (default `…/<roll>/Exports/<preset>` or a chosen folder), and `modified ●` when it differs from the selected preset; `Output`: Files, Total size (`≈` + `formatBytes`), Free space; a warning line `Not enough free space` in `--warn` when `bytes > free_bytes`.
- Primary `Export <n> frames`. While running: `Writing <done> of <total>`, `formatEta`, a `ProgressBar`, and `Cancel` (calls `cancelJob("export")`). Afterwards: `Exported <n> files` or `Export canceled after <n> files`, with `Show in Finder` (`revealPath`).

Tests (mock Api):
- `Adjusted only` selects exactly the frames whose adjust is not the default.
- Changing Quality on a built-in shows `modified ●` and leaves the built-in unchanged in settings.
- The total size line shows the estimate's bytes formatted; the warning appears when the mock reports less free space.
- `Export 2 frames` calls `exportFrames` with the two ids and the edited preset including `naming`.
- `Cancel` during a mock export calls `cancelJob("export")` and shows the canceled message.

## Task 13: Wiring, cleanup, speed check, app build

**Track:** integration
**Model:** opus-medium
**Depends on:** Task 7, Task 9, Task 12
**Files:**
- Modify: app/src/App.tsx
- Modify: app/src/main.tsx
- Modify: app/src-tauri/tauri.conf.json
- Create: app/src-tauri/tests/speed.rs
- Modify: crates/fng-cli/src/main.rs
- Modify: README.md
- Modify: CLAUDE.md
- Test: app/src/App.test.tsx
**Interfaces:**
- Produces: `LightsOnApp`
- Consumes: `LibraryScreen`, `ImportScreen`, `FrameScreen`, `ColorScreen`, `ExportScreen`, `import_pipeline`, `export_pipeline`, `render_view`
**Test:** `pnpm -C app exec vitest run src/App.test.tsx && pnpm -C app exec tsc --noEmit && FNG_SAMPLES="/Users/jonmoses/film-negative-guide/samples" cargo test -p fng-app --test speed -- --ignored --nocapture && pnpm -C app tauri build --debug --bundles app`

- `App.tsx`: the root element carries `data-light="white"` on Frame, Color and Export when `whiteLight` is on, else `data-light="safe"` (the red glow layer of `base.css` shows only for `safe`). Remove the import of `app.css`; delete `app/src/app.css` and every file under `app/src/components/` that nothing imports any more, with their tests. `tauri.conf.json`: window title `Film Negative Guide`, minimum size 1180 × 760, `titleBarStyle: "Overlay"` with a hidden title.
- The CLI (`fng detect`, `convert`, `batch`) uses `RawSize::Half` for detection and analysis and Full only for the written output.
- `tests/speed.rs` (ignored, needs `FNG_SAMPLES`): import all 36 samples as one roll into a temporary library with `import_pipeline`; print the total and the mean of `frame_ms`; assert the total is at most 108 seconds, no file is skipped, and every frame has a width above 0. Then export 4 frames with the Highest Quality preset and assert at most 40 seconds.
- Run the existing sample check (`cargo test -p fng-cli --test samples -- --ignored --nocapture` with `FNG_SAMPLES`) and confirm detection results are no worse than the table in `README.md` (lomography 10 of 11 auto, kodakGold200 9 of 11, MegaExpiredFilm 14 of 14); if the half-size proxy changes a result, record the new table in `README.md` and say so in the report.
- `README.md`: the speed figures measured, the speed check command, and the new shortcuts table. `CLAUDE.md`: add under Engine `Only one LibRaw call runs at a time (RAW_GATE); import decodes at half size, full size is for export and 100% views.` and under a new heading `## Interface` the lines `docs/design/lights-on-pro.html is the visual reference.` and `The stage behind a photo is neutral gray; red glow only in Library and Import.`

Tests:
- `App` with the mock Api: Library renders; opening a roll and pressing the `III Export` tab shows the Export step; the root has `data-light="white"` there and `data-light="safe"` on Library.
- The speed test's assertions above.
- The app bundle builds.
