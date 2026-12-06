import type { ButtonHTMLAttributes, ReactNode } from "react";

export function Toolbar({ children, label }: { children?: ReactNode; label?: string }) {
  return (
    <div className="bar" role="toolbar" aria-label={label}>
      {children}
    </div>
  );
}

export interface SegmentedOption<T extends string> { value: T; label: string }

export interface SegmentedProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}

/** A radio group drawn as joined buttons. */
export function Segmented<T extends string>({ options, value, onChange, label }: SegmentedProps<T>) {
  return (
    <span className="sg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            const i = options.findIndex((x) => x.value === value);
            const n = options[(i + (e.key === "ArrowRight" ? 1 : options.length - 1)) % options.length];
            onChange(n.value);
          }}
        >
          {o.label}
        </button>
      ))}
    </span>
  );
}

export interface ToggleButtonProps {
  pressed: boolean;
  onChange: (pressed: boolean) => void;
  hint?: string;
  children?: ReactNode;
  disabled?: boolean;
}

export function ToggleButton({ pressed, onChange, hint, children, disabled }: ToggleButtonProps) {
  return (
    <button type="button" className="tg" aria-pressed={pressed} disabled={disabled} onClick={() => onChange(!pressed)}>
      {children}
      {hint && <kbd aria-hidden="true">{hint}</kbd>}
    </button>
  );
}

export interface ToolButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> { hint?: string }

export function ToolButton({ hint, children, className, ...rest }: ToolButtonProps) {
  return (
    <button type="button" className={className ? `tool ${className}` : "tool"} {...rest}>
      {children}
      {hint && <kbd aria-hidden="true">{hint}</kbd>}
    </button>
  );
}
