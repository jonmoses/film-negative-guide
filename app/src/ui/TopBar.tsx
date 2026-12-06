import type { ReactNode } from "react";

export type Step = "frame" | "color" | "export";

export interface TopBarProps {
  title: string;
  sub?: string;
  step?: Step;
  onStep?: (step: Step) => void;
  right?: ReactNode;
}

const STEPS: { step: Step; label: string }[] = [
  { step: "frame", label: "Frame" },
  { step: "color", label: "Color" },
  { step: "export", label: "Export" },
];

/** Roll name and details, the step switch (the current step is a lit red key) and `right`. */
export function TopBar({ title, sub, step, onStep, right }: TopBarProps) {
  return (
    <header className="top" data-tauri-drag-region>
      <span data-tauri-drag-region>
        <span className="ttl">{title}</span>
        {sub && <span className="sub">{sub}</span>}
      </span>
      {step !== undefined && (
        <nav className="tabs" aria-label="Steps">
          {STEPS.map((s) => (
            <button
              key={s.step}
              type="button"
              aria-current={s.step === step ? "step" : undefined}
              onClick={() => onStep?.(s.step)}
            >
              {s.label}
            </button>
          ))}
        </nav>
      )}
      <span className="spacer" data-tauri-drag-region />
      {right}
    </header>
  );
}
