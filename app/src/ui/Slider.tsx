import { useId, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { NumberField, clampRound } from "./NumberField";

export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  decimals?: number;
  neutral: number;
  note?: string;
  suffix?: string;
  onChange: (value: number) => void;
  onCommit: (value: number) => void;
}

interface Drag { id: number; x: number; value: number; shift: boolean; width: number }

/**
 * Label, range input with a tick at `neutral`, typed value and an optional note.
 * Double-click resets to `neutral`; holding Shift while dragging moves at one
 * tenth the speed. `onChange` fires while dragging, `onCommit` on release.
 */
export function Slider({ label, value, min, max, step, decimals = 0, neutral, note, suffix, onChange, onCommit }: SliderProps) {
  const id = useId();
  const drag = useRef<Drag | null>(null);
  const live = useRef(value);
  live.current = drag.current ? live.current : value;

  const snap = (v: number) => {
    const stepped = Math.round((v - min) / step) * step + min;
    return clampRound(stepped, min, max, decimals);
  };
  const emit = (v: number) => {
    if (v === live.current) return;
    live.current = v;
    onChange(v);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLInputElement>) => {
    if (e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    e.preventDefault();
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    let start = value;
    if (!e.shiftKey) {
      start = snap(min + ((e.clientX - rect.left) / rect.width) * (max - min));
      emit(start);
    }
    drag.current = { id: e.pointerId, x: e.clientX, value: start, shift: e.shiftKey, width: rect.width };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLInputElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (e.shiftKey !== d.shift) {
      // Re-anchor so switching speed never jumps the value.
      drag.current = { ...d, x: e.clientX, value: live.current, shift: e.shiftKey };
      return;
    }
    const speed = d.shift ? 0.1 : 1;
    emit(snap(d.value + ((e.clientX - d.x) / d.width) * (max - min) * speed));
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLInputElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    onCommit(live.current);
  };

  const pos = (v: number) => (max > min ? ((Math.min(max, Math.max(min, v)) - min) / (max - min)) * 100 : 0);
  const tick = pos(neutral);
  const at = pos(value);
  const lo = Math.min(tick, at);
  const hi = Math.max(tick, at);

  return (
    <div className="sld">
      <label htmlFor={id}>{label}</label>
      <div className="trk">
        <i className="tick" style={{ left: `calc(7px + (100% - 14px) * ${tick / 100})` }} aria-hidden="true" />
        {hi > lo && (
          <i
            className="fill"
            style={{ left: `calc(7px + (100% - 14px) * ${lo / 100})`, width: `calc((100% - 14px) * ${(hi - lo) / 100})` }}
            aria-hidden="true"
          />
        )}
        <input
          id={id}
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={value}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onChange={(e) => {
            if (drag.current) return;
            emit(snap(Number(e.target.value)));
          }}
          onKeyUp={(e) => {
            if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(e.key)) {
              onCommit(live.current);
            }
          }}
          onDoubleClick={() => {
            drag.current = null;
            live.current = neutral;
            onChange(neutral);
            onCommit(neutral);
          }}
        />
      </div>
      <NumberField
        label={`${label} value`}
        value={value}
        min={min}
        max={max}
        step={step}
        decimals={decimals}
        suffix={suffix}
        onCommit={(v) => {
          live.current = v;
          onChange(v);
          onCommit(v);
        }}
      />
      {note && <small className="note">{note}</small>}
    </div>
  );
}
