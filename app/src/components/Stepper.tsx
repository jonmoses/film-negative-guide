import { useStore, type Screen } from "../store";

const STEPS: [Screen, string][] = [
  ["frame", "1 Frame"],
  ["color", "2 Color"],
  ["export", "3 Export"],
];

export default function Stepper() {
  const screen = useStore((s) => s.screen);
  const roll = useStore((s) => s.roll);
  const goTo = useStore((s) => s.goTo);
  return (
    <header className="topbar">
      <button onClick={() => goTo("library")}>Library</button>
      <span className="roll-name">{roll?.name}</span>
      <nav className="steps">
        {STEPS.map(([id, label]) => (
          <button key={id} aria-current={screen === id ? "step" : undefined} onClick={() => goTo(id)}>
            {label}
          </button>
        ))}
      </nav>
    </header>
  );
}
