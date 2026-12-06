import { useEffect, useRef, useState } from "react";

export interface NumberFieldProps {
  value: number;
  onCommit: (value: number) => void;
  min: number;
  max: number;
  step: number;
  decimals?: number;
  suffix?: string;
  label: string;
}

export const clampRound = (v: number, min: number, max: number, decimals: number) =>
  Number(Math.min(max, Math.max(min, v)).toFixed(decimals));

/** Parses "1.5", "+1.5", "−1.5" (typographic minus); NaN for anything else. */
function parse(text: string): number {
  const t = text.trim().replace(/−/g, "-");
  if (t === "" || !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return NaN;
  return Number(t);
}

/**
 * A typed number. Enter or blur commits the value clamped to min..max; Escape
 * or a non-number restores the old value; Up/Down step by `step` (Shift: x10).
 */
export function NumberField({ value, onCommit, min, max, step, decimals = 0, suffix, label }: NumberFieldProps) {
  const fmt = (v: number) => v.toFixed(decimals);
  const [text, setText] = useState(fmt(value));
  const dirty = useRef(false);

  useEffect(() => {
    if (!dirty.current) setText(fmt(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, decimals]);

  const restore = () => {
    dirty.current = false;
    setText(fmt(value));
  };

  const commit = () => {
    if (!dirty.current) return;
    const v = parse(text);
    if (Number.isNaN(v)) return restore();
    const next = clampRound(v, min, max, decimals);
    dirty.current = false;
    setText(fmt(next));
    onCommit(next);
  };

  return (
    <span className="num">
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        value={text}
        spellCheck={false}
        onChange={(e) => {
          dirty.current = true;
          setText(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            restore();
          } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const typed = parse(text);
            const base = Number.isNaN(typed) ? value : typed;
            const delta = (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
            const next = clampRound(base + delta, min, max, decimals);
            dirty.current = false;
            setText(fmt(next));
            onCommit(next);
          }
        }}
      />
      {suffix && <small aria-hidden="true">{suffix}</small>}
    </span>
  );
}
