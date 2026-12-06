import type { ReactNode } from "react";
import { useStore } from "../store";

export type Step = "frame" | "color" | "export";

export interface TopBarProps {
  title: string;
  sub?: string;
  step?: Step;
  onStep?: (step: Step) => void;
  right?: ReactNode;
}

const STEPS: { step: Step; numeral: string; label: string }[] = [
  { step: "frame", numeral: "I", label: "Frame" },
  { step: "color", numeral: "II", label: "Color" },
  { step: "export", numeral: "III", label: "Export" },
];

export function TopBar({ title, sub, step, onStep, right }: TopBarProps) {
  const whiteLight = useStore((s) => s.whiteLight);
  const setWhiteLight = useStore((s) => s.setWhiteLight);

  return (
    <header className="top" data-tauri-drag-region>
      <span data-tauri-drag-region>
        <span className="ttl">{title}</span>
        {sub && <span className="sub">{sub}</span>}
      </span>
      {step !== undefined ? (
        <nav className="tabs" aria-label="Steps">
          {STEPS.map((s) => (
            <button
              key={s.step}
              type="button"
              aria-current={s.step === step ? "step" : undefined}
              onClick={() => onStep?.(s.step)}
            >
              <b aria-hidden="true">{s.numeral}</b>
              {s.label}
            </button>
          ))}
        </nav>
      ) : (
        <span className="spacer" data-tauri-drag-region />
      )}
      <button
        type="button"
        role="switch"
        className="lamp"
        aria-checked={whiteLight}
        onClick={() => setWhiteLight(!whiteLight)}
      >
        <i aria-hidden="true" />
        White light
      </button>
      {right}
    </header>
  );
}
