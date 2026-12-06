import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { api } from "../../api";
import type { AdjustOverride, Id, Probe, ViewRequest } from "../../api";
import { latestOnly } from "../../lib/latest";

export type Zoom = "fit" | 0.5 | 1 | 2;
export type ViewMode = "positive" | "negative" | "split";

export interface ViewerProps {
  rollId: Id;
  frameId: Id;
  override?: AdjustOverride;
  /** Changes whenever the saved adjust or tuning changes, so the picture is requested again. */
  version?: string;
  zoom: Zoom;
  mode: ViewMode;
  clipping: boolean;
  grid: boolean;
  readout: boolean;
  /** Full-resolution size of the oriented frame, or null while unknown. */
  frameSize: [number, number] | null;
  onRenderMs?: (ms: number) => void;
}

type Rect = [number, number, number, number];

const DEBOUNCE_MS = 80;
const PROBE_MS = 60;
const MAX_OUT = 4096;
/** Stage width assumed before the stage has been measured. */
const FALLBACK_W = 1600;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const outSize = (v: number) => clamp(Math.round(v), 1, MAX_OUT);

/** The visible part of the frame at `zoom`, centered on `center` and kept inside the frame. */
function visibleRect(stage: { w: number; h: number }, size: [number, number], zoom: number, center: [number, number]): Rect {
  const w = Math.min(1, stage.w / (size[0] * zoom));
  const h = Math.min(1, stage.h / (size[1] * zoom));
  const x = clamp(center[0] - w / 2, 0, 1 - w);
  const y = clamp(center[1] - h / 2, 0, 1 - h);
  return [x, y, w, h];
}

interface Shot { url: string; source: "proxy" | "full" }

/** One image channel (positive or negative): debounced; a response is shown unless a newer one is on screen. */
function useView(
  rollId: Id, frameId: Id, view: ViewRequest | null, override: AdjustOverride | undefined, version: string,
  onMs?: (ms: number) => void,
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

  const request = useMemo(
    () =>
      latestOnly(
        async (n: number, r: Id, f: Id, v: ViewRequest, o: AdjustOverride | undefined) => {
          const t0 = performance.now();
          const blob = await api.renderView(r, f, v, o);
          return { n, r, f, blob, source: v.source, ms: performance.now() - t0 };
        },
        ({ n, r, f, blob, source, ms }) => {
          // latestOnly runs calls in order, so this is newer than what is on screen unless
          // a later one was already shown; a picture of another roll or frame is never shown.
          if (!alive.current || n < shownSeq.current) return;
          if (r !== current.current[0] || f !== current.current[1]) return;
          shownSeq.current = n;
          const url = URL.createObjectURL(blob);
          if (urlRef.current) URL.revokeObjectURL(urlRef.current);
          urlRef.current = url;
          setShot({ url, source });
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
    const t = setTimeout(() => request(n, rollId, frameId, view, override), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  return shot;
}

const pct = (v: number) => `${Math.round((v / 255) * 100)}%`;

export default function Viewer({ rollId, frameId, override, version = "", zoom, mode, clipping, grid, readout, frameSize, onRenderMs }: ViewerProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [center, setCenter] = useState<[number, number]>([0.5, 0.5]);
  const [split, setSplit] = useState(0.62);
  const [fullSeen, setFullSeen] = useState(false);
  const [probe, setProbe] = useState<{ p: Probe; left: number; top: number } | null>(null);
  const pan = useRef<{ id: number; x: number; y: number; center: [number, number] } | null>(null);
  const divider = useRef<number | null>(null);
  const lastProbe = useRef(0);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setStage((s) => (s.w === r.width && s.h === r.height ? s : { w: r.width, h: r.height }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    setCenter([0.5, 0.5]);
    setFullSeen(false);
    setProbe(null);
  }, [rollId, frameId]);
  useEffect(() => {
    if (zoom === "fit") setFullSeen(false);
  }, [zoom]);

  const size: [number, number] = frameSize && frameSize[0] > 0 && frameSize[1] > 0 ? frameSize : [3, 2];
  const aspect = size[0] / size[1];
  const box = stage.w > 0 && stage.h > 0 ? stage : { w: FALLBACK_W, h: Math.round(FALLBACK_W / aspect) };
  const dpr = typeof window !== "undefined" && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;

  // Fit: the frame contained in the stage. Zoom: the visible region at that scale.
  const k = Math.min(box.w / size[0], box.h / size[1]);
  const fitView = { source: "proxy" as const, rect: [0, 0, 1, 1] as Rect, out_width: outSize(size[0] * k * dpr), out_height: outSize(size[1] * k * dpr) };
  let zoomView: typeof fitView | { source: "full"; rect: Rect; out_width: number; out_height: number } | null = null;
  if (zoom !== "fit" && frameSize) {
    const rect = visibleRect(box, size, zoom, center);
    zoomView = { source: "full", rect, out_width: outSize(rect[2] * size[0] * zoom * dpr), out_height: outSize(rect[3] * size[1] * zoom * dpr) };
  }
  const geometry = zoomView ?? fitView;
  const wantsPositive = mode !== "negative";
  const wantsNegative = mode !== "positive";

  const positive = useView(
    rollId, frameId, wantsPositive ? { ...geometry, mode: "positive", clipping } : null, override, version, onRenderMs,
  );
  const negative = useView(
    rollId, frameId, wantsNegative ? { ...geometry, mode: "negative", clipping: false } : null, override, version,
    mode === "negative" ? onRenderMs : undefined,
  );
  // A proxy shown under the loading note while the first full response is on its way.
  const proxyUnder = useView(rollId, frameId, zoom !== "fit" && !fullSeen ? { ...fitView, mode: wantsPositive ? "positive" : "negative", clipping: false } : null, override, version);

  const main = wantsPositive ? positive : negative;
  const fullArrived = main?.source === "full";
  useEffect(() => {
    if (zoom !== "fit" && fullArrived) setFullSeen(true);
  }, [zoom, fullArrived]);
  const loading = zoom !== "fit" && !fullSeen;
  const shown = loading && main?.source !== "full" ? proxyUnder ?? main : main;

  // Placement of the picture inside the stage.
  const imgW = zoomView ? Math.min(box.w, size[0] * (zoom as number)) : size[0] * k;
  const imgH = zoomView ? Math.min(box.h, size[1] * (zoom as number)) : size[1] * k;
  const rect: Rect = zoomView ? zoomView.rect : [0, 0, 1, 1];

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || zoom === "fit") return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pan.current = { id: e.pointerId, x: e.clientX, y: e.clientY, center };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = divider.current;
    if (d !== null && d === e.pointerId) {
      const r = e.currentTarget.getBoundingClientRect();
      if (r.width > 0) setSplit(clamp((e.clientX - r.left) / r.width, 0, 1));
      return;
    }
    const p = pan.current;
    if (p && p.id === e.pointerId && zoom !== "fit") {
      const z = zoom as number;
      setCenter([
        clamp(p.center[0] - (e.clientX - p.x) / (size[0] * z), 0, 1),
        clamp(p.center[1] - (e.clientY - p.y) / (size[1] * z), 0, 1),
      ]);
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
    const left = e.clientX - r.left;
    const top = e.clientY - r.top;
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
    <div ref={stageRef} className={zoom === "fit" ? "cv-stage fit" : "cv-stage zoomed"}>
      <div
        className="cv-pic"
        style={{ width: imgW, height: imgH }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => setProbe(null)}
      >
        {shown && <img className="cv-img" src={shown.url} alt={wantsPositive ? "Positive" : "Negative"} draggable={false} />}
        {mode === "split" && negative && (!loading || negative.source === "full") && (
          <div className="cv-neg" style={{ clipPath: `inset(0 0 0 ${split * 100}%)` }}>
            <img className="cv-img" src={negative.url} alt="Negative" draggable={false} />
          </div>
        )}
        {mode === "split" && (
          <>
            <span className="cv-lbl l">AFTER</span>
            <span className="cv-lbl r">BEFORE</span>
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
        {loading && <div className="cv-loading" role="status">Loading full resolution…</div>}
      </div>
    </div>
  );
}
