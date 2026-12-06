import { useEffect, useRef, useState } from "react";
import type { AnalysisView, Triple } from "../../api";
import { Slider } from "../../ui";

export type Point = "black" | "white";

export interface PointsTableProps {
  view: AnalysisView | null;
  /** Effective trims (roll + frame), shown after a point when not zero. */
  blackTrim: Triple;
  whiteTrim: Triple;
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
const WARN_PERCENT = 1.5;
const POINTS: { point: Point; title: string; clip: "clip_low" | "clip_high"; clipLabel: string }[] = [
  { point: "black", title: "Black", clip: "clip_low", clipLabel: "Clip ▼" },
  { point: "white", title: "White", clip: "clip_high", clipLabel: "Clip ▲" },
];

/** "+.020", "−.006": a trim with its sign and no leading zero. */
export function formatTrim(v: number): string {
  const s = Math.abs(v).toFixed(3).replace(/^0/, "");
  return `${v < 0 ? "−" : "+"}${s}`;
}

interface Live { key: string; shown: number; value: number; done: boolean }

/** Per-channel black and white points as sliders, with the share of pixels each clips. */
export function PointsTable({ view, blackTrim, whiteTrim, onChange, onCommit }: PointsTableProps) {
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

  const row = (i: number, point: Point, clip: number | undefined, clipLabel: string) => {
    const k = `${point}-${i}`;
    const label = `${CHANNELS[i]} ${point}`;
    const shown = view?.[point][i];
    const auto = view?.[point === "black" ? "auto_black" : "auto_white"][i];
    const trim = (point === "black" ? blackTrim : whiteTrim)[i];
    const nonZero = Math.abs(trim) >= 0.0005;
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
          note={
            <>
              <span className={clip !== undefined && clip > WARN_PERCENT ? "warn" : undefined}>
                {`${clipLabel} ${clip === undefined ? "—" : `${clip.toFixed(1)}%`}`}
              </span>
              {nonZero && <span className="cv-trim">{`trim ${formatTrim(trim)}`}</span>}
            </>
          }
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
      {POINTS.map(({ point, title, clip, clipLabel }) => (
        <div key={point} className="cv-pt-group" role="group" aria-label={`${title} points`}>
          <h4>{title}</h4>
          {[0, 1, 2].map((i) => row(i, point, view?.[clip][i], clipLabel))}
        </div>
      ))}
    </div>
  );
}
