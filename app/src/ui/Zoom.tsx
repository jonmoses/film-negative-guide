import { useEffect, useRef, type RefObject } from "react";
import { rootScale } from "../lib/fit";
import { clampZoom, scaleOf, stepIn, stepOut, toggleFit, wheelFactor, zoomLabel, type Vec, type Zoom } from "../lib/zoom";

export interface ZoomControlsProps {
  zoom: Zoom;
  /** The scale at which the picture fits. */
  fit: number;
  onChange: (zoom: Zoom) => void;
  disabled?: boolean;
}

/** `−`, a read-only readout ("Fit" or a percent), `+`, then Fit and 100%. Steps are about the view's center. */
export function ZoomControls({ zoom, fit, onChange, disabled }: ZoomControlsProps) {
  const atMost = zoom !== "fit" && stepIn(zoom, fit) === zoom;
  return (
    <span className="zm" role="group" aria-label="Zoom">
      <span className="zm-step">
        <button type="button" aria-label="Zoom out" title="Zoom out (−)" disabled={disabled || zoom === "fit"} onClick={() => onChange(stepOut(zoom, fit))}>
          −
        </button>
        <output className="zm-val" aria-label="Zoom level" aria-live="off">{zoomLabel(zoom)}</output>
        <button type="button" aria-label="Zoom in" title="Zoom in (+)" disabled={disabled || atMost} onClick={() => onChange(stepIn(zoom, fit))}>
          +
        </button>
      </span>
      <span className="sg">
        <button type="button" aria-pressed={zoom === "fit"} disabled={disabled} onClick={() => onChange("fit")}>Fit</button>
        <button type="button" aria-pressed={zoom !== "fit" && Math.abs(zoom - 1) < 1e-6} disabled={disabled} onClick={() => onChange(clampZoom(1, fit))}>
          100%
        </button>
      </span>
    </span>
  );
}

/**
 * The zoom keys: `=`/`+` in, `-` out, `0` Fit, `1` 100%, `Z` Fit and 100% in turn.
 * Nothing happens while the fit scale is unknown (no picture measured yet).
 */
export function zoomKeys(get: () => { zoom: Zoom; fit: number | null }, set: (z: Zoom) => void): Record<string, () => void> {
  const with_ = (f: (zoom: Zoom, fit: number) => Zoom) => () => {
    const { zoom, fit } = get();
    if (fit !== null) set(f(zoom, fit));
  };
  const zin = with_(stepIn);
  return {
    "=": zin,
    "+": zin,
    "shift+=": zin,
    "shift++": zin,
    "-": with_(stepOut),
    "0": with_(() => "fit"),
    "1": with_((_, fit) => clampZoom(1, fit)),
    z: with_(toggleFit),
  };
}

/** The zoom a wheel event asks for (scroll, two-finger scroll, or pinch, which arrives with ctrlKey). */
export function wheelZoom(e: WheelEvent, zoom: Zoom, fit: number): Zoom {
  return clampZoom(scaleOf(zoom, fit) * wheelFactor(e.deltaY, e.deltaMode), fit);
}

/**
 * Calls `onWheel` with each wheel event over `ref`'s element and the pointer's position inside it.
 * The listener is not passive, so the page itself never scrolls or zooms.
 */
export function useWheel(ref: RefObject<HTMLElement | null>, onWheel: (e: WheelEvent, at: Vec) => void, deps: unknown[] = []): void {
  const fn = useRef(onWheel);
  fn.current = onWheel;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const listener = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const s = rootScale();
      fn.current(e, [(e.clientX - r.left) / s, (e.clientY - r.top) / s]);
    };
    el.addEventListener("wheel", listener, { passive: false });
    return () => el.removeEventListener("wheel", listener);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
