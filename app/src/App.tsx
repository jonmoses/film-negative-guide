import { useEffect } from "react";
import { useStore, type Screen } from "./store";
import Library from "./screens/Library";
import Import from "./screens/Import";
import FrameStep from "./screens/FrameStep";
import ColorStep from "./screens/ColorStep";
import ExportStep from "./screens/ExportStep";
import { isIPad, isMac } from "./lib/platform";

function ScreenView({ screen }: { screen: Screen }) {
  if (screen === "library") return <Library />;
  if (screen === "import") return <Import />;
  if (screen === "frame") return <FrameStep />;
  if (screen === "color") return <ColorStep />;
  return <ExportStep />;
}

/** The app root: on macOS the window's own title bar (the native one is hidden behind the traffic
 * lights), then the current screen. Windows and Linux keep the native title bar. */
export function LightsOnApp() {
  const screen = useStore((s) => s.screen);
  const loadSettings = useStore((s) => s.loadSettings);
  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  return (
    <div className="app-root">
      {isMac() && !isIPad() && <div className="titlebar" data-tauri-drag-region><img className="titlebar-mark" src="/invertr-mark.png" alt="" width={16} height={16} />Invertr</div>}
      <div className="app-screen">
        <ScreenView screen={screen} />
      </div>
    </div>
  );
}

export default LightsOnApp;
