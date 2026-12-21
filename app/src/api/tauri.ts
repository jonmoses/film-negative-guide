import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { isIPad, joinPath } from "../lib/platform";
import type { Api, Progress } from "./types";

const RAW_EXTENSIONS = ["raf", "cr2", "cr3", "nef", "nrw", "arw", "srf", "sr2", "dng", "orf", "rw2", "pef", "raw", "rwl", "3fr", "fff", "iiq", "erf", "mrw", "x3f", "srw"];
const RASTER_EXTENSIONS = ["tif", "tiff", "jpg", "jpeg", "png"];

async function withProgress<T>(event: string, onProgress: (p: Progress) => void, run: () => Promise<T>): Promise<T> {
  const unlisten = await listen<Progress>(event, (e) => onProgress(e.payload));
  try {
    return await run();
  } finally {
    unlisten();
  }
}

export const tauriApi: Api = {
  listRolls: () => invoke("list_rolls"),
  getRoll: (rollId) => invoke("get_roll", { rollId }),
  setRollInfo: (rollId, info) => invoke("set_roll_info", { rollId, info }),
  importSources: () => (isIPad() ? ["files", "photos"] : ["computer"]),
  async pickImportPaths(source) {
    if (source === "files" || source === "photos") {
      const stagingDir = joinPath((await tauriApi.getSettings()).library_root, ".staging", crypto.randomUUID());
      const out = await invoke<{ paths: string[] }>(`plugin:fng-ios|${source === "files" ? "pick_files" : "pick_photos"}`, { stagingDir });
      return out.paths;
    }
    const picked = await open({ multiple: true, filters: [{ name: "Scans", extensions: [...RAW_EXTENSIONS, ...RASTER_EXTENSIONS] }] });
    return picked ?? [];
  },
  async pickFolder() {
    const picked = await open({ directory: true });
    return picked ?? null;
  },
  async saveToPhotos(paths) {
    if (!isIPad()) throw new Error("Save to Photos is only on iPad.");
    const out = await invoke<{ saved: number }>("plugin:fng-ios|save_to_photos", { paths });
    return out.saved;
  },
  // iPad has no file manager to reveal in: open the folder in Files through its URL scheme.
  revealPath: (path) => (isIPad() ? openUrl(`shareddocuments://${encodeURI(path)}`) : revealItemInDir(path)),
  importFiles: (paths, target, onProgress) =>
    withProgress("import-progress", onProgress, () => invoke("import_files", { paths, target })),
  async getScanPreview(rollId, frameId) {
    return new Blob([await invoke<ArrayBuffer>("get_scan_preview", { rollId, frameId })], { type: "image/jpeg" });
  },
  setGeometry: (rollId, frameId, geometry) => invoke("set_geometry", { rollId, frameId, geometry }),
  applyGeometryToRoll: (rollId, fromFrameId) => invoke("apply_geometry_to_roll", { rollId, fromFrameId }),
  redetectFrame: (rollId, frameId) => invoke("redetect_frame", { rollId, frameId }),
  autoRotateRoll: (rollId) => invoke("auto_rotate_roll", { rollId }),
  setRollAdjust: (rollId, adjust) => invoke("set_roll_adjust", { rollId, adjust }),
  setFrameAdjust: (rollId, frameId, adjust) => invoke("set_frame_adjust", { rollId, frameId, adjust }),
  async renderPreview(rollId, frameId, maxEdge, override) {
    return new Blob([await invoke<ArrayBuffer>("render_preview", { rollId, frameId, maxEdge, override })], { type: "image/jpeg" });
  },
  getAnalysis: (rollId, frameId, override) => invoke("get_analysis", { rollId, frameId, override }),
  getSettings: () => invoke("get_settings"),
  getLibraryProblem: () => invoke("get_library_problem"),
  setTuning: (tuning) => invoke("set_tuning", { tuning }),
  setLibraryRoot: (path) => invoke("set_library_root", { path }),
  saveExportPreset: (preset) => invoke("save_export_preset", { preset }),
  deleteExportPreset: (name) => invoke("delete_export_preset", { name }),
  exportFrames: (rollId, frameIds, preset, destDir, rollFolder, onProgress) =>
    withProgress("export-progress", onProgress, () => invoke("export_frames", { rollId, frameIds, preset, destDir, rollFolder })),
  async renderView(rollId, frameId, view, override) {
    return new Blob([await invoke<ArrayBuffer>("render_view", { rollId, frameId, view, override })], { type: "image/jpeg" });
  },
  probePixel: (rollId, frameId, x, y, override) => invoke("probe_pixel", { rollId, frameId, x, y, override }),
  async getThumbnail(rollId, frameId, kind) {
    return new Blob([await invoke<ArrayBuffer>("get_thumbnail", { rollId, frameId, kind })], { type: "image/jpeg" });
  },
  getFrameSize: (rollId, frameId, geometry) => invoke("get_frame_size", { rollId, frameId, geometry }),
  processPending: (rollId, onProgress) =>
    withProgress("import-progress", onProgress, () => invoke("process_pending", { rollId })),
  cancelJob: (job) => invoke("cancel_job", { job }),
  estimateExport: (rollId, frameIds, preset) => invoke("estimate_export", { rollId, frameIds, preset }),
  getUnlock: () => invoke("get_unlock"),
  purchaseUnlock: () => invoke("purchase_unlock"),
  restorePurchases: () => invoke("restore_purchases"),
};
