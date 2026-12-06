import type {
  Adjust, AnalysisView, Api, ExportPreset, Frame, Geometry, Id, ImportTarget, Roll, RollSummary, Settings, Tuning,
} from "./types";

const LIBRARY_ROOT = "/Users/test/Pictures/Film Negative Guide";

const BUILTIN_PRESETS: ExportPreset[] = [
  { name: "Highest Quality", builtin: true, format: "tiff", bit_depth: 16, quality: 100, long_edge: null },
  { name: "Social Media", builtin: true, format: "jpeg", bit_depth: 8, quality: 85, long_edge: 2048 },
  { name: "Full-Size JPEG", builtin: true, format: "jpeg", bit_depth: 8, quality: 95, long_edge: null },
];

// A valid 1x1 JPEG.
const ONE_PIXEL_JPEG = Uint8Array.from(
  atob(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  ),
  (c) => c.charCodeAt(0),
);

const zeroAdjust = (): Adjust => ({ vividness: 0, brightness: 0, temperature: 0, tint: 0 });

const defaultGeometry = (): Geometry => ({
  corners: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]],
  inset: 0.01,
  rotation: 0,
  flip_h: false,
  status: "auto",
  confidence: 0.9,
});

const makeFrame = (id: Id, file_name: string): Frame => ({
  id, file_name, width: 3000, height: 2000, geometry: defaultGeometry(), adjust: zeroAdjust(),
});

interface MockState {
  rolls: Roll[];
  tuning: Tuning;
  libraryRoot: string;
  userPresets: ExportPreset[];
  nextRoll: number;
  nextFrame: number;
}

let state: MockState;

export function resetMock(): void {
  const created = "2026-12-05T12:00:00Z";
  const frames = [1, 2, 3].map((n) => makeFrame(`f${n}`, `_DSF000${n}.RAF`));
  frames[2].geometry.status = "needs_review";
  state = {
    rolls: [
      { id: "roll-1", kind: "roll", name: "Gold 200 Test", film_stock: "Kodak Gold 200", created_at: created, adjust: zeroAdjust(), frames },
      { id: "loose", kind: "loose", name: "Loose Frames", film_stock: "", created_at: created, adjust: zeroAdjust(), frames: [] },
    ],
    tuning: { clip_rule: "offset", edge_percentile: 0.1 },
    libraryRoot: LIBRARY_ROOT,
    userPresets: [],
    nextRoll: 2,
    nextFrame: 4,
  };
}
resetMock();

const clone = <T>(v: T): T => structuredClone(v);

function findRoll(rollId: Id): Roll {
  const roll = state.rolls.find((r) => r.id === rollId);
  if (!roll) throw new Error(`Roll not found: ${rollId}`);
  return roll;
}

function findFrame(rollId: Id, frameId: Id): Frame {
  const frame = findRoll(rollId).frames.find((f) => f.id === frameId);
  if (!frame) throw new Error(`Frame not found: ${frameId}`);
  return frame;
}

const summary = (r: Roll): RollSummary => ({
  id: r.id, kind: r.kind, name: r.name, film_stock: r.film_stock, frame_count: r.frames.length, created_at: r.created_at,
});

const settings = (): Settings => ({
  library_root: state.libraryRoot,
  tuning: clone(state.tuning),
  export_presets: [...clone(BUILTIN_PRESETS), ...clone(state.userPresets)],
});

const jpeg = () => new Blob([ONE_PIXEL_JPEG], { type: "image/jpeg" });
const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const stem = (name: string) => name.replace(/\.[^.]*$/, "");

export const mockApi: Api = {
  async listRolls() {
    const loose = state.rolls.filter((r) => r.kind === "loose" && r.frames.length > 0);
    const rolls = state.rolls.filter((r) => r.kind === "roll").reverse();
    return [...loose, ...rolls].map(summary);
  },
  async getRoll(rollId) {
    return clone(findRoll(rollId));
  },
  async renameRoll(rollId, name, filmStock) {
    const roll = findRoll(rollId);
    roll.name = name;
    roll.film_stock = filmStock;
    return clone(roll);
  },
  async pickImportPaths() {
    return [];
  },
  async pickFolder() {
    return null;
  },
  async revealPath() {},
  async importFiles(paths, target: ImportTarget, onProgress) {
    let roll: Roll;
    if (target.kind === "loose") {
      roll = findRoll("loose");
    } else {
      roll = {
        id: `roll-${state.nextRoll++}`, kind: "roll", name: target.name, film_stock: target.film_stock,
        created_at: new Date().toISOString(), adjust: zeroAdjust(), frames: [],
      };
      state.rolls.push(roll);
    }
    const newIds: Id[] = [];
    paths.forEach((p, i) => {
      const frame = makeFrame(`f${state.nextFrame++}`, baseName(p));
      roll.frames.push(frame);
      newIds.push(frame.id);
      onProgress({ done: i + 1, total: paths.length, file_name: frame.file_name });
    });
    return { roll: clone(roll), new_frame_ids: newIds, skipped: [] };
  },
  async getScanPreview(rollId, frameId) {
    findFrame(rollId, frameId);
    return jpeg();
  },
  async setGeometry(rollId, frameId, geometry) {
    findFrame(rollId, frameId).geometry = clone(geometry);
  },
  async applyGeometryToRoll(rollId, fromFrameId) {
    const roll = findRoll(rollId);
    const source = findFrame(rollId, fromFrameId).geometry;
    for (const f of roll.frames) if (f.id !== fromFrameId) f.geometry = clone(source);
    return clone(roll);
  },
  async redetectFrame(rollId, frameId) {
    const frame = findFrame(rollId, frameId);
    frame.geometry = defaultGeometry();
    return clone(frame.geometry);
  },
  async setRollAdjust(rollId, adjust) {
    findRoll(rollId).adjust = clone(adjust);
  },
  async setFrameAdjust(rollId, frameId, adjust) {
    findFrame(rollId, frameId).adjust = clone(adjust);
  },
  async renderPreview(rollId, frameId) {
    findFrame(rollId, frameId);
    return jpeg();
  },
  async getAnalysis(rollId, frameId): Promise<AnalysisView> {
    findFrame(rollId, frameId);
    const bins = () => new Array<number>(256).fill(1);
    const lo = [0.2, 0.25, 0.3];
    const hi = [0.9, 0.75, 0.7];
    return { hist: [bins(), bins(), bins()], lo, hi, black: [...lo], white: [...hi] };
  },
  async getSettings() {
    return settings();
  },
  async getLibraryProblem() {
    return null;
  },
  async setTuning(tuning) {
    state.tuning = clone(tuning);
  },
  async setLibraryRoot(path) {
    state.libraryRoot = path;
    return settings();
  },
  async saveExportPreset(preset) {
    if (BUILTIN_PRESETS.some((p) => p.name === preset.name)) throw new Error("A built-in preset has that name");
    const saved = { ...clone(preset), builtin: false };
    const i = state.userPresets.findIndex((p) => p.name === preset.name);
    if (i >= 0) state.userPresets[i] = saved;
    else state.userPresets.push(saved);
    return settings();
  },
  async deleteExportPreset(name) {
    state.userPresets = state.userPresets.filter((p) => p.name !== name);
    return settings();
  },
  async exportFrames(rollId, frameIds, preset, destDir, onProgress) {
    const roll = findRoll(rollId);
    const ext = preset.format === "tiff" ? "tif" : "jpg";
    const files: string[] = [];
    frameIds.forEach((id, i) => {
      const frame = findFrame(rollId, id);
      const name = `${stem(frame.file_name)}.${ext}`;
      files.push(name);
      onProgress({ done: i + 1, total: frameIds.length, file_name: name });
    });
    const dest_dir = destDir ?? `${LIBRARY_ROOT}/Rolls/${roll.name}/Exports/${preset.name}`;
    return { dest_dir, files };
  },
};
