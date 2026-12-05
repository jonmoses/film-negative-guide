import { useEffect } from "react";
import { useStore } from "./store";
import Library from "./screens/Library";
import Import from "./screens/Import";
import FrameStep from "./screens/FrameStep";
import Stepper from "./components/Stepper";
import "./app.css";

export default function App() {
  const screen = useStore((s) => s.screen);
  const loadSettings = useStore((s) => s.loadSettings);
  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  if (screen === "library") return <Library />;
  if (screen === "import") return <Import />;
  if (screen === "frame") return <FrameStep />;
  return (
    <div className="app">
      <Stepper />
      <div data-testid="step-placeholder" />
    </div>
  );
}
