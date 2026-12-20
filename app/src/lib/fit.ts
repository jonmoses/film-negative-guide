/** The smallest viewport the desktop layout is drawn for. */
export const FIT_WIDTH = 1180;
export const FIT_HEIGHT = 760;

/** The scale that fits the desktop layout into a `w` by `h` viewport: below 1180 by 760 the root
 * shrinks by the tighter of the two ratios; it never grows above 1. */
export function fitScale(w: number, h: number): number {
  return Math.min(1, w / FIT_WIDTH, h / FIT_HEIGHT);
}
