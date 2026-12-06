import type { AnalysisView } from "../api";

export type HistogramMode = "rgb" | "r" | "g" | "b";

const W = 256;
const H = 96;
const CHANNELS = ["r", "g", "b"] as const;

function pathFor(bins: number[], max: number): string {
  const n = bins.length || 1;
  const step = W / n;
  let d = `M0,${H}`;
  bins.forEach((v, i) => {
    d += ` L${((i + 0.5) * step).toFixed(2)},${(H - Math.min(1, v / max) * H).toFixed(2)}`;
  });
  return `${d} L${W},${H} Z`;
}

/** The 256-bin channels, black points as solid lines and white points dashed, in channel colors. */
export function Histogram({ view, mode }: { view: AnalysisView | null; mode: HistogramMode }) {
  const shown = CHANNELS.map((c, i) => ({ c, i })).filter(({ c }) => mode === "rgb" || mode === c);
  let max = 0;
  // Ignore the end bins so a clipped spike does not flatten the rest.
  if (view) for (const { i } of shown) {
    const bins = view.hist[i] ?? [];
    for (let k = 2; k <= 253 && k < bins.length; k++) max = Math.max(max, bins[k]);
  }
  if (max <= 0) max = 1;
  const x = (v: number) => Math.min(W, Math.max(0, v * W));

  return (
    <svg className="hist" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Histogram">
      {view && shown.map(({ c, i }) => <path key={c} className={c} d={pathFor(view.hist[i] ?? [], max)} />)}
      {view &&
        shown.map(({ c, i }) =>
          (["black", "white"] as const).map((which) => {
            const v = view[which][i];
            if (v === undefined) return null;
            return <line key={`${c}-${which}`} className={`${c} ${which}`} data-testid={`marker-${c}-${which}`} x1={x(v)} x2={x(v)} y1={0} y2={H} />;
          }),
        )}
    </svg>
  );
}
