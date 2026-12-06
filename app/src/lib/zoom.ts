// Zoom math shared by the Color viewer and the Frame corner editor.
//
// A zoom is "fit" or a scale: screen (CSS) pixels per picture pixel. "fit" is its own state, so a
// fitted picture follows the stage when the window resizes; its scale is `fitScale(...)`.

export type Zoom = "fit" | number;
export type Size = { w: number; h: number };
export type Rect = [number, number, number, number];
export type Vec = [number, number];

/** The long edge of the proxy an import makes. */
export const PROXY_EDGE = 1600;
export const MAX_ZOOM = 8;
/** The steps of − and +, as scales. */
export const STEPS = [0.25, 0.33, 0.5, 0.67, 1, 1.5, 2, 3, 4, 6, 8];

const EPS = 1e-3;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The scale at which a picture of `size` fits inside `stage`. */
export function fitScale(stage: Size, size: Vec): number {
  if (stage.w <= 0 || stage.h <= 0 || size[0] <= 0 || size[1] <= 0) return 1;
  return Math.min(stage.w / size[0], stage.h / size[1]);
}

export const scaleOf = (z: Zoom, fit: number) => (z === "fit" ? fit : z);

/** `scale` kept between the fit size and 800%; at or below the fit size it is Fit. */
export function clampZoom(scale: number, fit: number): Zoom {
  if (fit >= MAX_ZOOM || !(scale > fit * (1 + EPS))) return "fit";
  return Math.min(scale, MAX_ZOOM);
}

/** The next step above the current scale (`+`). */
export function stepIn(z: Zoom, fit: number): Zoom {
  const cur = scaleOf(z, fit);
  const next = STEPS.find((s) => s > cur * (1 + EPS));
  return next === undefined ? z : clampZoom(next, fit);
}

/** The next step below the current scale (`−`); past the fit size it returns to Fit. */
export function stepOut(z: Zoom, fit: number): Zoom {
  if (z === "fit") return "fit";
  const below = STEPS.filter((s) => s < z * (1 - EPS));
  const next = below[below.length - 1];
  return next === undefined ? "fit" : clampZoom(next, fit);
}

/** Factor for one wheel event: 2^(-deltaY / 300), kept between 0.8 and 1.25. */
export function wheelFactor(deltaY: number, deltaMode = 0): number {
  const dy = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return clamp(2 ** (-dy / 300), 0.8, 1.25);
}

/** Fit and 100% in turn (`Z`, double-click). */
export const toggleFit = (z: Zoom, fit: number): Zoom => (z === "fit" ? clampZoom(1, fit) : "fit");

/** "Fit" or a whole percent. */
export const zoomLabel = (z: Zoom) => (z === "fit" ? "Fit" : percent(z));
export const percent = (scale: number) => `${Math.round(scale * 100)}%`;

/** The visible part of the picture at `scale`, centered on `center` and kept inside the picture. */
export function visibleRect(stage: Size, size: Vec, scale: number, center: Vec): Rect {
  const w = Math.min(1, stage.w / (size[0] * scale));
  const h = Math.min(1, stage.h / (size[1] * scale));
  const x = clamp(center[0] - w / 2, 0, 1 - w);
  const y = clamp(center[1] - h / 2, 0, 1 - h);
  return [x, y, w, h];
}

/** The center of `visibleRect`: `center` moved just enough to keep the view inside the picture. */
export function keptCenter(stage: Size, size: Vec, scale: number, center: Vec): Vec {
  const r = visibleRect(stage, size, scale, center);
  return [r[0] + r[2] / 2, r[1] + r[3] / 2];
}

/**
 * The new center after zooming from `from` to `to` so the picture point under `at` stays put.
 * `at` is in stage pixels from the stage's top left; null is the stage's center.
 */
export function zoomCenter(stage: Size, size: Vec, from: number, to: number, center: Vec, at: Vec | null): Vec {
  const a: Vec = at ? [at[0] - stage.w / 2, at[1] - stage.h / 2] : [0, 0];
  const c = keptCenter(stage, size, from, center);
  const p: Vec = [c[0] + a[0] / (size[0] * from), c[1] + a[1] / (size[1] * from)];
  const next: Vec = [p[0] - a[0] / (size[0] * to), p[1] - a[1] / (size[1] * to)];
  return keptCenter(stage, size, to, next);
}

/**
 * The scroll offset along one axis that puts picture point `p` (0..1) under `a` (px from the
 * viewport's start), for a picture `length` px long placed at `pad` px inside a scrolling stage.
 */
export const scrollFor = (p: number, a: number, length: number, pad: number) => Math.max(0, pad + p * length - a);
