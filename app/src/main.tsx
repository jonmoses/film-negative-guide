import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "./styles/tokens.css";
import "./styles/base.css";
import { LightsOnApp } from "./App";
import { fitScale, setRootScale } from "./lib/fit";

const root = document.getElementById("root") as HTMLElement;

/** On a viewport smaller than the desktop layout (an iPad), draw the layout at its own size and
 * scale it down to fit; at 1180 by 760 and above nothing changes. */
function fit() {
  const s = fitScale(window.innerWidth, window.innerHeight);
  setRootScale(s);
  root.style.transform = s < 1 ? `scale(${s})` : "";
  root.style.transformOrigin = s < 1 ? "0 0" : "";
  root.style.width = s < 1 ? `${100 / s}%` : "";
  root.style.height = s < 1 ? `${100 / s}%` : "";
  // The scaled root still takes its unscaled size in layout; keep the page from scrolling to it.
  document.body.style.overflow = s < 1 ? "hidden" : "";
}
fit();
window.addEventListener("resize", fit);

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <LightsOnApp />
  </React.StrictMode>,
);
