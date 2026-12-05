# Film Negative Guide (FNG): first build

**Branch:** fng-first-build
**Suite:** `cargo test --workspace && pnpm -C app test`

## Goal
- Importing camera RAW, TIFF, JPEG or PNG scans as a roll or as loose frames copies them into `~/Pictures/Film Negative Guide/` and finds the four corners of every frame without help.
- The Frame step shows each scan with its detected corners; dragging a corner, rotating or flipping changes the crop and keystone correction of the converted picture.
- The Color step converts negatives to positives automatically, with Vividness, Brightness, Temperature and Tint set for the whole roll first and then offset per frame; a hidden tuning panel switches the clip rule live.
- The Export step writes files with the built-in presets "Highest Quality", "Social Media" and "Full-Size JPEG", or with custom settings that can be saved as a preset.

## Design

```mermaid
flowchart LR
  subgraph app["app/ (Tauri 2 window)"]
    UI["React screens<br/>Library, Import, FrameStep,<br/>ColorStep, ExportStep"]
    API["app/src/api<br/>Api interface, tauri.ts, mock.ts"]
    CMD["app/src-tauri (fng-app)<br/>commands.rs, state.rs, pipeline.rs"]
  end
  subgraph crates
    ENG["fng-engine<br/>decode, frame, warp,<br/>analyze, convert, export"]
    LIB["fng-library<br/>config, model, store, import"]
    CLI["fng-cli<br/>fng detect / convert / batch"]
  end
  RAW["LibRaw 0.22<br/>(raw_shim.cpp)"]
  DISK[("~/Pictures/Film Negative Guide<br/>Rolls/, Frames/, .cache/")]
  UI -->|1| API -->|2| CMD
  CMD -->|3| LIB -->|4| DISK
  CMD -->|5| ENG -->|6| RAW
  CLI -->|7| ENG
```

1. Screens call only the `Api` interface, never Tauri directly.
2. `tauri.ts` turns each `Api` method into one `invoke` of the command with the same snake_case name.
3. Commands read and write rolls through `fng-library`.
4. The library owns every file under the library root.
5. Commands call the engine for decoding, frame detection, preview rendering and export.
6. The engine decodes camera RAW through a C++ shim over LibRaw.
7. The CLI runs the engine over a folder of samples, for checking results without the app.

| Component | Responsibility | Depends on |
|---|---|---|
| `fng-engine` | Shared types; decode any input to 16-bit RGB; detect frame corners; perspective warp; histogram analysis; negative-to-positive conversion; encode exports | LibRaw (system), `image`, `rayon` |
| `fng-library` | Config file; roll and frame records; `roll.json` storage; copying originals into the library | `fng-engine` (types only) |
| `fng-cli` | `fng` binary for sample runs | `fng-engine` |
| `app/src` | React UI in the three-step layout: Frame, Color, Export | `Api` interface |
| `app/src/api` | The `Api` contract, its Tauri implementation and an in-memory mock | none |
| `fng-app` (`app/src-tauri`) | Tauri commands, in-memory caches, import and export pipelines | `fng-engine`, `fng-library` |

The engine works on gamma-encoded 16-bit RGB for every input kind. RAW is rendered by LibRaw to sRGB with fixed daylight white balance, so RAW, TIFF and JPEG follow one path. All color operations are per-channel one-dimensional curves, applied through a 65536-entry lookup table per channel.

Previews are rendered by the engine in Rust from a cached proxy (long edge 1600) and sent to the window as JPEG bytes, so the preview and the export use the same code.

Import flow:

```mermaid
sequenceDiagram
  participant UI
  participant CMD as fng-app
  participant LIB as fng-library
  participant ENG as fng-engine
  UI->>CMD: import_files(paths, target)
  CMD->>LIB: Library::import(paths, target)
  LIB-->>CMD: Roll with new frames (default geometry)
  loop each new frame, 4 workers
    CMD->>ENG: decode_file(original)
    CMD->>ENG: make_proxy(image, 1600)
    CMD->>ENG: save_tiff16(proxy, proxy_path)
    CMD->>ENG: detect_frame(proxy)
    CMD-->>UI: event import-progress {done, total, file_name}
  end
  CMD->>LIB: save_roll(roll with detected geometry)
  CMD-->>UI: Roll
```

Screen flow:

```mermaid
stateDiagram-v2
  [*] --> library
  library --> import: Import
  import --> frame: import finished
  import --> library: Cancel
  library --> color: open a roll or Loose Frames
  frame --> color: Next
  color --> frame: step 1
  color --> export: Next
  export --> color: step 2
  frame --> library: Library
  color --> library: Library
  export --> library: Library
```

## Interfaces

### Library on disk

```
<library_root>/                      default: <Pictures>/Film Negative Guide
  Rolls/<Roll Name>/roll.json
  Rolls/<Roll Name>/Originals/<copied files>
  Rolls/<Roll Name>/Exports/<Preset Name>/<exported files>
  Frames/roll.json                   the loose-frames collection, id "loose"
  Frames/Originals/
  Frames/Exports/<Preset Name>/
  .cache/<roll_id>/<frame_id>.tif    16-bit RGB proxy, long edge 1600
```

Config file: `<config_dir>/com.filmnegativeguide.fng/config.json` (`dirs::config_dir()`), holding `Settings`.

`roll.json` is the serde JSON of `Roll` below, plus `"schema": 1`.

### Rust types (`fng_engine::types`, all `Serialize + Deserialize + Clone + Debug + PartialEq`, enums `#[serde(rename_all = "snake_case")]`)

```rust
pub struct Image16 { pub width: u32, pub height: u32, pub data: Vec<u16> } // RGB interleaved, len = width*height*3; not serde
pub struct Adjust { pub vividness: f32, pub brightness: f32, pub temperature: f32, pub tint: f32 } // Default = all 0.0
impl Adjust { pub fn combined(&self, offset: &Adjust) -> Adjust } // field-wise sum, then clamp to the ranges in Constraint 4
pub enum ClipRule { Offset, WidthFraction, PixelShare }
pub struct Tuning { pub clip_rule: ClipRule, pub edge_percentile: f32 } // Default = Offset, 0.1
pub enum FrameStatus { Auto, NeedsReview, Confirmed }
pub struct Geometry {
    pub corners: [[f32; 2]; 4],   // TL, TR, BR, BL; x and y normalized 0..1 in scan coordinates
    pub inset: f32,               // fraction, default 0.01
    pub rotation: u16,            // 0, 90, 180 or 270, clockwise
    pub flip_h: bool,
    pub status: FrameStatus,
    pub confidence: f32,          // 0..1
}
impl Geometry { pub fn full() -> Geometry } // corners (0,0),(1,0),(1,1),(0,1); inset 0.01; rotation 0; flip_h false; NeedsReview; confidence 0.0
pub enum ExportFormat { Jpeg, Tiff }
pub struct ExportPreset { pub name: String, pub builtin: bool, pub format: ExportFormat, pub bit_depth: u8, pub quality: u8, pub long_edge: Option<u32> }
pub fn builtin_presets() -> Vec<ExportPreset>
pub enum EngineError { Unsupported(String), Decode(String), Io(std::io::Error) } // thiserror
```

`builtin_presets()` returns, in order:

| name | format | bit_depth | quality | long_edge |
|---|---|---|---|---|
| Highest Quality | tiff | 16 | 100 | null |
| Social Media | jpeg | 8 | 85 | 2048 |
| Full-Size JPEG | jpeg | 8 | 95 | null |

### Engine functions

```rust
// decode.rs
pub fn decode_file(path: &Path) -> Result<Image16, EngineError>
pub fn make_proxy(img: &Image16, long_edge: u32) -> Image16
pub fn save_tiff16(img: &Image16, path: &Path) -> Result<(), EngineError>
pub fn load_tiff16(path: &Path) -> Result<Image16, EngineError>
pub const RAW_EXTENSIONS: &[&str]; pub const RASTER_EXTENSIONS: &[&str];
pub fn is_supported(path: &Path) -> bool
// frame.rs
pub struct Detection { pub corners: [[f32; 2]; 4], pub confidence: f32, pub status: FrameStatus }
pub fn detect_frame(img: &Image16) -> Detection
// warp.rs
pub enum Interp { Bilinear, Bicubic }
pub fn extract_frame(img: &Image16, geom: &Geometry, interp: Interp, max_long_edge: Option<u32>) -> Image16
// analyze.rs
pub struct Analysis { pub hist: [Vec<u32>; 3], pub lo: [f32; 3], pub hi: [f32; 3] } // hist: 1024 bins of inverted values
pub fn analyze(frame: &Image16, edge_percentile: f32) -> Analysis
impl Analysis { pub fn quantile(&self, channel: usize, q: f32) -> f32 }
// convert.rs
pub struct Levels { pub black: [f32; 3], pub white: [f32; 3] }
pub fn levels(analysis: &Analysis, adjust: &Adjust, tuning: &Tuning) -> Levels
pub fn convert(frame: &Image16, analysis: &Analysis, adjust: &Adjust, tuning: &Tuning) -> Image16
// export.rs
pub fn resize_long_edge(img: &Image16, long_edge: u32) -> Image16
pub fn to_jpeg_bytes(img: &Image16, quality: u8) -> Vec<u8>
pub fn encode(img: &Image16, preset: &ExportPreset, path: &Path) -> Result<(), EngineError>
```

### Library types and functions (`fng_library`)

```rust
pub enum RollKind { Roll, Loose }
pub struct Frame { pub id: String, pub file_name: String, pub width: u32, pub height: u32, pub geometry: Geometry, pub adjust: Adjust }
pub struct Roll { pub id: String, pub kind: RollKind, pub name: String, pub film_stock: String, pub created_at: String, pub adjust: Adjust, pub frames: Vec<Frame> }
pub struct RollSummary { pub id: String, pub kind: RollKind, pub name: String, pub film_stock: String, pub frame_count: usize, pub created_at: String }
pub enum ImportTarget { Roll { name: String, film_stock: String }, Loose } // serde: #[serde(tag = "kind", rename_all = "snake_case")]
pub struct ImportResult { pub roll: Roll, pub new_frame_ids: Vec<String>, pub skipped: Vec<String> }
pub struct Settings { pub library_root: PathBuf, pub tuning: Tuning, pub export_presets: Vec<ExportPreset> } // export_presets holds user presets only
pub enum LibraryError { NotFound(String), Invalid(String), Io(std::io::Error), Json(serde_json::Error) } // thiserror

impl Settings { pub fn load_from(path: &Path) -> Settings; pub fn save_to(&self, path: &Path) -> Result<(), LibraryError>; pub fn default_path() -> PathBuf; pub fn default_library_root() -> PathBuf }
pub struct Library { pub root: PathBuf }
impl Library {
    pub fn open(root: &Path) -> Result<Library, LibraryError>          // creates root, Rolls/, Frames/, .cache/
    pub fn list_rolls(&self) -> Result<Vec<RollSummary>, LibraryError> // loose collection first when it has frames, then rolls newest first
    pub fn load_roll(&self, roll_id: &str) -> Result<Roll, LibraryError>
    pub fn save_roll(&self, roll: &Roll) -> Result<(), LibraryError>
    pub fn rename_roll(&self, roll_id: &str, name: &str, film_stock: &str) -> Result<Roll, LibraryError>
    pub fn import(&self, paths: &[PathBuf], target: &ImportTarget) -> Result<ImportResult, LibraryError>
    pub fn roll_dir(&self, roll_id: &str) -> Result<PathBuf, LibraryError>
    pub fn original_path(&self, roll_id: &str, frame: &Frame) -> Result<PathBuf, LibraryError>
    pub fn proxy_path(&self, roll_id: &str, frame_id: &str) -> PathBuf
    pub fn export_dir(&self, roll_id: &str, preset_name: &str) -> Result<PathBuf, LibraryError>
}
```

### TypeScript contract (`app/src/api/types.ts`)

Field names are the serde names, so snake_case.

```ts
export type Id = string;
export type Point = [number, number];
export type FrameStatus = "auto" | "needs_review" | "confirmed";
export interface Geometry { corners: [Point, Point, Point, Point]; inset: number; rotation: 0 | 90 | 180 | 270; flip_h: boolean; status: FrameStatus; confidence: number }
export interface Adjust { vividness: number; brightness: number; temperature: number; tint: number }
export interface Frame { id: Id; file_name: string; width: number; height: number; geometry: Geometry; adjust: Adjust }
export interface Roll { id: Id; kind: "roll" | "loose"; name: string; film_stock: string; created_at: string; adjust: Adjust; frames: Frame[] }
export interface RollSummary { id: Id; kind: "roll" | "loose"; name: string; film_stock: string; frame_count: number; created_at: string }
export type ImportTarget = { kind: "roll"; name: string; film_stock: string } | { kind: "loose" };
export interface ImportOutcome { roll: Roll; new_frame_ids: Id[]; skipped: string[] }
export type ClipRule = "offset" | "width_fraction" | "pixel_share";
export interface Tuning { clip_rule: ClipRule; edge_percentile: number }
export interface ExportPreset { name: string; builtin: boolean; format: "jpeg" | "tiff"; bit_depth: 8 | 16; quality: number; long_edge: number | null }
export interface Settings { library_root: string; tuning: Tuning; export_presets: ExportPreset[] } // built-in presets first, then user presets
export interface AnalysisView { hist: [number[], number[], number[]]; lo: number[]; hi: number[]; black: number[]; white: number[] } // hist: 256 bins each
export interface Progress { done: number; total: number; file_name: string }
export interface ExportOutcome { dest_dir: string; files: string[] }
export interface AdjustOverride { roll_adjust?: Adjust; frame_adjust?: Adjust }

export interface Api {
  listRolls(): Promise<RollSummary[]>;
  getRoll(rollId: Id): Promise<Roll>;
  renameRoll(rollId: Id, name: string, filmStock: string): Promise<Roll>;
  pickImportPaths(): Promise<string[]>;
  pickFolder(): Promise<string | null>;
  revealPath(path: string): Promise<void>;
  importFiles(paths: string[], target: ImportTarget, onProgress: (p: Progress) => void): Promise<ImportOutcome>;
  getScanPreview(rollId: Id, frameId: Id): Promise<Blob>;
  setGeometry(rollId: Id, frameId: Id, geometry: Geometry): Promise<void>;
  applyGeometryToRoll(rollId: Id, fromFrameId: Id): Promise<Roll>;
  redetectFrame(rollId: Id, frameId: Id): Promise<Geometry>;
  setRollAdjust(rollId: Id, adjust: Adjust): Promise<void>;
  setFrameAdjust(rollId: Id, frameId: Id, adjust: Adjust): Promise<void>;
  renderPreview(rollId: Id, frameId: Id, maxEdge: number, override?: AdjustOverride): Promise<Blob>;
  getAnalysis(rollId: Id, frameId: Id, override?: AdjustOverride): Promise<AnalysisView>;
  getSettings(): Promise<Settings>;
  setTuning(tuning: Tuning): Promise<void>;
  setLibraryRoot(path: string): Promise<Settings>;
  saveExportPreset(preset: ExportPreset): Promise<Settings>;
  deleteExportPreset(name: string): Promise<Settings>;
  exportFrames(rollId: Id, frameIds: Id[], preset: ExportPreset, destDir: string | null, onProgress: (p: Progress) => void): Promise<ExportOutcome>;
}
```

### Tauri commands (`fng-app`)

One command per `Api` method except `pickImportPaths`, `pickFolder` and `revealPath`, which `tauri.ts` implements with `@tauri-apps/plugin-dialog` and `@tauri-apps/plugin-opener`. Command name is the method name in snake_case (`list_rolls`, `get_roll`, `rename_roll`, `import_files`, `get_scan_preview`, `set_geometry`, `apply_geometry_to_roll`, `redetect_frame`, `set_roll_adjust`, `set_frame_adjust`, `render_preview`, `get_analysis`, `get_settings`, `set_tuning`, `set_library_root`, `save_export_preset`, `delete_export_preset`, `export_frames`). Argument keys are the TypeScript parameter names in camelCase (`rollId`, `frameId`, `maxEdge`, `filmStock`, `fromFrameId`, `frameIds`, `destDir`, `override`). `get_scan_preview` and `render_preview` return `tauri::ipc::Response` holding JPEG bytes. Errors are returned as `String`. Events: `import-progress` and `export-progress`, payload `Progress`.

## Constraints
1. American spelling everywhere a user or developer reads: "Color", never "Colour".
2. Product name "Film Negative Guide"; bundle identifier `com.filmnegativeguide.fng`; default library root `<Pictures>/Film Negative Guide`.
3. Importing copies originals; no code path moves, renames or deletes a file outside the library root, and nothing inside `Originals/` is ever modified or deleted.
4. Ranges: vividness -10.0 to 10.0 (step 0.1), brightness, temperature and tint -100 to 100 (step 1). Effective adjust for a frame is `roll.adjust.combined(&frame.adjust)`.
5. Corners are stored normalized 0..1 in scan coordinates, order TL, TR, BR, BL, before rotation and flip.
6. Analysis always runs on the proxy frame (`extract_frame` of the proxy with `Interp::Bilinear`), and the same `Analysis` drives both preview and export.
7. Exports never overwrite: an existing name gets `-2`, `-3`, and so on before the extension.
8. `roll.json` and `config.json` are written to a temporary file in the same folder and renamed into place.
9. Crate versions: `image` 0.25, `rayon` 1, `serde` 1, `serde_json` 1, `thiserror` 2, `uuid` 1, `chrono` 0.4, `dirs` 6, `clap` 4, `cc` 1, `pkg-config` 0.3, `tauri` 2, `tauri-plugin-dialog` 2, `tauri-plugin-opener` 2. Front end: React with TypeScript on Vite, `zustand` 5, `vitest`, `@testing-library/react`, `jsdom`.
10. No commit message carries a Co-Authored-By or Claude-Session trailer.

## Review focus
- A scan whose frame detection is wrong but marked `auto`: the Frame step must still let the user fix it, and the Color step must re-analyze after any geometry change.
- Dragging a slider quickly: the preview shown at rest must be the one for the final slider value, never an earlier render that arrived late.
- A roll adjusted, then frame offsets added, then the roll adjusted again: frame offsets must be kept and still apply on top.
- An export of a 40-megapixel RAW must match the preview in color and crop.
- A 35mm scan with sprocket holes in view: no hole may end up inside the converted frame, since blown holes would set the histogram edges.

## Out of scope
- Windows builds, code signing, notarization, bundling LibRaw into the app, licensing, trials, auto-update.
- Photoshop plugin and Capture One round trip.
- ICC profile handling: input profiles are ignored and outputs are untagged sRGB-encoded data.
- Sharing histogram edges across a roll, automatic brightness, dust removal, positive (slide) film.
- Moving an existing library when the library root changes; deleting rolls or frames from inside the app.

## Tracks
| Track | Tasks | Runs |
|---|---|---|
| foundation | 1 | first, alone |
| engine | 2, 3, 4, 5 | in parallel |
| library | 6 | in parallel |
| ui | 7, 8, 9, 10 | in parallel |
| integration | 11, 12 | last, alone |

## Task 1: Workspace, shared types, app scaffold and API contract

**Track:** foundation
**Model:** opus-low
**Depends on:** none
**Files:**
- Create: Cargo.toml
- Create: crates/fng-engine/Cargo.toml
- Create: crates/fng-engine/src/lib.rs
- Create: crates/fng-engine/src/types.rs
- Create: crates/fng-library/Cargo.toml
- Create: crates/fng-library/src/lib.rs
- Create: crates/fng-cli/Cargo.toml
- Create: crates/fng-cli/src/main.rs
- Create: app/
- Create: app/src/api/types.ts
- Create: app/src/api/mock.ts
- Create: app/src/api/tauri.ts
- Create: app/src/api/index.ts
- Test: app/src/api/mock.test.ts
**Interfaces:**
- Produces: `Image16`, `Adjust`, `Adjust::combined`, `ClipRule`, `Tuning`, `FrameStatus`, `Geometry`, `Geometry::full`, `ExportFormat`, `ExportPreset`, `builtin_presets`, `EngineError`, `Api`, `mockApi`, `tauriApi`, `api`
- Consumes: none
**Test:** `cargo test -p fng-engine types && pnpm -C app test src/api`

Build the skeleton every other task fills in.

Rust workspace: root `Cargo.toml` with `resolver = "2"` and members `crates/fng-engine`, `crates/fng-library`, `crates/fng-cli`, `app/src-tauri`. `fng-engine` is a library with `types.rs` holding every type in "Rust types" above, re-exported from `lib.rs` with `pub use types::*;`. `lib.rs` also declares `pub mod decode; pub mod frame; pub mod warp; pub mod analyze; pub mod convert; pub mod export;` and this task creates each of those six files containing only a `//!` one-line module comment, so later tasks only modify them. `fng-library` depends on `fng-engine` by path and has an empty `lib.rs` with a module comment. `fng-cli` has a binary named `fng` whose `main` prints `fng` and exits 0.

App scaffold: run `pnpm create tauri-app@latest app --template react-ts --manager pnpm --identifier com.filmnegativeguide.fng --yes` from the repository root. If a flag is rejected, produce the same result by hand: a Vite React TypeScript app in `app/` with a Tauri 2 project in `app/src-tauri/`. Then: set the Rust package name in `app/src-tauri/Cargo.toml` to `fng-app` and add path dependencies on `fng-engine` and `fng-library`; set `productName` to `Film Negative Guide` and the window title to `Film Negative Guide`, window size 1280 by 820, in `tauri.conf.json`; add `tauri-plugin-dialog` and `tauri-plugin-opener` on both the Rust and JavaScript sides with their permissions (`dialog:default`, `opener:default`) in the capability file; add `zustand`, and dev dependencies `vitest`, `@testing-library/react`, `@testing-library/user-event`, `@testing-library/jest-dom`, `jsdom`; add `"test": "vitest run"` to `package.json`; configure vitest in `vite.config.ts` with `environment: "jsdom"` and a setup file `src/test-setup.ts` importing `@testing-library/jest-dom/vitest`. Remove the template's demo `greet` command and demo UI; `App.tsx` renders `<main>Film Negative Guide</main>`.

API contract: `types.ts` is the TypeScript block in Interfaces, verbatim. `tauri.ts` exports `tauriApi: Api`, each method one `invoke` as described under "Tauri commands"; preview methods do `new Blob([await invoke<ArrayBuffer>(...)], { type: "image/jpeg" })`; `importFiles` and `exportFrames` subscribe with `listen` to `import-progress` or `export-progress` before invoking and unsubscribe when the invoke settles; `pickImportPaths` calls `open({ multiple: true, filters: [{ name: "Scans", extensions: [...] }] })` with the union of the RAW and raster extension lists from Task 2's description and returns `[]` when cancelled; `pickFolder` calls `open({ directory: true })`; `revealPath` calls `revealItemInDir`. `index.ts` exports `api`, which is `tauriApi` when `"__TAURI_INTERNALS__" in window` and `mockApi` otherwise.

`mock.ts` exports `mockApi: Api` and `resetMock()`, an in-memory implementation good enough to develop and test every screen: it starts with one roll (id `roll-1`, name `Gold 200 Test`, film_stock `Kodak Gold 200`, three frames `f1`, `f2`, `f3` named `_DSF0001.RAF` to `_DSF0003.RAF`, 3000 by 2000, geometry with corners `[[0.1,0.1],[0.9,0.1],[0.9,0.9],[0.1,0.9]]`, inset 0.01, rotation 0, status `auto`, confidence 0.9; `f3` has status `needs_review`) and an empty loose collection (id `loose`, name `Loose Frames`). Setters mutate that state; `importFiles` appends one frame per path to the target (creating a roll with id `roll-2`, `roll-3`, and so on), calls `onProgress` once per path and returns the outcome with `skipped: []`; preview methods return a one-pixel JPEG `Blob`; `getAnalysis` returns 256-bin arrays of ones, `lo` `[0.2,0.25,0.3]`, `hi` `[0.9,0.75,0.7]`, and `black`/`white` equal to `lo`/`hi`; `getSettings` returns `library_root` `/Users/test/Pictures/Film Negative Guide`, default tuning and the three built-in presets followed by saved ones; `saveExportPreset` replaces a user preset with the same name and rejects with `Error("A built-in preset has that name")` when the name matches a built-in; `exportFrames` returns `dest_dir` `/Users/test/Pictures/Film Negative Guide/Rolls/Gold 200 Test/Exports/<preset name>` and one file name per frame.

Test cases:
- `Adjust { vividness: 8, .. }.combined(&Adjust { vividness: 5, .. })` has vividness 10.0; brightness 60 and 70 combine to 100.0; -60 and -70 to -100.0.
- `Tuning::default()` is `Offset` with `edge_percentile` 0.1; `serde_json::to_string(&ClipRule::WidthFraction)` is `"\"width_fraction\""`.
- `Geometry::full()` serializes with `"status":"needs_review"` and `"rotation":0`.
- `builtin_presets()` has the three rows of the table, in order, all `builtin: true`.
- Mock: `listRolls()` returns one summary with `frame_count` 3; after `importFiles(["/a.raf","/b.raf"], {kind:"loose"}, cb)` the callback ran twice and `getRoll("loose")` has 2 frames.
- Mock: `setRollAdjust("roll-1", a)` then `getRoll("roll-1")` returns `adjust` equal to `a`; `saveExportPreset` with name `Social Media` rejects.

## Task 2: Decode RAW, TIFF, JPEG and PNG; proxies

**Track:** engine
**Model:** opus-medium
**Depends on:** Task 1
**Files:**
- Create: crates/fng-engine/build.rs
- Create: crates/fng-engine/src/raw_shim.cpp
- Modify: crates/fng-engine/Cargo.toml
- Modify: crates/fng-engine/src/decode.rs
- Test: crates/fng-engine/src/decode.rs
**Interfaces:**
- Produces: `decode_file`, `make_proxy`, `save_tiff16`, `load_tiff16`, `RAW_EXTENSIONS`, `RASTER_EXTENSIONS`, `is_supported`
- Consumes: `Image16`, `EngineError`
**Test:** `cargo test -p fng-engine decode`

`RAW_EXTENSIONS` = `["raf","cr2","cr3","nef","nrw","arw","srf","sr2","dng","orf","rw2","pef","raw","rwl","3fr","fff","iiq","erf","mrw","x3f","srw"]`. `RASTER_EXTENSIONS` = `["tif","tiff","jpg","jpeg","png"]`. `is_supported` matches the extension case-insensitively against both lists.

`decode_file`: by extension. Raster files: `image::open(path)?.into_rgb16()`; 8-bit sources therefore scale by 257. RAW files: call the shim. Any other extension: `EngineError::Unsupported(<extension>)`. A file that fails to open or parse: `EngineError::Decode(<message>)`.

RAW shim, `raw_shim.cpp`, compiled by `build.rs` with `cc` (`cpp(true)`, `-std=c++17`) and linked through `pkg_config::probe_library("libraw")` (Homebrew LibRaw 0.22 is installed):

```cpp
#include <libraw/libraw.h>
#include <cstdlib>
#include <cstring>
extern "C" {
struct FngRawImage { uint16_t* data; uint32_t width; uint32_t height; int32_t error; };
FngRawImage fng_raw_decode(const char* path) {
  FngRawImage out{nullptr, 0, 0, 0};
  LibRaw raw;
  auto& p = raw.imgdata.params;
  p.output_bps = 16; p.output_color = 1;        // sRGB primaries
  p.gamm[0] = 1.0 / 2.4; p.gamm[1] = 12.92;     // sRGB tone curve
  p.no_auto_bright = 1; p.use_camera_wb = 0; p.use_auto_wb = 0;  // fixed daylight balance
  p.highlight = 0; p.user_flip = 0;             // no rotation: scan coordinates are sensor coordinates
  int rc = raw.open_file(path);
  if (rc == LIBRAW_SUCCESS) rc = raw.unpack();
  if (rc == LIBRAW_SUCCESS) rc = raw.dcraw_process();
  if (rc != LIBRAW_SUCCESS) { out.error = rc; return out; }
  libraw_processed_image_t* img = raw.dcraw_make_mem_image(&rc);
  if (!img) { out.error = rc ? rc : -1; return out; }
  if (img->type != LIBRAW_IMAGE_BITMAP || img->colors != 3 || img->bits != 16) { LibRaw::dcraw_clear_mem(img); out.error = -2; return out; }
  size_t n = (size_t)img->width * img->height * 3;
  out.data = (uint16_t*)std::malloc(n * sizeof(uint16_t));
  std::memcpy(out.data, img->data, n * sizeof(uint16_t));
  out.width = img->width; out.height = img->height;
  LibRaw::dcraw_clear_mem(img);
  return out;
}
void fng_raw_free(uint16_t* data) { std::free(data); }
}
```

The Rust side copies `data` into a `Vec<u16>`, calls `fng_raw_free`, and maps a non-zero `error` to `EngineError::Decode(format!("LibRaw error {error}"))`.

`make_proxy(img, long_edge)`: when the longer side is already at most `long_edge`, return a clone; otherwise downscale to that long edge, keeping aspect ratio (round the short side, minimum 1), with `image::imageops::resize` and `FilterType::Triangle` on an `ImageBuffer<Rgb<u16>, _>`.

`save_tiff16` and `load_tiff16`: 16-bit RGB TIFF through the `image` crate, creating parent folders on save. Enable `image` features `tiff`, `jpeg`, `png` only (`default-features = false`).

Test cases (fixtures are written to a `tempfile::tempdir()` by the test itself; add `tempfile` 3 as a dev-dependency):
- An 8-bit PNG with pixel (255, 0, 128) decodes to (65535, 0, 32896).
- A 16-bit TIFF written with `save_tiff16` reloads through both `load_tiff16` and `decode_file` with identical `data`.
- A 20 by 10 JPEG decodes with width 20, height 10 and `data.len()` 600.
- `decode_file("x.txt")` is `Unsupported("txt")`; a text file renamed to `bad.raf` is `Decode(_)`; a text file renamed `bad.jpg` is `Decode(_)`.
- `make_proxy` of 4000 by 2000 with long edge 1600 is 1600 by 800; of 800 by 600 is unchanged.
- `is_supported("A.RAF")` and `is_supported("b.TIFF")` are true; `is_supported("c.heic")` is false.
- `#[ignore]` test `decodes_real_raw`: for the first `.RAF` in the folder named by env `FNG_SAMPLES`, `decode_file` succeeds with width and height above 1000.

## Task 3: Frame detection and perspective extraction

**Track:** engine
**Model:** opus-medium
**Depends on:** Task 1
**Files:**
- Modify: crates/fng-engine/src/frame.rs
- Modify: crates/fng-engine/src/warp.rs
- Test: crates/fng-engine/src/frame.rs
- Test: crates/fng-engine/src/warp.rs
**Interfaces:**
- Produces: `Detection`, `detect_frame`, `Interp`, `extract_frame`
- Consumes: `Image16`, `Geometry`, `FrameStatus`
**Test:** `cargo test -p fng-engine -- frame warp`

### `detect_frame`

The owner's scans come in two shapes, and both must work (the real scans are in `/Users/jonmoses/film-negative-guide/samples`, see Task 12):
- Medium format in a masking holder: a dark holder, then a thin bright strip of unexposed film base, then the picture, which is darker than the base. Bright pegs of the holder show at the scan's edge.
- 35mm strip in an open holder: a lighter holder, bare backlight (blown to white) above and below a tilted film strip, the strip's two rows of sprocket holes also blown to white, and the picture between the hole rows. The film base can be as dark as the picture.

In both, a side of the frame is where the brightest surface (film base or bare light) gives way to something darker; for 35mm a second pass then trims the sprocket rows. Edge printing on the film base, sprocket holes and picture areas as bright as the base produce false points, so each side is a robust line fit. Constants are `const` items at the top of `frame.rs` with these names and values:

`WORK_EDGE = 800`, `RING = 0.02`, `MIN_DARK_RING = 0.5`, `MIN_COMPONENT_AREA = 0.01`, `MIN_OPENING_AREA = 0.10`, `BASE_PERCENTILE = 0.99`, `BORDER_RATIO = 0.90`, `SCANLINES = 64`, `SPAN = 0.80`, `RUN = 4`, `MAX_DEPTH = 0.40`, `RANSAC_ITERS = 200`, `INLIER_PX = 2.0`, `MIN_INLIERS = 16`, `MIN_CONFIDENCE = 0.5`, `BARE_LIGHT = 0.95`, `HOLE_ROW_FRACTION = 0.03`, `HOLE_DEPTH = 0.30`, `HOLE_MARGIN = 0.005`.

1. Downscale to long edge `WORK_EDGE` (box average; skip when already smaller), keeping RGB. Luma `L = (R + G + B) / 3 / 65535`.
2. Otsu threshold `t` on a 256-bin histogram of `L`. Bright mask `M = L > t`.
3. Surround check: among pixels within `RING` times the long edge of the image border, the fraction with `M` false. Below `MIN_DARK_RING`, return the fallback.
4. Opening: the bounding box of the union of every 4-connected component of `M` whose pixel count is at least `MIN_COMPONENT_AREA` of the image (a 35mm strip splits the bare light into two components, and small pegs must not count). If there is no such component, or the box covers less than `MIN_OPENING_AREA` of the image, return the fallback.
5. Base level `b`: the `BASE_PERCENTILE` quantile of `L` over the pixels of `M` inside the opening box. A pixel is border-like when `L >= BORDER_RATIO * b`.
6. For each side (top, bottom, left, right): take `SCANLINES` evenly spaced lines perpendicular to that side, covering the middle `SPAN` of the opening box along the side. On each line, start at the box edge and walk inward, to at most `MAX_DEPTH` times the box extent in the walking direction. First skip pixels until the first border-like pixel; then the edge point is the first pixel of the first run of `RUN` consecutive pixels that are not border-like. If no border-like pixel is met within the depth limit, the edge point is the box edge itself (the film runs to the edge of the opening on that line). If a border-like pixel is met but no run follows within the limit, drop the line.
7. Fit a line to each side's points with RANSAC: `RANSAC_ITERS` iterations, pairs chosen by a small deterministic generator (xorshift64 seeded with 1, so results repeat), inliers within `INLIER_PX`; keep the pair with the most inliers and refit by least squares to its inliers. A side with fewer than `MIN_INLIERS` inliers uses the matching edge of the opening's bounding box as its line and forces status `NeedsReview`. Side confidence is inliers divided by `SCANLINES`.
8. Corners are the intersections of adjacent side lines, divided by the working width and height, clamped to 0..1, in order TL, TR, BR, BL.
9. Sprocket trim. A pixel is bare light when `min(R, G, B) / 65535 >= BARE_LIGHT`; film base never is, because its blue is far below its red. Sample the quadrilateral into a rectangle at working resolution (homography as in `extract_frame`, nearest pixel). For the top side, look at the first `HOLE_DEPTH` of the rows: if any row has a bare-light fraction of at least `HOLE_ROW_FRACTION`, move the top edge to just past the innermost such row plus `HOLE_MARGIN` of the height, by moving the two top corners along the left and right sides. Do the same for the bottom rows, the left columns and the right columns. A scan with no bare light inside the quadrilateral is left unchanged.
10. `confidence` is the smallest side confidence. Status is `Auto` when confidence is at least `MIN_CONFIDENCE`, no side was forced, the quadrilateral is convex and its area is at least `MIN_OPENING_AREA`; otherwise `NeedsReview`.

Fallback: corners `(0,0),(1,0),(1,1),(0,1)`, confidence 0.2, status `NeedsReview`.

### `extract_frame`

1. Corners to pixels: multiply by `(width - 1, height - 1)`.
2. Inset: with `c` the mean of the four corners, each corner becomes `p + 2 * inset * (c - p)`.
3. Output size before rotation: `W = round((|TR-TL| + |BR-BL|) / 2)`, `H = round((|BL-TL| + |BR-TR|) / 2)`, each at least 1. When `max_long_edge` is `Some(m)` and `max(W, H) > m`, scale both by `m / max(W, H)`.
4. Solve the homography that maps output corners `(0,0), (W-1,0), (W-1,H-1), (0,H-1)` to the four inset source corners (8 by 8 linear system, Gaussian elimination with partial pivoting, `f64`).
5. Sample every output pixel from the source: `Bilinear`, or `Bicubic` with the Catmull-Rom kernel, clamping coordinates at the image border and results to 0..65535. Use `rayon` over rows.
6. Apply `flip_h` (mirror left to right), then `rotation` clockwise in 90-degree steps.

Test cases (synthetic images built in the tests by a helper `synthetic_scan(width, height, quad, opts)`: holder value 0.05, opening rectangle at 12% margins filled with an orange film base (R 0.90, G 0.80, B 0.55), picture quadrilateral filled with a deterministic pseudo-random texture of luma between 0.15 and 0.60 in 8-pixel blocks; and by a helper `synthetic_strip(width, height, tilt_degrees)`: holder value 0.35, opening rectangle at 10% margins filled with white (1.0 in all channels), a film strip of value (0.30, 0.20, 0.12) across the full width of the opening covering the middle 60% of its height and rotated by `tilt_degrees` about the center, two rows of white 14 by 10 px holes every 30 px, each row centered 8% of the strip height in from a strip edge, and a textured picture of luma 0.12 to 0.28 between the hole rows):
- 1200 by 800, picture quad an axis-aligned rectangle inset 40 px inside the opening: status `Auto`, every corner within 0.006 of truth in both coordinates.
- Same with the picture quad rotated 1.5 degrees about its center: `Auto`, corners within 0.006.
- Same with 30% of the top picture edge replaced by the base color to a depth of 60 px (clear shadows): `Auto`, corners within 0.008, and the top edge is not moved by the sprocket trim.
- Same with twelve 10 by 6 px blocks of value 0.2 placed in the bottom film-base strip (edge printing): `Auto`, corners within 0.008.
- Same with four 30 by 20 px white pegs placed in the holder area along the bottom scan edge: corners within 0.006.
- `synthetic_strip(1200, 800, 0.0)`: the detected top and bottom edges lie between the two hole rows (no bare-light pixel inside the quadrilateral), each within 0.02 of the inner edge of its hole row, and the left and right edges are within 0.01 of the opening's sides.
- `synthetic_strip(1200, 800, 2.0)`: no bare-light pixel inside the quadrilateral, and the quadrilateral's top edge is tilted between 1.5 and 2.5 degrees.
- Picture fills the opening exactly (no film-base strip): corners within 0.006 of the opening corners.
- Uniform texture image with no holder: fallback values exactly.
- Calling `detect_frame` twice on the same image returns identical corners.
- `extract_frame` with `Geometry::full()` and inset 0 on a 40 by 30 gradient returns 40 by 30 with every value within 1 of the source, for both `Interp` values.
- With corners of the right half (`(0.5,0),(1,0),(1,1),(0.5,1)`), inset 0, on an image whose left half is 0 and right half is 65535: every output value is above 60000.
- Rotation 90 on a 40 by 30 input gives 30 by 40, and the source top-left pixel is at the output top-right; `flip_h` alone puts it at the top-right of a 40 by 30 output.
- `max_long_edge` `Some(20)` on a 40 by 30 full extraction gives 20 by 15.
- Inset 0.1 on a 100 by 100 full geometry gives 80 by 80.

## Task 4: Analysis and negative-to-positive conversion

**Track:** engine
**Model:** opus-medium
**Depends on:** Task 1
**Files:**
- Modify: crates/fng-engine/src/analyze.rs
- Modify: crates/fng-engine/src/convert.rs
- Test: crates/fng-engine/src/analyze.rs
- Test: crates/fng-engine/src/convert.rs
**Interfaces:**
- Produces: `Analysis`, `analyze`, `Analysis::quantile`, `Levels`, `levels`, `convert`
- Consumes: `Image16`, `Adjust`, `Tuning`, `ClipRule`
**Test:** `cargo test -p fng-engine -- analyze convert`

Everything here works on the inverted value `x = 1 - v / 65535` of each channel.

`analyze(frame, edge_percentile)`: per channel, a 1024-bin histogram of `x` (bin `min(1023, floor(x * 1024))`). `quantile(channel, q)` with `q` clamped to 0..1: walk the cumulative histogram to the first bin where the cumulative count reaches `q * total`, and return a value inside that bin by linear interpolation of the count across the bin's width; `quantile(c, 0.0)` is the lower bound of the first non-empty bin and `quantile(c, 1.0)` the upper bound of the last non-empty bin. With `e = edge_percentile / 100`: `lo[c] = quantile(c, e)`, `hi[c] = quantile(c, 1 - e)`.

`levels(analysis, adjust, tuning)`, with `v = adjust.vividness / 100`, `e = tuning.edge_percentile / 100`, and per channel `W = hi - lo`:

| Rule | white | black |
|---|---|---|
| `Offset` | `hi - v` | `lo + v` |
| `WidthFraction` | `hi - v * W` | `lo + v * W` |
| `PixelShare`, `v >= 0` | `quantile(c, 1 - e - v)` | `quantile(c, e + v)` |
| `PixelShare`, `v < 0` | `hi - v * W` | `lo + v * W` |

Then, per channel, if `white - black < 0.02`, set both around their midpoint `m`: `black = m - 0.01`, `white = m + 0.01`.

`convert(frame, analysis, adjust, tuning)`: with `T = adjust.temperature`, `N = adjust.tint`, `B = adjust.brightness`, gains `g_r = 2^(T/200)`, `g_g = 2^(-N/200)`, `g_b = 2^(-T/200)`, and exponent `k = 2^(-B/100)`:

```
y = clamp((x - black[c]) / (white[c] - black[c]) * g_c, 0, 1)
out = round(y^k * 65535)
```

Build one 65536-entry `u16` table per channel from the formula and apply it with `rayon` over pixel chunks. Positive temperature is warmer (more red, less blue); positive tint is more magenta (less green); positive brightness is brighter.

Test cases:
- A frame whose channel values are uniformly spread so that `x` spans 0.20 to 0.80 in red, 0.30 to 0.70 in green, 0.25 to 0.75 in blue, with `edge_percentile` 0.1: `lo` is within 0.003 of `[0.20, 0.30, 0.25]` and `hi` within 0.003 of `[0.80, 0.70, 0.75]`.
- `quantile(0, 0.5)` on that frame is within 0.003 of 0.50.
- `levels` with zero adjust and `Offset`: black equals `lo`, white equals `hi`.
- Vividness 3, `Offset`: red white is `hi[0] - 0.03`, green white is `hi[1] - 0.03`, red black is `lo[0] + 0.03`.
- Vividness -2, `Offset`: red white is `hi[0] + 0.02`.
- Vividness 10, `WidthFraction`: red white is within 0.004 of 0.74, green white within 0.004 of 0.66.
- Vividness 5, `PixelShare`: red white is within 0.004 of `quantile(0, 0.949)`; the share of red pixels with `x` above it is within 0.003 of 0.051.
- Vividness -2, `PixelShare` equals vividness -2, `WidthFraction`.
- Vividness 10 on a channel with `lo` 0.50 and `hi` 0.51, `Offset`: `white - black` is 0.02.
- `convert` with zero adjust: a pixel whose inverted red equals `hi[0]` comes out at 65535 (within 70), one at `lo[0]` comes out at 0 (within 70), one at the midpoint comes out within 200 of 32768.
- A source value of 65535 (so `x = 0`) converts to 0; a source value of 0 converts to 65535.
- Temperature 100 with zero otherwise: the midpoint red output is above the zero-adjust output and the midpoint blue output is below it; green is unchanged.
- Tint 100: midpoint green is lower; red and blue are unchanged.
- Brightness 100: the midpoint output is within 300 of `65535 * 0.5^0.5`; brightness -100: within 300 of `65535 * 0.25`.

## Task 5: Export encoding and the `fng` command-line tool

**Track:** engine
**Model:** opus-low
**Depends on:** Task 2, Task 3, Task 4
**Files:**
- Modify: crates/fng-engine/src/export.rs
- Modify: crates/fng-cli/Cargo.toml
- Modify: crates/fng-cli/src/main.rs
- Test: crates/fng-engine/src/export.rs
- Test: crates/fng-cli/tests/cli.rs
**Interfaces:**
- Produces: `resize_long_edge`, `to_jpeg_bytes`, `encode`, `fng detect`, `fng convert`, `fng batch`
- Consumes: `decode_file`, `make_proxy`, `detect_frame`, `extract_frame`, `Interp`, `analyze`, `convert`, `ExportPreset`, `ExportFormat`, `Geometry`, `Tuning`, `Adjust`
**Test:** `cargo test -p fng-engine export && cargo test -p fng-cli --test cli`

`resize_long_edge(img, long_edge)`: when the longer side is at most `long_edge`, return a clone (never enlarge); otherwise resize with `FilterType::Lanczos3`, keeping aspect ratio.

`to_jpeg_bytes(img, quality)`: convert to 8-bit with `(v + 128) / 257` and encode with `image::codecs::jpeg::JpegEncoder::new_with_quality`.

`encode(img, preset, path)`: apply `resize_long_edge` when `preset.long_edge` is `Some`. `Jpeg`: write `to_jpeg_bytes(img, preset.quality)`. `Tiff` with `bit_depth` 16: 16-bit RGB TIFF; with `bit_depth` 8: 8-bit RGB TIFF. Create parent folders. The caller chooses the file name; `encode` writes exactly `path`.

`fng` (clap derive), sharing one helper `process(input, vividness, rule) -> (Image16 scan_proxy, Detection, Image16 positive)` that does `decode_file`, `make_proxy(…, 1600)`, `detect_frame`, builds a `Geometry` from the detection with inset 0.01, `extract_frame(…, Bilinear, None)`, `analyze(…, 0.1)`, `convert`:
- `fng detect <input> <output.jpg>`: writes the scan proxy as JPEG quality 90 with the detected quadrilateral drawn as a 3-pixel line, green (0, 255, 0) for status `Auto` and red (255, 0, 0) for `NeedsReview`. Prints `<file name>: <auto|needs_review> confidence <0.00>`.
- `fng convert <input> <output.jpg> [--vividness <f32, default 0>] [--rule <offset|width_fraction|pixel_share, default offset>]`: writes the converted proxy frame as JPEG quality 90.
- `fng batch <input_dir> <output_dir> [--vividness] [--rule]`: for every supported file in `input_dir` (sorted by name, not recursive), writes `<stem>.detect.jpg` and `<stem>.jpg` as above, then `contact.jpg`, a contact sheet of the converted frames at 400 px long edge, 4 per row, on a (30, 30, 30) background with 10 px gaps. Prints one line per file as in `detect`, then `<n> files, <a> auto, <r> needs_review`. A file that fails to decode prints `<file name>: error <message>` and is skipped. Exit code 0 unless `input_dir` is unreadable.

Test cases:
- `resize_long_edge` of 4000 by 3000 to 2048 is 2048 by 1536; of 1000 by 500 to 2048 is unchanged.
- `to_jpeg_bytes` output starts with bytes `FF D8` and reloads with the same dimensions.
- `encode` with the built-in `Highest Quality` preset writes a TIFF that reloads as 16-bit with identical data.
- `encode` with `Social Media` on a 4000 by 3000 image writes a JPEG of 2048 by 1536.
- `encode` with a TIFF preset of `bit_depth` 8 reloads as 8-bit RGB.
- CLI (using `assert_cmd` 2 and `tempfile` 3, on a synthetic scan PNG that the test writes: 600 by 400, holder 0.05, opening with base 0.8, textured picture rectangle): `fng detect in.png out.jpg` exits 0, writes `out.jpg`, and stdout contains `in.png: auto`.
- `fng convert in.png out.jpg --vividness 3 --rule pixel_share` exits 0 and `out.jpg` is smaller than the 600 by 400 input in both dimensions.
- `fng batch` on a folder with two such PNGs and one `notes.txt` writes two `.detect.jpg`, two converted `.jpg` and `contact.jpg`, and stdout ends with `2 files, 2 auto, 0 needs_review`.

## Task 6: Library, settings and import

**Track:** library
**Model:** opus-medium
**Depends on:** Task 1
**Files:**
- Modify: crates/fng-library/Cargo.toml
- Modify: crates/fng-library/src/lib.rs
- Create: crates/fng-library/src/model.rs
- Create: crates/fng-library/src/settings.rs
- Create: crates/fng-library/src/store.rs
- Test: crates/fng-library/tests/library.rs
**Interfaces:**
- Produces: `RollKind`, `Frame`, `Roll`, `RollSummary`, `ImportTarget`, `ImportResult`, `Settings`, `LibraryError`, `Library`
- Consumes: `Geometry`, `Adjust`, `Tuning`, `ExportPreset`
**Test:** `cargo test -p fng-library`

Implement the "Library types and functions" block and the "Library on disk" layout exactly. `fng-library` must not call any `fng-engine` function; it uses engine types only. Because it cannot call `is_supported`, it carries its own `const SUPPORTED_EXTENSIONS` equal to the union of the two extension lists in Task 2.

`Settings`: `default_path()` is `dirs::config_dir()/com.filmnegativeguide.fng/config.json`; `default_library_root()` is `dirs::picture_dir()` (falling back to `dirs::home_dir()/Pictures`) joined with `Film Negative Guide`. `load_from` returns defaults (default root, `Tuning::default()`, no presets) when the file is missing or unreadable as JSON. `save_to` follows Constraint 8.

`Library::open(root)`: creates `root`, `Rolls`, `Frames`, `.cache` when missing.

Rolls: a roll's folder is `Rolls/<folder name>`, where the folder name is the roll name with each of `/ \ : * ? " < > |` and control characters replaced by `-`, trimmed, and `Untitled Roll` when empty. If the folder exists, append ` 2`, ` 3`, and so on. The roll's `name` field keeps what the user typed (or `Untitled Roll`). Roll ids are UUID v4 strings; `created_at` is `chrono::Utc::now().to_rfc3339()`. The loose collection has id `loose`, kind `Loose`, name `Loose Frames`, empty film stock, and lives in `Frames/`; `load_roll("loose")` returns it empty when `Frames/roll.json` does not exist.

`load_roll(id)` for a roll: scan `Rolls/*/roll.json` for the matching id; `NotFound(id)` when absent. `roll_dir` resolves the same way. `save_roll` writes `roll.json` with `"schema": 1` per Constraint 8. `rename_roll` changes `name` and `film_stock` in `roll.json` only; the folder keeps its name; on the loose collection it returns `Invalid("Loose Frames cannot be renamed")`.

`list_rolls`: the loose collection first, only when it has at least one frame; then rolls sorted by `created_at` descending. A `Rolls` subfolder without a readable `roll.json` is skipped.

`import(paths, target)`: for `ImportTarget::Roll` create a new roll each call; for `Loose` append to the loose collection. Each path that is a directory is expanded to the files directly inside it, sorted by name. For each file: when its extension (case-insensitive) is not supported or it is not a regular file, push its full path string to `skipped`; otherwise copy it into `Originals/` under its own file name, or `<stem>-2.<ext>`, `<stem>-3.<ext>` when that name exists there, and append a `Frame` with a new UUID v4 id, that `file_name`, `width` 0, `height` 0, `Geometry::full()` and default `Adjust`. Save the roll and return it with the ids of the new frames in order. When every file is skipped for a `Roll` target, create nothing and return `Invalid("No supported files to import")`.

`original_path` is `<roll dir>/Originals/<file_name>`. `proxy_path` is `<root>/.cache/<roll_id>/<frame_id>.tif`. `export_dir` is `<roll dir>/Exports/<preset name sanitized as roll names are>`; it does not create the folder.

Test cases (each in its own `tempfile::tempdir()`; source files are small text files with image extensions, since nothing here decodes):
- `open` creates the three folders; calling it twice succeeds.
- Importing `a.RAF` and `b.tif` as roll `Gold 200` creates `Rolls/Gold 200/Originals/a.RAF` and `b.tif`, a `roll.json` containing `"schema": 1`, returns 2 new ids, and the source files still exist with unchanged contents.
- A second import with the same roll name creates `Rolls/Gold 200 2/`; both appear in `list_rolls`, newest first.
- Roll name `Trip: July/Aug` is stored in folder `Trip- July-Aug` and `load_roll` returns name `Trip: July/Aug`.
- Importing a folder containing `1.jpg`, `2.png` and `notes.txt` yields 2 frames in name order and `skipped` holding the `notes.txt` path.
- Importing `x/a.jpg` and `y/a.jpg` as loose frames yields file names `a.jpg` and `a-2.jpg`, both present in `Frames/Originals/`.
- Importing only `notes.txt` as a roll returns `Invalid` and creates no folder under `Rolls`.
- `list_rolls` on a new library is empty; after a loose import its first entry has id `loose` and `frame_count` 1.
- `save_roll` after changing a frame's `adjust.vividness` to 3.0, then `load_roll`, returns 3.0; no `.tmp` file remains in the folder.
- `rename_roll` changes the name returned by `list_rolls` and leaves the folder name alone; on `loose` it returns `Invalid`.
- `load_roll("nope")` is `NotFound`.
- `Settings::load_from` on a missing path equals the defaults; a saved `Settings` with one user preset and `PixelShare` reloads equal.
- `proxy_path("r","f")` ends with `.cache/r/f.tif`.

## Task 7: App shell, Library screen and Import screen

**Track:** ui
**Model:** opus-low
**Depends on:** Task 1
**Files:**
- Modify: app/src/App.tsx
- Create: app/src/store.ts
- Create: app/src/app.css
- Create: app/src/components/Stepper.tsx
- Create: app/src/components/Filmstrip.tsx
- Create: app/src/components/Slider.tsx
- Create: app/src/components/BlobImage.tsx
- Create: app/src/screens/Library.tsx
- Create: app/src/screens/Import.tsx
- Test: app/src/screens/Library.test.tsx
- Test: app/src/screens/Import.test.tsx
**Interfaces:**
- Produces: `useStore`, `Stepper`, `Filmstrip`, `Slider`, `BlobImage`, `Library`, `Import`
- Consumes: `api`, `Api`, `mockApi`
**Test:** `pnpm -C app test src/screens/Library src/screens/Import`

Visual reference: option B of `.maktub/notes/app-mockups.html`: dark window (background `#1b1b1c`, panels `#222223`, text `#d8d8d6`, accent `#d9730d`), a top bar, a main view, a 240 px side panel on the right, a filmstrip along the bottom. Plain CSS in `app.css`; system font; 13 px base size.

`store.ts` (zustand): state `{ screen: "library" | "import" | "frame" | "color" | "export"; roll: Roll | null; selectedFrameId: Id | null; settings: Settings | null; clipboard: Adjust | null; tuningOpen: boolean }` and actions `goTo(screen)`, `openRoll(rollId)` (loads with `api.getRoll`, selects the first frame, goes to `color`; goes to `frame` when called with a second argument `"frame"`), `setRoll(roll)`, `selectFrame(id)`, `loadSettings()`, `setClipboard(adjust)`, `toggleTuning()`.

`App.tsx`: loads settings on mount and renders the screen named by `store.screen`. This task renders `Library` and `Import`; for `frame`, `color` and `export` it renders `<Stepper />` and a `<div data-testid="step-placeholder" />`, which Tasks 8 to 10 replace.

`Stepper`: three buttons labeled `1 Frame`, `2 Color`, `3 Export` that call `goTo("frame" | "color" | "export")`, the current one with `aria-current="step"`, plus a `Library` button on the left that calls `goTo("library")`, and the roll name as text.

`Filmstrip`: props `{ roll: Roll; selectedId: Id | null; onSelect(id): void; thumbFor(frame: Frame): Promise<Blob>; version: number; badgeFor?(frame: Frame): string | null }`. One button per frame, `aria-label` the frame's `file_name`, `aria-pressed` on the selected one, showing a `BlobImage` of `thumbFor(frame)`, reloaded when `version` changes, with the badge text when given.

`Slider`: props `{ label: string; value: number; min: number; max: number; step: number; onChange(v): void; onCommit(v): void; leftHint?: string; rightHint?: string }`. An `<input type="range">` with `aria-label` equal to `label`, the value shown to one decimal when `step < 1` and as an integer otherwise; `onChange` on input, `onCommit` on pointer up and on key up; double-click resets to 0 and calls both.

`BlobImage`: props `{ load: () => Promise<Blob>; deps: unknown[]; alt: string }`; creates an object URL, revokes the previous one, and ignores a load that resolves after a newer one started.

`Library` screen: heading `Film Negative Guide`; a primary button `Import`; the text `Library: <settings.library_root>` with a button `Change…`; a list from `api.listRolls()`, one row per entry showing name, film stock, `<n> frames` and the date part of `created_at`. Clicking a row calls `openRoll(id)`. When the list is empty: `No rolls yet. Import a roll of scans to begin.` `Change…` calls `api.pickFolder()`; when a folder is chosen it shows the confirmation text `New imports will go to <path>. Rolls already imported stay where they are and will not be listed.` with buttons `Use this folder` and `Keep current`; `Use this folder` calls `api.setLibraryRoot(path)`, stores the returned settings and reloads the list.

`Import` screen: two radio options, `Import as a roll` (default) and `Import as frames`. For a roll: text fields `Roll name` (required) and `Film stock` (optional, placeholder `Kodak Gold 200`). A button `Choose files…` calls `api.pickImportPaths()` and shows `<n> items selected`. Buttons `Cancel` (back to library) and `Import`, disabled until there is at least one path and, for a roll, a non-blank name. While importing: a progress bar and `Importing <done> of <total>: <file_name>`. On success: store the returned roll with `setRoll`, select the first of `new_frame_ids`, go to `frame`; when `skipped` is not empty, first show `Skipped <n> files that are not supported scans.` with a `Continue` button. On failure show the error message and stay.

Test cases (React Testing Library with `mockApi`, `resetMock()` before each):
- Library lists `Gold 200 Test`, `Kodak Gold 200` and `3 frames`.
- Clicking that row sets `store.screen` to `color` and `store.roll.id` to `roll-1`.
- Clicking `Import` sets `store.screen` to `import`.
- With `listRolls` mocked to return `[]`, the empty text is shown.
- `Change…` with `pickFolder` resolving `/tmp/lib` shows the confirmation text containing `/tmp/lib`; `Use this folder` calls `setLibraryRoot("/tmp/lib")`; `Keep current` does not.
- Import: the `Import` button is disabled initially; after choosing files (mock returns two paths) and typing a roll name it is enabled.
- Import as a roll named `Trip` calls `importFiles` with `{ kind: "roll", name: "Trip", film_stock: "" }`, then `store.screen` is `frame` and `store.roll.name` is `Trip`.
- Choosing `Import as frames` hides the `Roll name` field and imports with `{ kind: "loose" }`.
- With `importFiles` resolving `skipped: ["/x/notes.txt"]`, the text `Skipped 1 files that are not supported scans.` appears and `Continue` goes to `frame`.
- `Slider`: double-click calls `onChange(0)` and `onCommit(0)`.

## Task 8: Frame step

**Track:** ui
**Model:** opus-medium
**Depends on:** Task 7
**Files:**
- Modify: app/src/App.tsx
- Create: app/src/screens/FrameStep.tsx
- Create: app/src/components/CornerEditor.tsx
- Create: app/src/lib/geometry.ts
- Test: app/src/screens/FrameStep.test.tsx
- Test: app/src/lib/geometry.test.ts
**Interfaces:**
- Produces: `FrameStep`, `CornerEditor`, `moveCorner`, `isConvex`
- Consumes: `useStore`, `Stepper`, `Filmstrip`, `Slider`, `BlobImage`, `api`
**Test:** `pnpm -C app test src/screens/FrameStep src/lib/geometry`

`App.tsx` renders `FrameStep` for `screen === "frame"`.

`geometry.ts`: `moveCorner(corners, index, to: Point): [Point, Point, Point, Point]` returns corners with `corners[index]` replaced by `to` clamped to 0..1, or the original corners when the result is not convex; `isConvex(corners): boolean` (all four cross products of consecutive edges share a sign and are non-zero).

`CornerEditor`: props `{ scan: () => Promise<Blob>; scanKey: string; aspect: number; geometry: Geometry; onChange(g: Geometry): void; onCommit(g: Geometry): void }`. An `<svg viewBox="0 0 {aspect} 1" preserveAspectRatio="xMidYMid meet">` holding one `<g>` that applies the view rotation (`rotate(<geometry.rotation> <aspect/2> 0.5)`) and contains an `<image>` of the scan, a `<polygon>` through the four corners (stroke `#5ac8fa`, no fill, `vector-effect: non-scaling-stroke`), and four `<circle>` handles with `role="slider"` and `aria-label` `Top left corner`, `Top right corner`, `Bottom right corner`, `Bottom left corner`. Dragging a handle uses pointer capture; pointer positions are converted with `g.getScreenCTM().inverse()` so that rotation is accounted for, divided by `(aspect, 1)` to get normalized coordinates, passed through `moveCorner`, and reported by `onChange` on move and `onCommit` on release. With a handle focused, arrow keys move it by 0.002 (0.02 with Shift) and commit.

`FrameStep` layout: `Stepper`; main view with the `CornerEditor` for the selected frame (`scan` from `api.getScanPreview`, `aspect` from `frame.width / frame.height`, or 1.5 when width is 0); side panel; `Filmstrip` with `thumbFor` = `api.getScanPreview` and badges `Check` for status `needs_review` and nothing otherwise.

Side panel, top to bottom:
- Summary line: `Frame found on <a> of <n>` where `a` counts frames whose status is not `needs_review`.
- For a `needs_review` frame: `Could not find this frame reliably. Drag the corners to the edges of the picture.`
- Help text: `Drag a corner to correct it. Keystone and rotation are fixed from the four corners.`
- Buttons `Rotate left`, `Rotate right` (subtract or add 90 to `rotation`, modulo 360) and `Flip` (toggle `flip_h`).
- `Slider` `Inset`, 0 to 5 in steps of 0.1, shown as percent, bound to `inset * 100`; help text `Trims a sliver inside the edge so no border shows.`
- Button `Find frame again`: calls `api.redetectFrame` and replaces the geometry with the result.
- Button `Use these corners for all frames`: calls `api.applyGeometryToRoll(roll.id, frame.id)` and stores the returned roll.
- Primary button `Next: Color`: goes to `color`.

Every committed change (corner release, rotate, flip, inset commit) sets `status` to `confirmed`, updates the frame in the store's roll, and calls `api.setGeometry`.

Test cases:
- `isConvex` is true for the unit square and false for corners `[[0,0],[1,0],[0.2,0.2],[0,1]]`.
- `moveCorner(square, 0, [-0.5, 0.2])` gives corner 0 at `[0, 0.2]`; `moveCorner(square, 0, [0.9, 0.9])` returns the square unchanged.
- With the mock roll: the summary reads `Frame found on 2 of 3`; selecting `_DSF0003.RAF` in the filmstrip shows the `Could not find this frame reliably` text and its filmstrip button shows `Check`.
- `Rotate right` calls `setGeometry` with rotation 90 and status `confirmed`; twice more gives 270, a fourth time 0.
- `Flip` calls `setGeometry` with `flip_h` true.
- Focusing `Top left corner` and pressing ArrowRight calls `setGeometry` with corner 0 x increased by 0.002.
- `Find frame again` calls `redetectFrame("roll-1","f1")` and the store's geometry equals the returned value.
- `Use these corners for all frames` calls `applyGeometryToRoll("roll-1","f1")`.
- `Next: Color` sets `store.screen` to `color`.

## Task 9: Color step and tuning panel

**Track:** ui
**Model:** opus-medium
**Depends on:** Task 7
**Files:**
- Modify: app/src/App.tsx
- Create: app/src/screens/ColorStep.tsx
- Create: app/src/components/TuningPanel.tsx
- Create: app/src/components/Histogram.tsx
- Create: app/src/lib/latest.ts
- Test: app/src/screens/ColorStep.test.tsx
- Test: app/src/lib/latest.test.ts
**Interfaces:**
- Produces: `ColorStep`, `TuningPanel`, `Histogram`, `latestOnly`
- Consumes: `useStore`, `Stepper`, `Filmstrip`, `Slider`, `BlobImage`, `api`
**Test:** `pnpm -C app test src/screens/ColorStep src/lib/latest`

`App.tsx` renders `ColorStep` for `screen === "color"`.

`latest.ts`: `latestOnly<A extends unknown[], R>(fn: (...a: A) => Promise<R>, onResult: (r: R) => void): (...a: A) => void`. At most one call of `fn` runs at a time; while one runs, only the most recent pending arguments are kept and run next; `onResult` receives results in call order, so the last result delivered is always for the last arguments passed.

`ColorStep` layout: `Stepper`; main view with the converted preview of the selected frame; side panel; `Filmstrip` with `thumbFor` = `api.renderPreview(roll.id, frame.id, 160)` and a `version` that increments 300 ms after the last committed change.

The preview is rendered through `latestOnly(api.renderPreview)` with `maxEdge` 1600 and an `AdjustOverride` holding the values currently under the pointer, so it follows a slider while it is dragged. On commit the value is saved with `api.setRollAdjust` or `api.setFrameAdjust`, the store's roll is updated, and the filmstrip version is bumped.

Side panel for a roll (`kind === "roll"`):
- A two-button toggle `Whole roll` and `This frame`, starting on `Whole roll`.
- `Whole roll`: heading `Roll adjustments`, help text `These apply to every frame on the roll. Set them first.` Four sliders bound to `roll.adjust`: `Vividness` (-10 to 10, step 0.1, hints `Soft` and `Vivid`), `Brightness`, `Temperature` (hints `Cool` and `Warm`), `Tint` (hints `Green` and `Magenta`), the last three -100 to 100 in steps of 1. Button `Reset roll`.
- `This frame`: heading `Frame adjustments`, help text `Offsets for this frame, added to the roll's settings.` The same four sliders bound to `frame.adjust`. Buttons `Reset frame`, `Copy adjustments`, `Paste adjustments` (disabled while the clipboard is empty).

Side panel for the loose collection: no toggle; heading `Frame adjustments`; the four sliders bound to `frame.adjust`; `Reset frame`, `Copy adjustments`, `Paste adjustments`.

`Copy adjustments` puts the selected frame's `adjust` in `store.clipboard`; `Paste adjustments` sets the selected frame's `adjust` to the clipboard value and saves it. Keyboard: Cmd+Shift+C and Cmd+Shift+V do the same; Left and Right arrow keys select the previous and next frame when no input has focus.

Below the sliders: `Histogram` of the selected frame, then the primary button `Next: Export`.

`Histogram`: props `{ view: AnalysisView | null; showMarkers: boolean }`. An SVG, 256 wide by 80 high, with one filled path per channel (red `#e5484d`, green `#46a758`, blue `#3e63dd`, opacity 0.55) scaled to the largest bin over bins 2 to 253; when `showMarkers`, a vertical line per channel at `black` and at `white` in the channel's color, each with `data-testid` `marker-<r|g|b>-<black|white>`. Data comes from `api.getAnalysis` with the same override as the preview, through its own `latestOnly`.

`TuningPanel`, shown when `store.tuningOpen` (toggled by Cmd+Shift+T), a floating panel titled `Tuning`:
- Radio group `Clip rule` with `Same offset` (`offset`), `Same fraction of width` (`width_fraction`), `Same share of pixels` (`pixel_share`).
- Number field `Edge percentile`, 0.01 to 5, step 0.01.
- A table with rows Red, Green, Blue and columns `Low edge`, `High edge`, `Black`, `White`, values from `getAnalysis` as percentages with one decimal.
- Changing either control calls `api.setTuning`, stores the new settings, and re-renders preview, histogram and filmstrip. While the panel is open the `Histogram` shows markers.

Test cases:
- `latestOnly`: with `fn` resolving after manual triggers, calls with 1, 2, 3 in quick succession run `fn` for 1 and then 3 only, and `onResult` last receives the result for 3.
- Mock roll: the toggle starts on `Whole roll`; changing `Vividness` to 3 and committing calls `setRollAdjust("roll-1", { vividness: 3, brightness: 0, temperature: 0, tint: 0 })`.
- During a change before commit, `renderPreview` is called with override `{ roll_adjust: { vividness: 3, … } }` and `setRollAdjust` is not called.
- Switching to `This frame` and committing `Temperature` 10 calls `setFrameAdjust("roll-1","f1", …)` with temperature 10 and leaves `roll.adjust` unchanged in the store.
- `Reset roll` calls `setRollAdjust` with all zeros.
- `Copy adjustments` on `f1` then selecting `f2` and `Paste adjustments` calls `setFrameAdjust("roll-1","f2", <f1's adjust>)`; `Paste adjustments` is disabled before any copy.
- Opening the loose collection (after a mock loose import) shows no `Whole roll` toggle and shows `Frame adjustments`.
- Pressing ArrowRight selects `f2`.
- Cmd+Shift+T shows `Tuning`; choosing `Same share of pixels` calls `setTuning({ clip_rule: "pixel_share", edge_percentile: 0.1 })`; markers `marker-r-white` and `marker-b-black` are in the document.
- `Next: Export` sets `store.screen` to `export`.

## Task 10: Export step

**Track:** ui
**Model:** opus-low
**Depends on:** Task 7
**Files:**
- Modify: app/src/App.tsx
- Create: app/src/screens/ExportStep.tsx
- Test: app/src/screens/ExportStep.test.tsx
**Interfaces:**
- Produces: `ExportStep`
- Consumes: `useStore`, `Stepper`, `Filmstrip`, `api`
**Test:** `pnpm -C app test src/screens/ExportStep`

`App.tsx` renders `ExportStep` for `screen === "export"`.

Layout: `Stepper`; main view with a grid of converted thumbnails (`api.renderPreview(roll.id, frame.id, 320)`), each a checkbox labeled with the file name, all checked at first, with buttons `Select all` and `Select none`; side panel.

Side panel:
- Heading `Preset` and a radio list of `settings.export_presets`, the first selected. Under each built-in a one-line description: `Highest Quality`: `16-bit TIFF at full size, for further editing.`; `Social Media`: `JPEG, 2048 px on the long edge.`; `Full-Size JPEG`: `JPEG at full size, quality 95.` User presets show `Delete` beside them, which calls `api.deleteExportPreset(name)`.
- A disclosure button `Customize`. Open, it shows fields initialized from the selected preset: `Format` (select: `JPEG`, `TIFF`); `Quality` (number 1 to 100, shown for JPEG only); `Bit depth` (select: `8`, `16`, shown for TIFF only); `Resize` (select: `Full size`, `Long edge`) with a number field `Pixels` (100 to 20000) when `Long edge`; and `Save as preset…`, which asks for a name in a text field labeled `Preset name` and calls `api.saveExportPreset` with `builtin: false`, showing the rejection message if any. Once any field differs from the selected preset, the export uses a preset object with those field values, `builtin: false`, and name `Custom`.
- `Destination`: text `Roll's Exports folder` by default with a button `Choose folder…` (`api.pickFolder()`), and `Use default` to return to null.
- Primary button `Export <n> frames` (`Export 1 frame` for one), disabled when none are selected.
- While exporting: a progress bar and `Exporting <done> of <total>: <file_name>`.
- When done: `Exported <n> files to <dest_dir>` and a button `Show in Finder` calling `api.revealPath(dest_dir)`. On failure the error message.

Test cases:
- The three built-in presets are listed with `Highest Quality` selected; the button reads `Export 3 frames`.
- `Select none` disables the export button; checking one frame makes it read `Export 1 frame`.
- Exporting with defaults calls `exportFrames("roll-1", ["f1","f2","f3"], <Highest Quality preset>, null, <function>)` and then shows `Exported 3 files to`.
- Selecting `Social Media`, opening `Customize` and setting `Quality` to 70 exports with `{ name: "Custom", builtin: false, format: "jpeg", bit_depth: 8, quality: 70, long_edge: 2048 }`.
- In `Customize`, choosing `TIFF` hides `Quality` and shows `Bit depth`; choosing `Full size` hides `Pixels`.
- `Save as preset…` with name `Web small` calls `saveExportPreset` with that name and `builtin: false`, and `Web small` appears in the list with a `Delete` button; with name `Social Media` the text `A built-in preset has that name` is shown.
- `Choose folder…` with `pickFolder` resolving `/tmp/out` exports with `destDir` `/tmp/out`.
- `Show in Finder` calls `revealPath` with the returned `dest_dir`.

## Task 11: Tauri commands, caches, import and export pipelines

**Track:** integration
**Model:** opus-medium
**Depends on:** Task 5, Task 6, Task 10
**Files:**
- Modify: app/src-tauri/Cargo.toml
- Modify: app/src-tauri/src/lib.rs
- Create: app/src-tauri/src/state.rs
- Create: app/src-tauri/src/pipeline.rs
- Create: app/src-tauri/src/commands.rs
- Test: app/src-tauri/tests/pipeline.rs
**Interfaces:**
- Produces: `AppState`, `import_pipeline`, `render_frame`, `analysis_view`, `export_pipeline`, the eighteen commands listed under "Tauri commands"
- Consumes: `Library`, `Settings`, `ImportTarget`, `ImportResult`, `Roll`, `Frame`, `decode_file`, `make_proxy`, `save_tiff16`, `load_tiff16`, `detect_frame`, `extract_frame`, `Interp`, `analyze`, `levels`, `convert`, `resize_long_edge`, `to_jpeg_bytes`, `encode`, `builtin_presets`, `tauriApi`
**Test:** `cargo test -p fng-app --test pipeline`

All logic lives in `state.rs` and `pipeline.rs` as plain functions that take `&AppState`, so it is tested without a window; `commands.rs` holds thin `#[tauri::command]` wrappers that map errors with `to_string()`, run blocking work through `tauri::async_runtime::spawn_blocking`, and emit progress events; `lib.rs` registers them with `generate_handler!`, registers the dialog and opener plugins, and manages one `AppState`.

`AppState { settings_path: PathBuf, settings: Mutex<Settings>, library: Mutex<Library>, frames: Mutex<HashMap<String, CachedFrame>> }` with `AppState::new(settings_path)` (loads settings, opens the library at `settings.library_root`). `CachedFrame { geometry: Geometry, edge_percentile: f32, frame: Arc<Image16>, analysis: Arc<Analysis> }`, keyed by frame id: the proxy frame extracted with the current geometry (`extract_frame(proxy, geometry, Bilinear, None)`) and its `analyze` result. An entry is reused only when its `geometry` and `edge_percentile` equal the current ones; otherwise it is rebuilt from the proxy file. When the map exceeds 64 entries, clear it before inserting.

`import_pipeline(state, paths, target, on_progress: impl Fn(Progress) + Sync) -> Result<ImportResult, String>`: call `Library::import`; then for the new frames, on a `rayon` pool of 4 threads: `decode_file(original)`, record `width` and `height`, `make_proxy(…, 1600)`, `save_tiff16` to `proxy_path`, `detect_frame(proxy)`, and set the frame's geometry to the detection's corners, confidence and status with inset 0.01, rotation 0, `flip_h` false. A frame whose original fails to decode keeps `Geometry::full()`, width 0 and height 0, and its original path string is added to `skipped`; it stays in the roll. Call `on_progress` after each frame with a running `done`. Save the roll once at the end and return the result with the updated roll.

Missing proxy: any function that needs a frame's proxy and finds no file at `proxy_path` rebuilds it from the original (`decode_file`, `make_proxy`, `save_tiff16`) first.

`render_frame(state, roll_id, frame_id, max_edge, override) -> Result<Vec<u8>, String>`: effective adjust is `roll_adjust.combined(&frame_adjust)`, where each side comes from `override` when present and from the saved roll otherwise; take the cached frame and analysis; `convert`; `resize_long_edge(…, max_edge)`; `to_jpeg_bytes(…, 85)`.

`scan_preview(state, roll_id, frame_id) -> Result<Vec<u8>, String>`: the proxy itself, not inverted, as JPEG quality 85.

`analysis_view(state, roll_id, frame_id, override) -> Result<AnalysisView, String>`: the cached analysis with `hist` reduced from 1024 to 256 bins by summing groups of four, `lo`, `hi`, and `black`/`white` from `levels` with the effective adjust and current tuning.

Setters: `set_geometry`, `set_roll_adjust`, `set_frame_adjust` load the roll, change the one value, `save_roll`. `apply_geometry_to_roll` copies `corners`, `inset`, `rotation` and `flip_h` from the source frame to every other frame and sets their status to `confirmed`. `redetect_frame` runs `detect_frame` on the proxy, keeps the frame's `inset`, `rotation` and `flip_h`, saves, and returns the new geometry. `set_tuning`, `save_export_preset`, `delete_export_preset` and `set_library_root` update `Settings` and save it to `settings_path`; `set_library_root` also reopens the library at the new root and clears the frame cache; `save_export_preset` returns the error `A built-in preset has that name` for a built-in name and replaces a user preset with the same name. `get_settings` returns the settings with `export_presets` being `builtin_presets()` followed by the user presets.

`export_pipeline(state, roll_id, frame_ids, preset, dest_dir, on_progress) -> Result<ExportOutcome, String>`: destination is `dest_dir` or `Library::export_dir(roll_id, &preset.name)`; create it. For each frame, on a `rayon` pool of 2 threads: `decode_file(original)`, `extract_frame(full, geometry, Bicubic, None)`, `convert` with the cached proxy analysis (Constraint 6) and the effective adjust, then `encode` to `<stem>.jpg` or `<stem>.tif` in the destination with the suffix rule of Constraint 7. Report progress after each. Return the destination and the written file names in frame order. Any frame failing makes the whole call return an error naming the file, after the other frames finish.

Test cases (`tests/pipeline.rs`, each with a temporary settings path and library root, and synthetic scan PNGs like those of Task 5 as sources):
- `import_pipeline` of two PNGs as roll `T`: both frames have non-zero width, status `auto`, a proxy file at `proxy_path`, and the progress callback ran twice with final `done` 2.
- Importing one valid PNG and one text file named `bad.jpg`: the roll has 2 frames, `skipped` has 1 entry, and the bad frame has width 0.
- `render_frame` at `max_edge` 400 returns JPEG bytes whose long edge is at most 400.
- `render_frame` with override `roll_adjust` brightness 100 returns a brighter image (higher mean) than without, and the saved roll's adjust is still zero afterwards.
- After `set_geometry` with rotation 90, `render_frame` returns an image whose width and height are swapped relative to before.
- After `set_roll_adjust` vividness 2 and `set_frame_adjust` vividness 1, `analysis_view` reports `white[0]` equal to `hi[0] - 0.03` within 0.001 under the `offset` rule.
- `set_tuning` to `pixel_share` changes `analysis_view().white` for a vividness of 5, and the settings file on disk contains `pixel_share`.
- `apply_geometry_to_roll` gives every frame the source corners and status `confirmed`.
- Deleting a proxy file and calling `render_frame` succeeds and the proxy file exists again.
- `export_pipeline` with `Social Media` writes one `.jpg` per frame under `Rolls/T/Exports/Social Media/`; running it again writes `-2` files and leaves the first set untouched.
- `export_pipeline` with `Highest Quality` writes 16-bit TIFFs whose dimensions equal the full-resolution extracted frame, and whose pixels, reduced to 8 bits and resized to the preview size, differ from `render_frame`'s by a mean absolute difference under 6 levels.
- `save_export_preset` with name `Full-Size JPEG` returns the built-in name error; with `Web small` it appears after the three built-ins in `get_settings`.
- The original source files and the copies in `Originals/` have unchanged bytes after all of the above.

## Task 12: Real-sample run and app build

**Track:** integration
**Model:** opus-medium
**Depends on:** Task 11
**Files:**
- Create: crates/fng-cli/tests/samples.rs
- Modify: crates/fng-engine/src/frame.rs
- Create: README.md
- Test: crates/fng-cli/tests/samples.rs
**Interfaces:**
- Produces: `samples_detect_and_convert`
- Consumes: `fng batch`, `detect_frame`
**Test:** `FNG_SAMPLES="/Users/jonmoses/film-negative-guide/samples" cargo test -p fng-cli --test samples -- --ignored --nocapture`

The owner's real negatives are in `/Users/jonmoses/film-negative-guide/samples` (outside this worktree and outside git; read only, never write there): 36 Fujifilm RAF scans, the roll named in each file name. `lomography92` (11 files) and `kodakGold200` (11 files) are medium-format frames in a masking holder; `lomography92` is the best-exposed roll. `MegaExpiredFilm` (14 files) is a badly fogged 35mm strip with bare backlight and sprocket holes in view, which the owner labeled hard.

`samples.rs`: one `#[ignore]` test `samples_detect_and_convert` that reads the folder from env `FNG_SAMPLES` (the test fails with the message `set FNG_SAMPLES` when unset), runs `fng batch <FNG_SAMPLES> target/fng-samples` and asserts: exit code 0; no line contains `error`; a converted `.jpg` and a `.detect.jpg` exist for every `.RAF`; `contact.jpg` exists. For the files whose names contain `lomography92` or `kodakGold200`: at least 80% report `auto`, and for every `auto` one the detected quadrilateral covers between 30% and 95% of the scan area (computed by calling `detect_frame` on the decoded proxy in the test). For the `MegaExpiredFilm` files: no bare-light pixel (as defined in Task 3) lies inside the detected quadrilateral for at least 80% of them; their status is not asserted. The test prints the `auto` count for each of the three rolls.

Look at every overlay in `target/fng-samples/*.detect.jpg` and at `contact.jpg`. On the medium-format rolls the quadrilateral must sit on the edge of the picture, inside the bright film-base strip; on the 35mm roll it must sit between the two sprocket rows. If an assertion fails or the overlays are off, change `frame.rs` until they are right: first the named constants, then the details of steps 4 to 9 if constants are not enough. Keep every Task 3 test passing (change a Task 3 test only when the step it checks was changed, and say so), and record what changed and why in `README.md`. In the converted frames, check that no white or black border remains at the edges at the default inset; report in `README.md`, per roll, how many frames look right.

Then confirm the whole product builds and its tests pass: `cargo test --workspace`, `pnpm -C app test`, and `pnpm -C app tauri build --debug --bundles app` (the app bundle only; disk-image packaging is out of scope and its Finder scripting does not run unattended).

`README.md`: what FNG is in two sentences; prerequisites (`brew install libraw`, Rust, Node, pnpm); how to run (`pnpm -C app tauri dev`), test (the Suite line) and run the sample check (this task's Test line); the library layout from Interfaces; the tuning panel shortcut (Cmd+Shift+T) and the three clip rules in one line each; any constants changed in this task.

Test cases:
- `samples_detect_and_convert` passes with `FNG_SAMPLES` set to `/Users/jonmoses/film-negative-guide/samples`.
- `cargo test --workspace` and `pnpm -C app test` pass.
- `pnpm -C app tauri build --debug --bundles app` exits 0.
