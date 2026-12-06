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
  /** "Library folder <path> is not available" when the saved library folder could not be opened, else null. */
  getLibraryProblem(): Promise<string | null>;
  setTuning(tuning: Tuning): Promise<void>;
  setLibraryRoot(path: string): Promise<Settings>;
  saveExportPreset(preset: ExportPreset): Promise<Settings>;
  deleteExportPreset(name: string): Promise<Settings>;
  exportFrames(rollId: Id, frameIds: Id[], preset: ExportPreset, destDir: string | null, onProgress: (p: Progress) => void): Promise<ExportOutcome>;
}
