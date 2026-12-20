/** The smallest viewport the desktop layout is drawn for. */
export const FIT_WIDTH = 1180;
export const FIT_HEIGHT = 760;

/** The scale that fits the desktop layout into a `w` by `h` viewport: below 1180 by 760 the root
 * shrinks by the tighter of the two ratios; it never grows above 1. */
export function fitScale(w: number, h: number): number {
  return Math.min(1, w / FIT_WIDTH, h / FIT_HEIGHT);
}

let applied = 1;

/** The scale main.tsx last applied to `#root` (its `fitScale(innerWidth, innerHeight)`; 1 until it
 * runs, as in tests). Pointer client positions and `getBoundingClientRect` are in scaled screen
 * pixels, element sizes and scroll offsets in layout pixels: divide the first by this before mixing. */
export function rootScale(): number {
  return applied;
}

/** main.tsx records the scale it applies; tests set one. */
export function setRootScale(s: number): void {
  applied = s > 0 ? s : 1;
}
