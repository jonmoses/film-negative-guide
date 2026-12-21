import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { api } from "../../api";
import type { AdjustOverride, Id, Probe, ViewRequest } from "../../api";
import { rootScale } from "../../lib/fit";
import { latestOnly } from "../../lib/latest";
import { PROXY_EDGE, clamp, keptCenter, scaleOf, toggleFit, visibleRect, zoomCenter, type Rect, type Vec, type Zoom } from "../../lib/zoom";
import { useWheel, wheelZoom } from "../../ui";

export type { Zoom } from "../../lib/zoom";
export type ViewMode = "positive" | "negative" | "split";

export interface ViewerProps {
  rollId: Id;
  frameId: Id;
  override?: AdjustOverride;
  /** Changes whenever the saved adjust or tuning changes, so the picture is requested again. */
  version?: string;
  /** "fit" or a scale: screen pixels per pixel of the full-resolution frame. */
  zoom: Zoom;
  /** A zoom asked for on the picture (wheel, pinch, double-click). */
  onZoom?: (zoom: Zoom) => void;
  /** The scale at which the frame fits the stage, whenever it changes. */
  onFit?: (fit: number) => void;
  /** Full quality: every view comes from the full-resolution decode instead of the proxy. */
  full?: boolean;
  /** "Load full quality" on the Soft preview chip. */
  onLoadFull?: () => void;
  mode: ViewMode;
  clipping: boolean;
  grid: boolean;
  readout: boolean;
  /** Full-resolution size of the oriented frame, or null while unknown. */
  frameSize: [number, number] | null;
  onRenderMs?: (ms: number) => void;
}

const PROBE_MS = 60;
const MAX_OUT = 4096;
/** Stage width assumed before the stage has been measured. */
const FALLBACK_W = 1600;

/** Output pixels for a region `w` x `h` screen pixels: at most MAX_OUT on the long edge, aspect kept. */
function outSize(w: number, h: number): [number, number] {
  const m = Math.min(1, MAX_OUT / Math.max(w, h, 1));
  return [clamp(Math.round(w * m), 1, MAX_OUT), clamp(Math.round(h * m), 1, MAX_OUT)];
}

interface Shot { url: string; source: "proxy" | "full"; rect: Rect; frameId: Id }

/** Runs `fn` once on the next animation frame, replacing any call not yet run. */
function nextFrame(fn: () => void): () => void {
  if (typeof requestAnimationFrame === "function") {
    const id = requestAnimationFrame(fn);
    return () => cancelAnimationFrame(id);
  }
  const t = setTimeout(fn, 16);
  return () => clearTimeout(t);
}

/**
 * One image channel. Requests are coalesced to at most one per animation frame and one in flight;
 * a response is shown unless a newer one is already on screen, and never for another roll or frame.
 */
function useView(
  rollId: Id, frameId: Id, view: ViewRequest | null, override: AdjustOverride | undefined, version: string,
  onMs?: (ms: number) => void,
  onError?: (source: "proxy" | "full", frameId: Id) => void,
): Shot | null {
  const [shot, setShot] = useState<Shot | null>(null);
  const seq = useRef(0);
  const shownSeq = useRef(0);
  const current = useRef<[Id, Id]>([rollId, frameId]);
  current.current = [rollId, frameId];
  const alive = useRef(true);
  const urlRef = useRef<string | null>(null);
  const onMsRef = useRef(onMs);
  onMsRef.current = onMs;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const request = useMemo(
    () =>
      latestOnly(
        async (n: number, r: Id, f: Id, v: ViewRequest, o: AdjustOverride | undefined) => {
          const t0 = performance.now();
          try {
            const blob = await api.renderView(r, f, v, o);
            return { n, r, f, v, blob, ms: performance.now() - t0 };
          } catch {
            return { n, r, f, v, blob: null, ms: 0 };
          }
        },
        ({ n, r, f, v, blob, ms }) => {
          if (!alive.current || r !== current.current[0] || f !== current.current[1]) return;
          if (!blob) {
            onErrorRef.current?.(v.source, f);
            return;
          }
          // latestOnly runs calls in order, so this is newer than what is on screen unless
          // a later one was already shown.
          if (n < shownSeq.current) return;
          shownSeq.current = n;
          const url = URL.createObjectURL(blob);
          if (urlRef.current) URL.revokeObjectURL(urlRef.current);
          urlRef.current = url;
          setShot({ url, source: v.source, rect: v.rect, frameId: f });
          onMsRef.current?.(Math.round(ms));
        },
      ),
    [],
  );

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    };
  }, []);

  const key = view ? JSON.stringify([rollId, frameId, view, override ?? null, version]) : null;
  useEffect(() => {
    if (!view) return;
    const n = ++seq.current;
    return nextFrame(() => request(n, rollId, frameId, view, override));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  return shot;
}

/** Where a picture rendered for `shot` sits inside the box showing `rect`: it follows zoom and pan at once. */
function placed(shot: Rect, rect: Rect): CSSProperties {
  const pc = (v: number) => `${v * 100}%`;
  return {
    left: pc((shot[0] - rect[0]) / rect[2]),
    top: pc((shot[1] - rect[1]) / rect[3]),
    width: pc(shot[2] / rect[2]),
    height: pc(shot[3] / rect[3]),
  };
}

const pct = (v: number) => `${Math.round((v / 255) * 100)}%`;

export default function Viewer({
  rollId, frameId, override, version = "", zoom, onZoom, onFit, full = false, onLoadFull, mode, clipping, grid, readout, frameSize,
  onRenderMs,
}: ViewerProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [center, setCenter] = useState<Vec>([0.5, 0.5]);
  const [split, setSplit] = useState(0.62);
  const [failedFor, setFailedFor] = useState<Id | null>(null);
  const [probe, setProbe] = useState<{ p: Probe; left: number; top: number } | null>(null);
  const pan = useRef<{ id: number; x: number; y: number; center: Vec } | null>(null);
  const divider = useRef<number | null>(null);
  const lastProbe = useRef(0);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      // The stage in layout pixels: client rects are scaled with the root.
      const r = el.getBoundingClientRect();
      const k = rootScale();
      const w = r.width / k;
      const h = r.height / k;
      setStage((s) => (s.w === w && s.h === h ? s : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    setCenter([0.5, 0.5]);
    setProbe(null);
  }, [rollId, frameId]);
  useEffect(() => {
    if (!full) setFailedFor(null);
  }, [full]);

  const size: Vec = frameSize && frameSize[0] > 0 && frameSize[1] > 0 ? frameSize : [3, 2];
  const aspect = size[0] / size[1];
  const box = stage.w > 0 && stage.h > 0 ? stage : { w: FALLBACK_W, h: Math.round(FALLBACK_W / aspect) };
  const dpr = typeof window !== "undefined" && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;

  const fit = Math.min(box.w / size[0], box.h / size[1]);
  const zoomed = zoom !== "fit" && !!frameSize;
  const scale = zoomed ? scaleOf(zoom, fit) : fit;
  useEffect(() => {
    if (frameSize) onFit?.(fit);
  }, [fit, !!frameSize]); // eslint-disable-line react-hooks/exhaustive-deps

  // The latest zoom and center, for wheel events that arrive before the next render.
  const live = useRef({ zoom, center, fit, box, size });
  live.current = { zoom, center, fit, box, size };

  const rect: Rect = zoomed ? visibleRect(box, size, scale, center) : [0, 0, 1, 1];
  const imgW = Math.min(box.w, size[0] * scale);
  const imgH = Math.min(box.h, size[1] * scale);
  const [outW, outH] = outSize(rect[2] * size[0] * scale * dpr, rect[3] * size[1] * scale * dpr);

  const failed = full && failedFor === frameId;
  const useFull = full && !failed;
  const geometry = { source: (useFull ? "full" : "proxy") as "full" | "proxy", rect, out_width: outW, out_height: outH };
  const wantsPositive = mode !== "negative";
  const wantsNegative = mode !== "positive";
  const onError = (source: "proxy" | "full", f: Id) => {
    if (source === "full") setFailedFor(f);
  };

  const positive = useView(
    rollId, frameId, wantsPositive ? { ...geometry, mode: "positive", clipping } : null, override, version, onRenderMs, onError,
  );
  const negative = useView(
    rollId, frameId, wantsNegative ? { ...geometry, mode: "negative", clipping: false } : null, override, version,
    mode === "negative" ? onRenderMs : undefined, onError,
  );
  const main = wantsPositive ? positive : negative;
  const fullReady = !!main && main.source === "full" && main.frameId === frameId;
  const loadingFull = useFull && !!frameSize && !fullReady;
  // The fast view kept on screen while the first full render of this frame is on its way.
  const fast = useView(
    rollId, frameId,
    loadingFull ? { ...geometry, source: "proxy", mode: wantsPositive ? "positive" : "negative", clipping: wantsPositive && clipping } : null,
    override, version,
  );
  const shown = loadingFull && fast && fast.frameId === frameId ? fast : main;

  // Fast mode shown larger than the proxy's own pixels.
  const proxyScale = Math.min(1, PROXY_EDGE / Math.max(size[0], size[1]));
  const soft = !full && !!frameSize && scale > proxyScale * 1.01;

  const setZoomAt = (next: Zoom, at: Vec | null) => {
    const l = live.current;
    if (next === l.zoom) return;
    const from = scaleOf(l.zoom, l.fit);
    const to = scaleOf(next, l.fit);
    const c = next === "fit" ? ([0.5, 0.5] as Vec) : zoomCenter(l.box, l.size, from, to, l.center, at);
    live.current = { ...l, zoom: next, center: c };
    setCenter(c);
    onZoom?.(next);
  };

  useWheel(stageRef, (e, at) => {
    const l = live.current;
    if (!frameSize) return;
    setZoomAt(wheelZoom(e, l.zoom, l.fit), at);
  });

  const stageAt = (e: { clientX: number; clientY: number }): Vec => {
    const r = stageRef.current?.getBoundingClientRect();
    const k = rootScale();
    return r ? [(e.clientX - r.left) / k, (e.clientY - r.top) / k] : [box.w / 2, box.h / 2];
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !zoomed) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pan.current = { id: e.pointerId, x: e.clientX, y: e.clientY, center: keptCenter(box, size, scale, center) };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = divider.current;
    if (d !== null && d === e.pointerId) {
      const r = e.currentTarget.getBoundingClientRect();
      if (r.width > 0) setSplit(clamp((e.clientX - r.left) / r.width, 0, 1));
      return;
    }
    const p = pan.current;
    if (p && p.id === e.pointerId && zoomed) {
      // Pointer deltas are in screen pixels; the picture is laid out in layout pixels.
      const k = rootScale();
      setCenter(keptCenter(box, size, scale, [
        p.center[0] - (e.clientX - p.x) / k / (size[0] * scale),
        p.center[1] - (e.clientY - p.y) / k / (size[1] * scale),
      ]));
      return;
    }
    if (!readout) return;
    const now = performance.now();
    if (now - lastProbe.current < PROBE_MS) return;
    lastProbe.current = now;
    const r = e.currentTarget.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    const u = (e.clientX - r.left) / r.width;
    const v = (e.clientY - r.top) / r.height;
    if (u < 0 || u > 1 || v < 0 || v > 1) return;
    const x = rect[0] + u * rect[2];
    const y = rect[1] + v * rect[3];
    const left = (e.clientX - r.left) / rootScale();
    const top = (e.clientY - r.top) / rootScale();
    api
      .probePixel(rollId, frameId, x, y, override)
      .then((p) => setProbe({ p, left, top }))
      .catch(() => {});
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pan.current?.id === e.pointerId) pan.current = null;
    if (divider.current === e.pointerId) divider.current = null;
  };

  return (
    <div ref={stageRef} className={zoomed ? "cv-stage zoomed" : "cv-stage fit"}>
      <div
        className="cv-pic"
        style={{ width: imgW, height: imgH }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => setProbe(null)}
        onDoubleClick={(e) => {
          if ((e.target as Element).closest?.(".cv-split") || !frameSize) return;
          setZoomAt(toggleFit(live.current.zoom, live.current.fit), stageAt(e));
        }}
      >
        <div className="cv-imgs">
          {shown && (
            <img className="cv-img" src={shown.url} alt={wantsPositive ? "Positive" : "Negative"} draggable={false} style={placed(shown.rect, rect)} />
          )}
          {mode === "split" && negative && (
            <div className="cv-neg" style={{ clipPath: `inset(0 0 0 ${split * 100}%)` }}>
              <img className="cv-img" src={negative.url} alt="Negative" draggable={false} style={placed(negative.rect, rect)} />
            </div>
          )}
        </div>
        {mode === "split" && (
          <>
            <span className="cv-lbl l">After</span>
            <span className="cv-lbl r">Before</span>
            <i
              className="cv-split"
              role="separator"
              aria-label="Before and after divider"
              aria-orientation="vertical"
              aria-valuenow={Math.round(split * 100)}
              style={{ left: `${split * 100}%` }}
              onPointerDown={(e) => {
                e.stopPropagation();
                (e.currentTarget.parentElement as HTMLElement | null)?.setPointerCapture?.(e.pointerId);
                divider.current = e.pointerId;
              }}
            />
          </>
        )}
        {grid && (
          <svg className="cv-grid" viewBox="0 0 3 3" preserveAspectRatio="none" aria-hidden="true">
            <line x1="1" y1="0" x2="1" y2="3" />
            <line x1="2" y1="0" x2="2" y2="3" />
            <line x1="0" y1="1" x2="3" y2="1" />
            <line x1="0" y1="2" x2="3" y2="2" />
          </svg>
        )}
        {readout && probe && (
          <>
            <i className="cv-probe" style={{ left: probe.left, top: probe.top }} aria-hidden="true" />
            <div className="cv-tip" role="tooltip" style={{ left: probe.left + 16, top: probe.top + 16 }}>
              <span className="dim">{`x ${probe.p.x}  y ${probe.p.y}`}</span>
              <br />
              <span className="cr">R {probe.p.positive[0]}</span> <span className="cg">G {probe.p.positive[1]}</span>{" "}
              <span className="cb">B {probe.p.positive[2]}</span>{" "}
              <span className="dim">{probe.p.positive.map(pct).join(" ")}</span>
              <br />
              <span className="dim">negative</span> {probe.p.negative.map((v) => v.toFixed(2)).join(" ")}
            </div>
          </>
        )}
      </div>
      {loadingFull && <div className="cv-chip" role="status">Loading full quality…</div>}
      {failed && <div className="cv-chip" role="status">Full quality is not available for this frame</div>}
      {soft && (
        <div className="cv-soft" role="status">
          <span>Soft preview</span>
          <button type="button" onClick={() => onLoadFull?.()}>Load full quality</button>
        </div>
      )}
    </div>
  );
}
