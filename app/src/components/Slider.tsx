export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange(v: number): void;
  onCommit(v: number): void;
  leftHint?: string;
  rightHint?: string;
}

export default function Slider({ label, value, min, max, step, onChange, onCommit, leftHint, rightHint }: SliderProps) {
  const shown = step < 1 ? value.toFixed(1) : String(Math.round(value));
  const commit = (e: { currentTarget: HTMLInputElement }) => onCommit(Number(e.currentTarget.value));
  return (
    <div className="slider">
      <div className="slider-head">
        <span>{label}</span>
        <span className="slider-value">{shown}</span>
      </div>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.currentTarget.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onDoubleClick={() => {
          onChange(0);
          onCommit(0);
        }}
      />
      {(leftHint || rightHint) && (
        <div className="slider-hints">
          <span>{leftHint}</span>
          <span>{rightHint}</span>
        </div>
      )}
    </div>
  );
}
