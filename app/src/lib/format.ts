import type { Stage } from "../api";

const UNITS = ["B", "KB", "MB", "GB", "TB"];

/** Base 1000, 3 significant digits: "988 MB", "1.18 GB". */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 1000) return `${Math.max(0, Math.round(n || 0))} B`;
  let u = 0;
  let v = n;
  while (v >= 1000 && u < UNITS.length - 1) { v /= 1000; u++; }
  let r = Number(v.toPrecision(3));
  if (r >= 1000 && u < UNITS.length - 1) { r = Number((r / 1000).toPrecision(3)); u++; }
  return `${r} ${UNITS[u]}`;
}

/** "Estimating…" for null, "almost done" under 2 s, seconds under a minute, minutes from there. */
export function formatEta(ms: number | null): string {
  if (ms === null) return "Estimating…";
  if (ms < 2000) return "almost done";
  const s = Math.round(ms / 1000);
  if (s < 60) return `about ${s} seconds left`;
  if (s < 90) return "about 1 minute left";
  return `about ${Math.round(s / 60)} minutes left`;
}

/** "0:07", "12:40", "1:02:03". */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** "1/15" under a second, "2 s" from there. */
export function formatShutter(s: number): string {
  if (s > 0 && s < 1) return `1/${Math.round(1 / s)}`;
  return `${Number(s.toFixed(1))} s`;
}

const STAGES: Record<Stage, string> = {
  copying: "Copying",
  reading: "Reading scan",
  edges: "Finding edges",
  color: "Measuring color",
  writing: "Writing",
  done: "Done",
  failed: "Failed",
};

export function formatStage(stage: Stage): string {
  return STAGES[stage];
}
