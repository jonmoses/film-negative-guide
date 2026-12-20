import { isIPad } from "../lib/platform";
import { rollFolderName } from "../lib/rollFolder";
import type {
  Adjust, AnalysisView, Api, ExportPreset, Frame, Geometry, Id, ImportOutcome, ImportTarget, Progress, Roll, RollInfo, RollSummary,
  ScanMeta, Settings, Stage, Tuning, UnlockState,
} from "./types";

const LIBRARY_ROOT = "/Users/test/Pictures/Invertr";
const TICK_MS = 20;

const BUILTIN_PRESETS: ExportPreset[] = [
  { name: "Highest Quality", builtin: true, format: "tiff", bit_depth: 16, quality: 100, long_edge: null, naming: "{name}" },
  { name: "Social Media", builtin: true, format: "jpeg", bit_depth: 8, quality: 85, long_edge: 2048, naming: "{name}" },
  { name: "Full-Size JPEG", builtin: true, format: "jpeg", bit_depth: 8, quality: 95, long_edge: null, naming: "{name}" },
];

// A valid 1x1 JPEG.
const ONE_PIXEL_JPEG = Uint8Array.from(
  atob(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  ),
  (c) => c.charCodeAt(0),
);

// Fujifilm X-T5 scans: the full decode's dimensions.
const SCAN_WIDTH = 7728;
const SCAN_HEIGHT = 5152;

const zeroAdjust = (): Adjust => ({
  vividness: 0, exposure: 0, brightness: 0, temperature: 0, tint: 0, black_trim: [0, 0, 0], white_trim: [0, 0, 0],
});

const defaultGeometry = (): Geometry => ({
  corners: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]],
  inset: 0.01,
  rotation: 0,
  flip_h: false,
  status: "auto",
  confidence: 0.9,
  straighten: 0,
  flip_v: false,
  orientation: "auto",
});

const pendingGeometry = (): Geometry => ({
  corners: [[0, 0], [1, 0], [1, 1], [0, 1]],
  inset: 0.01,
  rotation: 0,
  flip_h: false,
  status: "needs_review",
  confidence: 0,
  straighten: 0,
  flip_v: false,
  orientation: "unset",
});

/** Camera details for the n-th scan of a session that started at `start`. */
const scanMeta = (start: string, n: number): ScanMeta => ({
  camera: "FUJIFILM X-T5",
  lens: "XF80mmF2.8 R LM OIS WR Macro",
  iso: 125,
  shutter_s: 1 / 125,
  aperture: 8,
  focal_mm: 80,
  taken_at: new Date(Date.parse(start) + n * 41_000).toISOString().replace(/\.\d{3}Z$/, "Z"),
  file_bytes: 54_300_000 + ((n * 7919) % 2_400_000),
});

const fileNameOf = (n: number) => `_DSF${String(n).padStart(4, "0")}.RAF`;

const makeFrame = (id: Id, file_name: string, meta: ScanMeta | null = null): Frame => ({
  id, file_name, width: SCAN_WIDTH, height: SCAN_HEIGHT, geometry: defaultGeometry(), adjust: zeroAdjust(), meta, exported_at: null,
});

const pendingFrame = (id: Id, file_name: string): Frame => ({
  id, file_name, width: 0, height: 0, geometry: pendingGeometry(), adjust: zeroAdjust(), meta: null, exported_at: null,
});

type Job = "import" | "export";

interface MockState {
  rolls: Roll[];
  tuning: Tuning;
  libraryRoot: string;
  userPresets: ExportPreset[];
  nextRoll: number;
  nextFrame: number;
  cancel: Record<Job, boolean>;
  unlock: UnlockState;
  /** Whether Restore purchase finds an earlier purchase. */
  restorable: boolean;
}

let state: MockState;
/** Set while a mock import or export runs. */
const running: Record<Job, boolean> = { import: false, export: false };
/** Bumped by resetMock so that jobs started before a reset stop quietly. */
let generation = 0;
/** The frame whose full-resolution data is loaded (the backend caches one). */
let fullFrame: Id | null = null;

function makeRoll(
  id: Id, name: string, film_stock: string, created_at: string, firstFrame: number, count: number, sessionStart: string,
): Roll {
  const frames = Array.from({ length: count }, (_, i) => makeFrame(`f${firstFrame + i}`, fileNameOf(i + 1), scanMeta(sessionStart, i)));
  return { id, kind: "roll", name, film_stock, iso: null, shot_on: null, dev_notes: "", created_at, adjust: zeroAdjust(), frames };
}

export function resetMock(): void {
  generation++;
  fullFrame = null;
  running.import = false;
  running.export = false;
  // Oldest first: listRolls shows the newest roll first.
  const portra = makeRoll("roll-2", "Lisbon", "Kodak Portra 400", "2026-11-20T09:14:00Z", 12, 36, "2026-11-20T09:00:00Z");
  portra.frames.slice(0, 5).forEach((f, i) => (f.adjust = { ...zeroAdjust(), exposure: 0.25 * (i + 1), temperature: 6 }));
  portra.frames.slice(0, 12).forEach((f) => (f.exported_at = "2026-11-21T18:40:00Z"));
  Object.assign(portra, { iso: 400, shot_on: "2026-11-02", dev_notes: "Lab: Carmencita, standard C-41, scanned at home" });
  const hp5 = makeRoll("roll-3", "Harbor Walk", "Ilford HP5 Plus", "2026-12-01T16:30:00Z", 48, 14, "2026-12-01T16:20:00Z");
  Object.assign(hp5, { iso: 800, shot_on: "2026-11-28", dev_notes: "Pushed one stop, Ilfotec DD-X 1+4, 9 min at 20 C" });
  for (const i of [11, 12, 13]) hp5.frames[i] = pendingFrame(hp5.frames[i].id, hp5.frames[i].file_name);
  const gold = makeRoll("roll-1", "Gold 200 Test", "Kodak Gold 200", "2026-12-05T12:00:00Z", 1, 11, "2026-12-05T11:40:00Z");
  gold.frames[2].geometry.status = "needs_review";
  gold.frames[7].geometry.status = "needs_review";
  gold.frames[4].geometry.orientation = "unsure";
  gold.frames[9].geometry.orientation = "unsure";
  state = {
    rolls: [
      portra,
      hp5,
      gold,
      { id: "loose", kind: "loose", name: "Loose Frames", film_stock: "", iso: null, shot_on: null, dev_notes: "", created_at: "2026-12-05T12:00:00Z", adjust: zeroAdjust(), frames: [] },
    ],
    tuning: { clip_rule: "offset", edge_percentile: 0.1 },
    libraryRoot: LIBRARY_ROOT,
    userPresets: [],
    nextRoll: 4,
    nextFrame: 62,
    cancel: { import: false, export: false },
    unlock: { unlocked: true, price: null },
    restorable: false,
  };
}

/** Tests and the browser preview set the purchase state with this; resetMock unlocks again. */
export function setMockUnlock(unlock: UnlockState, restorable = false): void {
  state.unlock = { ...unlock };
  state.restorable = restorable;
}
resetMock();

const clone = <T>(v: T): T => structuredClone(v);
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, TICK_MS));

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

const isPending = (f: Frame) => f.width === 0;
const isAdjusted = (a: Adjust) => JSON.stringify(a) !== JSON.stringify(zeroAdjust());

const summary = (r: Roll): RollSummary => {
  const taken = r.frames.map((f) => f.meta?.taken_at).filter((t): t is string => !!t).sort();
  return {
    id: r.id, kind: r.kind, name: r.name, film_stock: r.film_stock, frame_count: r.frames.length, created_at: r.created_at,
    needs_review: r.frames.filter((f) => !isPending(f) && f.geometry.status === "needs_review").length,
    pending: r.frames.filter(isPending).length,
    adjusted: r.frames.filter((f) => isAdjusted(f.adjust)).length,
    exported: r.frames.filter((f) => f.exported_at !== null).length,
    disk_bytes: r.frames.reduce((sum, f) => sum + (f.meta?.file_bytes ?? 0), 0),
    cover_frame_ids: r.frames.filter((f) => !isPending(f)).slice(0, 3).map((f) => f.id),
    scanned_at: taken[0] ?? r.created_at,
    iso: r.iso, shot_on: r.shot_on, dev_notes: r.dev_notes,
  };
};

const settings = (): Settings => ({
  library_root: state.libraryRoot,
  tuning: clone(state.tuning),
  export_presets: [...clone(BUILTIN_PRESETS), ...clone(state.userPresets)],
});

const jpeg = () => new Blob([ONE_PIXEL_JPEG], { type: "image/jpeg" });

/** How long the first full-resolution view of a frame takes; none under test. */
const FULL_LOAD_MS = import.meta.env.MODE === "test" ? 0 : 1500;
const PROXY_LONG_EDGE = 1600;

/**
 * A synthetic picture of the region `rect` of a `w` x `h` frame, as an SVG `outW` x `outH`: soft
 * shapes, a coarse grid and fine lines one tenth of a percent apart, so zoom placement and the
 * difference between proxy (blurred to its 1600 px) and full quality can be seen in a browser.
 */
function picture(w: number, h: number, rect: [number, number, number, number], outW: number, outH: number, opts: { proxy: boolean; negative: boolean; scan?: boolean }): Blob {
  const vb = [rect[0] * w, rect[1] * h, rect[2] * w, rect[3] * h].map((v) => v.toFixed(2)).join(" ");
  const blur = opts.proxy ? ((Math.max(w, h) / PROXY_LONG_EDGE) * 0.6).toFixed(2) : "0";
  const sky = opts.negative ? ["#c98a5c", "#8a5a3a"] : ["#7fa6c9", "#e9d3a8"];
  const ground = opts.negative ? "#6b4b3a" : "#4b6b3a";
  const lines: string[] = [];
  for (let i = 1; i < 24; i++) lines.push(`<line x1="${(i * w) / 24}" y1="0" x2="${(i * w) / 24}" y2="${h}"/>`);
  for (let i = 1; i < 16; i++) lines.push(`<line x1="0" y1="${(i * h) / 16}" x2="${w}" y2="${(i * h) / 16}"/>`);
  const fine: string[] = [];
  for (let i = 0; i < 60; i++) fine.push(`<line x1="${w * 0.45 + i * w * 0.001}" y1="${h * 0.45}" x2="${w * 0.45 + i * w * 0.001}" y2="${h * 0.55}"/>`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${outW}" height="${outH}" viewBox="${vb}" preserveAspectRatio="none">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky[0]}"/><stop offset="1" stop-color="${sky[1]}"/></linearGradient>
<filter id="b" x="0" y="0" width="1" height="1"><feGaussianBlur stdDeviation="${blur}"/></filter></defs>
<g filter="${opts.proxy ? "url(#b)" : "none"}">
<rect width="${w}" height="${h}" fill="${opts.scan ? "#d9a27a" : "url(#g)"}"/>
<path d="M0 ${h * 0.7} Q ${w * 0.3} ${h * 0.55} ${w * 0.6} ${h * 0.68} T ${w} ${h * 0.62} V ${h} H 0 Z" fill="${ground}"/>
<circle cx="${w * 0.72}" cy="${h * 0.28}" r="${h * 0.09}" fill="${opts.negative ? "#3a2a6a" : "#f6e7b0"}"/>
<g stroke="rgba(0,0,0,.25)" stroke-width="${w / 2000}">${lines.join("")}</g>
<g stroke="#222" stroke-width="${w / 4000}">${fine.join("")}</g>
</g></svg>`;
  return new Blob([svg], { type: "image/svg+xml" });
}
const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const stem = (name: string) => name.replace(/\.[^.]*$/, "");

/** Progress bookkeeping for one job: fraction, elapsed time and the time-remaining estimate. */
function tracker(job: Job, rollId: Id, total: number) {
  const started = Date.now();
  let last = 0;
  return (frame: Frame, stage: Stage, done: number, fraction: number, frameMs: number | null = null): Progress => {
    const elapsed_ms = Date.now() - started;
    last = Math.max(last, fraction);
    const eta_ms = last >= 0.05 && elapsed_ms >= 1000 ? Math.round((elapsed_ms * (1 - last)) / last) : null;
    return {
      job, roll_id: rollId, frame_id: frame.id, file_name: frame.file_name, stage,
      status: stage === "done" ? frame.geometry.status : null,
      done, total, fraction: last, elapsed_ms, eta_ms, frame_ms: frameMs,
    };
  };
}

/** Fills in what processing a frame finds: dimensions, edges and scan details. */
function finishFrame(frame: Frame, n: number): void {
  frame.width = SCAN_WIDTH;
  frame.height = SCAN_HEIGHT;
  frame.geometry = { ...defaultGeometry(), ...judge(frame, 0) };
  frame.meta = scanMeta(new Date().toISOString(), n);
}

/**
 * The mock orientation detector: deterministic by frame number. Every seventh frame (f3, f10, ...)
 * is unsure and keeps `rotation`; the rest are judged upright as scanned.
 */
function judge(frame: Frame, rotation: Geometry["rotation"]): Pick<Geometry, "rotation" | "orientation"> {
  const n = Number(frame.id.replace(/\D/g, ""));
  return n % 7 === 3 ? { rotation, orientation: "unsure" } : { rotation: 0, orientation: "auto" };
}

/** Runs reading, edges and color for each frame, one stage per tick, until done or canceled. */
async function processFrames(
  frames: Frame[], onProgress: (p: Progress) => void, emit: ReturnType<typeof tracker>,
  fraction: (done: number) => number,
): Promise<{ done: Id[]; canceled: boolean }> {
  const gen = generation;
  const done: Id[] = [];
  for (const [i, frame] of frames.entries()) {
    if (state.cancel.import || gen !== generation) return { done, canceled: true };
    const t0 = Date.now();
    for (const stage of ["reading", "edges", "color"] as const) {
      await tick();
      if (gen !== generation) return { done, canceled: true };
      onProgress(emit(frame, stage, done.length, fraction(done.length)));
    }
    await tick();
    if (gen !== generation) return { done, canceled: true };
    finishFrame(frame, i);
    done.push(frame.id);
    onProgress(emit(frame, "done", done.length, fraction(done.length), Date.now() - t0));
  }
  return { done, canceled: false };
}

function frameSize(frame: Frame, geometry: Geometry): [number, number] {
  const xs = geometry.corners.map((c) => c[0]);
  const ys = geometry.corners.map((c) => c[1]);
  const keep = 1 - 2 * geometry.inset;
  const w = Math.max(1, Math.round((Math.max(...xs) - Math.min(...xs)) * frame.width * keep));
  const h = Math.max(1, Math.round((Math.max(...ys) - Math.min(...ys)) * frame.height * keep));
  return geometry.rotation === 90 || geometry.rotation === 270 ? [h, w] : [w, h];
}

function histogram(center: number, spread: number): number[] {
  return Array.from({ length: 256 }, (_, i) => Math.round(4000 * Math.exp(-(((i - center) / spread) ** 2)) + 3));
}

/** The library's label rules: the same checks and messages as `fng_library`. */
function checkInfo(info: RollInfo): RollInfo {
  const name = info.name.trim();
  if (name === "") throw new Error("Roll title is required");
  if (info.iso !== null && !(Number.isInteger(info.iso) && info.iso >= 1 && info.iso <= 102400)) {
    throw new Error("ISO must be between 1 and 102400");
  }
  const shot = info.shot_on?.trim() || null;
  const day = shot === null ? null : new Date(`${shot}T00:00:00Z`);
  if (day !== null && !(/^\d{4}-\d{2}-\d{2}$/.test(shot!) && !Number.isNaN(day.getTime()) && day.toISOString().startsWith(shot!))) {
    throw new Error("Date shot must be a date (YYYY-MM-DD)");
  }
  if ([...info.dev_notes].length > 4000) throw new Error("Development notes can be at most 4000 characters");
  return { name, film_stock: info.film_stock.trim(), iso: info.iso, shot_on: shot, dev_notes: info.dev_notes };
}

export const mockApi: Api = {
  async listRolls() {
    const loose = state.rolls.filter((r) => r.kind === "loose" && r.frames.length > 0);
    const rolls = state.rolls.filter((r) => r.kind === "roll").reverse();
    return [...loose, ...rolls].map(summary);
  },
  async getRoll(rollId) {
    return clone(findRoll(rollId));
  },
  async setRollInfo(rollId, info) {
    const roll = findRoll(rollId);
    if (roll.kind === "loose") throw new Error("Loose Frames have no roll details");
    Object.assign(roll, checkInfo(info));
    return clone(roll);
  },
  importSources() {
    return isIPad() ? ["files", "photos"] : ["computer"];
  },
  async pickImportPaths() {
    return [];
  },
  async saveToPhotos(paths) {
    if (!isIPad()) throw new Error("Save to Photos is only on iPad.");
    return paths.length;
  },
  async pickFolder() {
    return "/Users/me/Desktop/Scans";
  },
  async revealPath() {},
  async importFiles(paths, target: ImportTarget, onProgress): Promise<ImportOutcome> {
    running.import = true;
    try {
      const gen = generation;
      state.cancel.import = false;
      let roll: Roll;
      if (target.kind === "loose") {
        roll = findRoll("loose");
      } else {
        roll = {
          id: `roll-${state.nextRoll++}`, kind: "roll",
          ...checkInfo({ ...target, name: target.name.trim() === "" ? "Untitled Roll" : target.name }),
          created_at: new Date().toISOString(), adjust: zeroAdjust(), frames: [],
        };
        state.rolls.push(roll);
      }
      const total = paths.length;
      const emit = tracker("import", roll.id, total);
      const added: Frame[] = [];
      let copied = 0;
      const fraction = (processed: number) => (0.15 * copied + 0.85 * processed) / total;
      for (const p of paths) {
        await tick();
        if (gen !== generation) break;
        const frame = pendingFrame(`f${state.nextFrame++}`, baseName(p));
        roll.frames.push(frame);
        added.push(frame);
        copied++;
        // Like the backend: the roll id and frame id are not known until the copy ends.
        onProgress({ ...emit(frame, "copying", 0, fraction(0)), roll_id: "", frame_id: null });
      }
      const { canceled } = await processFrames(added, onProgress, emit, fraction);
      return { roll: clone(roll), new_frame_ids: added.map((f) => f.id), skipped: [], canceled };
    } finally {
      running.import = false;
    }
  },
  async processPending(rollId, onProgress) {
    running.import = true;
    try {
      state.cancel.import = false;
      const roll = findRoll(rollId);
      const pending = roll.frames.filter(isPending);
      const total = pending.length;
      const emit = tracker("import", roll.id, total);
      const { done, canceled } = await processFrames(pending, onProgress, emit, (n) => (total === 0 ? 1 : n / total));
      return { roll: clone(roll), new_frame_ids: done, skipped: [], canceled };
    } finally {
      running.import = false;
    }
  },
  async cancelJob(job) {
    state.cancel[job] = true;
  },
  async getScanPreview(rollId, frameId) {
    const f = findFrame(rollId, frameId);
    const k = PROXY_LONG_EDGE / Math.max(f.width, f.height, 1);
    return picture(f.width, f.height, [0, 0, 1, 1], Math.round(f.width * k), Math.round(f.height * k), { proxy: false, negative: true, scan: true });
  },
  async setGeometry(rollId, frameId, geometry) {
    findFrame(rollId, frameId).geometry = clone(geometry);
  },
  async applyGeometryToRoll(rollId, fromFrameId) {
    const roll = findRoll(rollId);
    const source = findFrame(rollId, fromFrameId).geometry;
    for (const f of roll.frames) if (f.id !== fromFrameId) f.geometry = { ...clone(source), status: "confirmed", orientation: "manual" };
    return clone(roll);
  },
  async redetectFrame(rollId, frameId) {
    // As the backend: new corners; inset, straighten, rotation, flips and orientation are kept.
    const frame = findFrame(rollId, frameId);
    const { inset, straighten, rotation, flip_h, flip_v, orientation } = frame.geometry;
    frame.geometry = { ...defaultGeometry(), inset, straighten, rotation, flip_h, flip_v, orientation };
    return clone(frame.geometry);
  },
  async autoRotateRoll(rollId) {
    if (running.import) throw new Error("An import is already running");
    if (running.export) throw new Error("An export is running");
    const roll = findRoll(rollId);
    await tick();
    for (const f of roll.frames) {
      if (isPending(f) || f.geometry.orientation === "manual") continue;
      Object.assign(f.geometry, judge(f, f.geometry.rotation));
    }
    return clone(roll);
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
  async renderView(rollId, frameId, view) {
    // As the backend: "proxy" is instant and soft past its 1600 px; "full" loads the frame's
    // full-resolution data first (one frame is kept), then is sharp at any zoom.
    const frame = findFrame(rollId, frameId);
    if (view.source === "full" && fullFrame !== frameId) {
      if (FULL_LOAD_MS > 0) await new Promise((r) => setTimeout(r, FULL_LOAD_MS));
      fullFrame = frameId;
    }
    const [w, h] = frameSize(frame, frame.geometry);
    return picture(w, h, view.rect, view.out_width, view.out_height, { proxy: view.source === "proxy", negative: view.mode === "negative" });
  },
  async probePixel(rollId, frameId, x, y) {
    const frame = findFrame(rollId, frameId);
    const [w, h] = frameSize(frame, frame.geometry);
    const n = Math.min(1, Math.max(0, 0.35 + 0.3 * x - 0.1 * y));
    return {
      x: Math.round(x * (w - 1)),
      y: Math.round(y * (h - 1)),
      negative: [n * 0.95, n * 0.7, n * 0.45],
      positive: [Math.round(255 * (1 - n)), Math.round(255 * (1 - n * 0.9)), Math.round(255 * (1 - n * 0.8))],
    };
  },
  async getThumbnail(rollId, frameId) {
    findFrame(rollId, frameId);
    return jpeg();
  },
  async getFrameSize(rollId, frameId, geometry) {
    return frameSize(findFrame(rollId, frameId), geometry);
  },
  async getAnalysis(rollId, frameId, override): Promise<AnalysisView> {
    const frame = findFrame(rollId, frameId);
    const rollAdjust = override?.roll_adjust ?? findRoll(rollId).adjust;
    const frameAdjust = override?.frame_adjust ?? frame.adjust;
    // The shown points follow the trims (roll + frame, clamped), as the engine's do.
    const trim = (field: "black_trim" | "white_trim", c: number) =>
      Math.min(0.2, Math.max(-0.2, rollAdjust[field][c] + frameAdjust[field][c]));
    const lo = [0.2, 0.25, 0.3];
    const hi = [0.9, 0.75, 0.7];
    return {
      hist: [histogram(170, 40), histogram(130, 36), histogram(100, 32)],
      lo, hi,
      black: lo.map((v, c) => v + trim("black_trim", c)),
      white: hi.map((v, c) => v + trim("white_trim", c)),
      auto_black: [...lo], auto_white: [...hi],
      clip_low: [0.4, 0.2, 0.1], clip_high: [0.3, 1.1, 2.6],
    };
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
  async estimateExport(rollId, frameIds, preset) {
    const frames = frameIds.map((id) => {
      const frame = findFrame(rollId, id);
      let [width, height] = frameSize(frame, frame.geometry);
      const long = Math.max(width, height);
      if (preset.long_edge !== null && long > preset.long_edge) {
        const k = preset.long_edge / long;
        width = Math.max(1, Math.round(width * k));
        height = Math.max(1, Math.round(height * k));
      }
      const pixels = width * height;
      const bytes = preset.format === "tiff" ? pixels * 3 * (preset.bit_depth / 8) : Math.round(pixels * 3 * 0.12 * (preset.quality / 100));
      return { frame_id: id, width, height, bytes };
    });
    return { files: frames.length, bytes: frames.reduce((s, f) => s + f.bytes, 0), free_bytes: 412_000_000_000, frames };
  },
  async exportFrames(rollId, frameIds, preset, destDir, rollFolder, onProgress) {
    running.export = true;
    try {
      const gen = generation;
      state.cancel.export = false;
      const roll = findRoll(rollId);
      const frames = frameIds.map((id) => findFrame(rollId, id));
      const ext = preset.format === "tiff" ? "tif" : "jpg";
      const total = frames.length;
      const emit = tracker("export", rollId, total);
      const files: string[] = [];
      let canceled = false;
      for (const frame of frames) {
        if (state.cancel.export || gen !== generation) {
          canceled = true;
          break;
        }
        const t0 = Date.now();
        for (const stage of ["reading", "color", "writing"] as const) {
          await tick();
          onProgress(emit(frame, stage, files.length, files.length / total));
        }
        await tick();
        files.push(`${stem(frame.file_name)}.${ext}`);
        frame.exported_at = new Date().toISOString();
        onProgress(emit(frame, "done", files.length, files.length / total, Date.now() - t0));
      }
      const dest_dir = destDir === null ? `${LIBRARY_ROOT}/Rolls/${roll.name}/Exports/${preset.name}` : rollFolder ? `${destDir}/${rollFolderName(roll.name)}` : destDir;
      return { dest_dir, files, canceled };
    } finally {
      running.export = false;
    }
  },
  async getUnlock() {
    return { ...state.unlock };
  },
  async purchaseUnlock() {
    state.unlock = { ...state.unlock, unlocked: true };
    return { ...state.unlock };
  },
  async restorePurchases() {
    if (state.restorable) state.unlock = { ...state.unlock, unlocked: true };
    return { ...state.unlock };
  },
};
