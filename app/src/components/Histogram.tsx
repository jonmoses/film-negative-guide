import type { AnalysisView } from "../api";

export interface HistogramProps {
  view: AnalysisView | null;
  showMarkers: boolean;
}

const W = 256;
const H = 80;
const CHANNELS = [
  { key: "r", color: "#e5484d" },
  { key: "g", color: "#46a758" },
  { key: "b", color: "#3e63dd" },
] as const;

function pathFor(bins: number[], max: number): string {
  const n = bins.length || 1;
  const step = W / n;
  let d = `M0,${H}`;
  bins.forEach((v, i) => {
    const y = H - Math.min(1, v / max) * H;
    d += ` L${(i + 0.5) * step},${y}`;
  });
  return `${d} L${W},${H} Z`;
}

export default function Histogram({ view, showMarkers }: HistogramProps) {
  let max = 0;
  if (view) for (const bins of view.hist) for (let i = 2; i <= 253 && i < bins.length; i++) max = Math.max(max, bins[i]);
  if (max <= 0) max = 1;
  const x = (v: number) => Math.min(W, Math.max(0, v * W));

  return (
    <svg className="histogram" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Histogram">
      {view &&
        CHANNELS.map((c, i) => (
          <path key={c.key} d={pathFor(view.hist[i], max)} fill={c.color} fillOpacity={0.55} stroke="none" />
        ))}
      {view &&
        showMarkers &&
        CHANNELS.map((c, i) =>
          (["black", "white"] as const).map((which) => {
            const v = view[which][i];
            if (v === undefined) return null;
            return (
              <line
                key={`${c.key}-${which}`}
                data-testid={`marker-${c.key}-${which}`}
                x1={x(v)}
                x2={x(v)}
                y1={0}
                y2={H}
                stroke={c.color}
                strokeWidth={1}
              />
            );
          }),
        )}
    </svg>
  );
}
