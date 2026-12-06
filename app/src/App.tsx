import { useEffect } from "react";
import { useStore, type Screen } from "./store";
import Library from "./screens/Library";
import Import from "./screens/Import";
import FrameStep from "./screens/FrameStep";
import ColorStep from "./screens/ColorStep";
import ExportStep from "./screens/ExportStep";

function ScreenView({ screen }: { screen: Screen }) {
  if (screen === "library") return <Library />;
  if (screen === "import") return <Import />;
  if (screen === "frame") return <FrameStep />;
  if (screen === "color") return <ColorStep />;
  return <ExportStep />;
}

/** The app root: the window's title bar above the current screen. */
export function LightsOnApp() {
  const screen = useStore((s) => s.screen);
  const loadSettings = useStore((s) => s.loadSettings);
  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  return (
    <div className="app-root">
      <div className="titlebar" data-tauri-drag-region>Film Negative Guide</div>
      <div className="app-screen">
        <ScreenView screen={screen} />
      </div>
    </div>
  );
}

export default LightsOnApp;
