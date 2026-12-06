import { useEffect } from "react";
import { useStore, type Screen } from "./store";
import Library from "./screens/Library";
import Import from "./screens/Import";
import FrameStep from "./screens/FrameStep";
import ColorStep from "./screens/ColorStep";
import ExportStep from "./screens/ExportStep";

const STEPS: Screen[] = ["frame", "color", "export"];

function ScreenView({ screen }: { screen: Screen }) {
  if (screen === "library") return <Library />;
  if (screen === "import") return <Import />;
  if (screen === "frame") return <FrameStep />;
  if (screen === "color") return <ColorStep />;
  return <ExportStep />;
}

/** The app root: the current screen under `data-light` ("white" on Frame, Color and Export when the white light is on). */
export function LightsOnApp() {
  const screen = useStore((s) => s.screen);
  const whiteLight = useStore((s) => s.whiteLight);
  const loadSettings = useStore((s) => s.loadSettings);
  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const light = whiteLight && STEPS.includes(screen) ? "white" : "safe";
  return (
    <div className="app-root" data-light={light}>
      <div className="titlebar" data-tauri-drag-region>Film Negative Guide</div>
      <div className="app-screen">
        <ScreenView screen={screen} />
      </div>
    </div>
  );
}

export default LightsOnApp;
