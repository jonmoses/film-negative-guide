import { useEffect, useRef, useState } from "react";
import type { AnalysisView } from "../../api";
import { Slider } from "../../ui";

export type Point = "black" | "white";

export interface PointsTableProps {
  view: AnalysisView | null;
  /**
   * A point moved on its slider: `value` is the new point, `shown` the point it
   * replaces (the one shown when the drag began). `onChange` fires while dragging,
   * `onCommit` on release.
   */
  onChange?: (channel: number, point: Point, value: number, shown: number) => void;
  onCommit: (channel: number, point: Point, value: number, shown: number) => void;
}

export const CHANNELS = ["Red", "Green", "Blue"] as const;
const CLASSES = ["cr", "cg", "cb"];
const POINTS: { point: Point; title: string }[] = [
  { point: "black", title: "Black" },
  { point: "white", title: "White" },
];

interface Live { key: string; shown: number; value: number; done: boolean }

/** Per-channel black and white points as sliders. Nothing here names how the points are found. */
export function PointsTable({ view, onChange, onCommit }: PointsTableProps) {
  // The value being dragged, and the point shown when the drag began. Kept after
  // release until the next analysis arrives, so the thumb does not jump back.
  const [live, setLive] = useState<Live | null>(null);
  const liveRef = useRef<Live | null>(null);
  const put = (l: Live | null) => {
    liveRef.current = l;
    setLive(l);
  };

  useEffect(() => {
    if (liveRef.current?.done) put(null);
  }, [view]);

  const row = (i: number, point: Point) => {
    const k = `${point}-${i}`;
    const label = `${CHANNELS[i]} ${point}`;
    const shown = view?.[point][i];
    const auto = view?.[point === "black" ? "auto_black" : "auto_white"][i];
    if (shown === undefined || auto === undefined) {
      return (
        <div key={k} className={`cv-pt ${CLASSES[i]}`}>
          <div className="sld">
            <label>{label}</label>
            <span className="dim">—</span>
          </div>
        </div>
      );
    }
    // The point the stored trim stands for: while dragging, the one shown when the
    // drag began; just after a release, the released value (its analysis may not
    // have arrived yet).
    const base = () => {
      const l = liveRef.current;
      if (!l || l.key !== k) return shown;
      return l.done ? l.value : l.shown;
    };
    const value = live && live.key === k ? live.value : shown;
    return (
      <div key={k} className={`cv-pt ${CLASSES[i]}`}>
        <Slider
          label={label}
          value={value}
          min={0}
          max={1}
          step={0.001}
          decimals={3}
          neutral={auto}
          onChange={(v) => {
            const from = base();
            put({ key: k, shown: from, value: v, done: false });
            onChange?.(i, point, v, from);
          }}
          onCommit={(v) => {
            const from = base();
            put({ key: k, shown: from, value: v, done: true });
            onCommit(i, point, v, from);
          }}
        />
      </div>
    );
  };

  return (
    <div className="cv-points">
      {POINTS.map(({ point, title }) => (
        <div key={point} className="cv-pt-group" role="group" aria-label={`${title} levels`}>
          <h4>{title}</h4>
          {[0, 1, 2].map((i) => row(i, point))}
        </div>
      ))}
    </div>
  );
}
