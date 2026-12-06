/**
 * Whites and Blacks: each slider is a view of the three white or black point trims
 * of one scope, moved together. In the engine a trim is added to the point
 * (`analyze::levels`), so a lower white trim clips more highlights and a lower black
 * trim lifts the shadows off true black; moving either slider right lowers its trims.
 */
import type { Triple } from "../../api";

const TRIM = 0.2;

/** Trim per Whites or Blacks unit: 100 on the slider is a mean trim of -0.2. */
const LEVEL_UNIT = -1 / 500;
const mean3 = (t: Triple) => (t[0] + t[1] + t[2]) / 3;

/** The slider value a trim triple shows: `round(-mean * 500)`, -100..100. */
export function levelOf(trim: Triple): number {
  return Math.round(mean3(trim) / LEVEL_UNIT) || 0;
}

/**
 * The trims with their mean moved to the one `value` stands for. All three move by
 * the same amount, so the differences between channels are kept; the amount stops
 * where the first channel reaches ±0.2.
 */
export function withLevel(trim: Triple, value: number): Triple {
  const lo = -TRIM - Math.min(...trim);
  const hi = TRIM - Math.max(...trim);
  const delta = Math.min(hi, Math.max(lo, value * LEVEL_UNIT - mean3(trim)));
  return trim.map((t) => Number((t + delta).toFixed(3)) || 0) as Triple;
}
