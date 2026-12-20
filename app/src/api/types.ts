export type Id = string;
export type Point = [number, number];
export type Triple = [number, number, number];
export type FrameStatus = "auto" | "needs_review" | "confirmed";
/** Who set the rotation: nobody yet (older rolls), the detector, nobody because the detector was unsure ("Check rotation"), or the photographer. */
export type Orientation = "unset" | "auto" | "unsure" | "manual";
export interface Geometry { corners: [Point, Point, Point, Point]; inset: number; rotation: 0 | 90 | 180 | 270; flip_h: boolean; status: FrameStatus; confidence: number; straighten: number; flip_v: boolean; orientation: Orientation }
export interface Adjust { vividness: number; exposure: number; brightness: number; temperature: number; tint: number; black_trim: Triple; white_trim: Triple }
export interface ScanMeta { camera: string; lens: string; iso: number | null; shutter_s: number | null; aperture: number | null; focal_mm: number | null; taken_at: string | null; file_bytes: number }
export interface Frame { id: Id; file_name: string; width: number; height: number; geometry: Geometry; adjust: Adjust; meta: ScanMeta | null; exported_at: string | null }
export interface Roll { id: Id; kind: "roll" | "loose"; name: string; film_stock: string; iso: number | null; shot_on: string | null; dev_notes: string; created_at: string; adjust: Adjust; frames: Frame[] }
export interface RollSummary { id: Id; kind: "roll" | "loose"; name: string; film_stock: string; frame_count: number; created_at: string; needs_review: number; pending: number; adjusted: number; exported: number; disk_bytes: number; cover_frame_ids: Id[]; scanned_at: string;
  iso: number | null; shot_on: string | null; dev_notes: string }
/** A roll's labels, as the Roll details dialog edits them. shot_on is YYYY-MM-DD. */
export interface RollInfo { name: string; film_stock: string; iso: number | null; shot_on: string | null; dev_notes: string }
export type ImportTarget =
  | { kind: "roll"; name: string; film_stock: string; iso: number | null; shot_on: string | null; dev_notes: string }
  | { kind: "loose" };
export interface ImportOutcome { roll: Roll; new_frame_ids: Id[]; skipped: string[]; canceled: boolean }
export type ClipRule = "offset" | "width_fraction" | "pixel_share";
export interface Tuning { clip_rule: ClipRule; edge_percentile: number }
export interface ExportPreset { name: string; builtin: boolean; format: "jpeg" | "tiff"; bit_depth: 8 | 16; quality: number; long_edge: number | null; naming: string }
export interface Settings { library_root: string; tuning: Tuning; export_presets: ExportPreset[] } // built-in presets first, then user presets
export interface AnalysisView { hist: [number[], number[], number[]]; lo: number[]; hi: number[]; black: number[]; white: number[]; auto_black: number[]; auto_white: number[]; clip_low: number[]; clip_high: number[] } // hist: 256 bins each
export type Stage = "copying" | "reading" | "edges" | "color" | "writing" | "done" | "failed";
export interface Progress { job: "import" | "export"; roll_id: Id; frame_id: Id | null; file_name: string; stage: Stage; status: FrameStatus | null;
  done: number; total: number; fraction: number; elapsed_ms: number; eta_ms: number | null; frame_ms: number | null }
export interface ExportOutcome { dest_dir: string; files: string[]; canceled: boolean }
export interface AdjustOverride { roll_adjust?: Adjust; frame_adjust?: Adjust }
export interface ViewRequest { source: "proxy" | "full"; rect: [number, number, number, number]; out_width: number; out_height: number; mode: "positive" | "negative"; clipping: boolean }
/** x, y: pixels of the full-resolution frame; negative 0..1; positive 0..255. */
export interface Probe { x: number; y: number; negative: Triple; positive: Triple }
/** Where Import takes scans from: the system file dialog on macOS and Windows, Files or Photos on iPad. */
export type ImportSource = "files" | "photos" | "computer";
/** The full-size export purchase: `price` is the store's display price, null when the product cannot be loaded. */
export interface UnlockState { unlocked: boolean; price: string | null }
export interface ExportEstimate { files: number; bytes: number; free_bytes: number | null; frames: { frame_id: Id; width: number; height: number; bytes: number }[] }

export interface Api {
  listRolls(): Promise<RollSummary[]>;
  getRoll(rollId: Id): Promise<Roll>;
  setRollInfo(rollId: Id, info: RollInfo): Promise<Roll>;
  /** ["computer"] on macOS and Windows, ["files", "photos"] on iPad. */
  importSources(): ImportSource[];
  /** "computer" is the system file dialog; "files" and "photos" copy picks into the library's staging folder. */
  pickImportPaths(source: ImportSource): Promise<string[]>;
  /** iPad only: adds each file to Photos and returns how many were saved. */
  saveToPhotos(paths: string[]): Promise<number>;
  pickFolder(): Promise<string | null>;
  revealPath(path: string): Promise<void>;
  importFiles(paths: string[], target: ImportTarget, onProgress: (p: Progress) => void): Promise<ImportOutcome>;
  getScanPreview(rollId: Id, frameId: Id): Promise<Blob>;
  setGeometry(rollId: Id, frameId: Id, geometry: Geometry): Promise<void>;
  applyGeometryToRoll(rollId: Id, fromFrameId: Id): Promise<Roll>;
  redetectFrame(rollId: Id, frameId: Id): Promise<Geometry>;
  /** Judges again which way up every processed frame is, except frames turned by hand ("manual"). Refused while an import or export runs. */
  autoRotateRoll(rollId: Id): Promise<Roll>;
  setRollAdjust(rollId: Id, adjust: Adjust): Promise<void>;
  setFrameAdjust(rollId: Id, frameId: Id, adjust: Adjust): Promise<void>;
  renderPreview(rollId: Id, frameId: Id, maxEdge: number, override?: AdjustOverride): Promise<Blob>;
  getAnalysis(rollId: Id, frameId: Id, override?: AdjustOverride): Promise<AnalysisView>;
  getSettings(): Promise<Settings>;
  /** "Library folder <path> is not available" when the saved library folder could not be opened, else null. */
  getLibraryProblem(): Promise<string | null>;
  setTuning(tuning: Tuning): Promise<void>;
  setLibraryRoot(path: string): Promise<Settings>;
  saveExportPreset(preset: ExportPreset): Promise<Settings>;
  deleteExportPreset(name: string): Promise<Settings>;
  exportFrames(rollId: Id, frameIds: Id[], preset: ExportPreset, destDir: string | null, rollFolder: boolean, onProgress: (p: Progress) => void): Promise<ExportOutcome>;
  renderView(rollId: Id, frameId: Id, view: ViewRequest, override?: AdjustOverride): Promise<Blob>;
  /** x, y normalized 0..1 in the oriented frame. */
  probePixel(rollId: Id, frameId: Id, x: number, y: number, override?: AdjustOverride): Promise<Probe>;
  getThumbnail(rollId: Id, frameId: Id, kind: "positive" | "scan"): Promise<Blob>;
  getFrameSize(rollId: Id, frameId: Id, geometry: Geometry): Promise<[number, number]>;
  processPending(rollId: Id, onProgress: (p: Progress) => void): Promise<ImportOutcome>;
  cancelJob(job: "import" | "export"): Promise<void>;
  estimateExport(rollId: Id, frameIds: Id[], preset: ExportPreset): Promise<ExportEstimate>;
  getUnlock(): Promise<UnlockState>;
  /** A cancel returns the current state, not an error. */
  purchaseUnlock(): Promise<UnlockState>;
  restorePurchases(): Promise<UnlockState>;
}
