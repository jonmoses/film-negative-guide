import type { AnalysisView, Triple } from "../../api";
import { NumberField } from "../../ui";

export type Point = "black" | "white";

export interface PointsTableProps {
  view: AnalysisView | null;
  /** Effective trims (roll + frame), shown after a point when not zero. */
  blackTrim: Triple;
  whiteTrim: Triple;
  /** A typed point: `value` is the typed number, `shown` the point it replaces. */
  onCommit: (channel: number, point: Point, value: number, shown: number) => void;
}

export const CHANNELS = ["Red", "Green", "Blue"] as const;
const SHORT = ["R", "G", "B"];
const CLASSES = ["cr", "cg", "cb"];
const WARN_PERCENT = 1.5;

/** "+.020", "−.006": a trim with its sign and no leading zero. */
export function formatTrim(v: number): string {
  const s = Math.abs(v).toFixed(3).replace(/^0/, "");
  return `${v < 0 ? "−" : "+"}${s}`;
}

function Clip({ v }: { v: number | undefined }) {
  if (v === undefined) return <td className="dim">—</td>;
  const p = v * 100;
  return <td className={p > WARN_PERCENT ? "warn" : undefined}>{`${p.toFixed(1)}%`}</td>;
}

/** Per-channel black and white points, typeable, with the share of pixels each clips. */
export function PointsTable({ view, blackTrim, whiteTrim, onCommit }: PointsTableProps) {
  const cell = (i: number, point: Point) => {
    const shown = view?.[point][i];
    const trim = (point === "black" ? blackTrim : whiteTrim)[i];
    const nonZero = Math.abs(trim) >= 0.0005;
    return (
      <td className="cv-pt">
        {shown === undefined ? (
          <span className="dim">—</span>
        ) : (
          <NumberField
            label={`${CHANNELS[i]} ${point}`}
            value={shown}
            min={0}
            max={1}
            step={0.001}
            decimals={3}
            onCommit={(v) => onCommit(i, point, v, shown)}
          />
        )}
        {nonZero && <span className="cv-trim">{formatTrim(trim)}</span>}
      </td>
    );
  };

  return (
    <table className="cv-table cv-points">
      <thead>
        <tr>
          <th />
          <th>BLACK</th>
          <th>WHITE</th>
          <th>CLIP ▼</th>
          <th>CLIP ▲</th>
        </tr>
      </thead>
      <tbody>
        {SHORT.map((name, i) => (
          <tr key={name}>
            <th className={CLASSES[i]}>{name}</th>
            {cell(i, "black")}
            {cell(i, "white")}
            <Clip v={view?.clip_low[i]} />
            <Clip v={view?.clip_high[i]} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}
