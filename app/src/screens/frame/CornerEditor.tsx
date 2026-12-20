import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from "react";
import type { Geometry, Point } from "../../api";
import { rootScale } from "../../lib/fit";
import { moveCorner } from "../../lib/geometry";
import { fitScale, scaleOf, scrollFor, toggleFit, type Vec, type Zoom } from "../../lib/zoom";
import { useWheel, wheelZoom } from "../../ui";

export interface CornerEditorProps {
  scan: () => Promise<Blob>;
  scanKey: string;
  aspect: number;
  geometry: Geometry;
  /** Index of the selected corner (0 TL, 1 TR, 2 BR, 3 BL), or null. */
  selected: number | null;
  onSelect(index: number | null): void;
  loupe: boolean;
  thirds: boolean;
  /** "fit" or a scale: screen pixels per pixel of the scan preview. */
  zoom: Zoom;
  /** A zoom asked for on the picture (wheel, pinch, double-click). */
  onZoom?: (zoom: Zoom) => void;
  /** The scale at which the preview fits the stage, whenever it changes. */
  onFit?: (fit: number) => void;
  /** Height of the scan preview in its own pixels. */
  unit: number;
  /** The scrolling stage the editor sits in, `PAD` px inside its padding. */
  stageRef: RefObject<HTMLDivElement | null>;
  onChange(g: Geometry): void;
  /** `before` is the geometry when the drag started. */
  onCommit(g: Geometry, before: Geometry): void;
}

const LABELS = ["Top left corner", "Top right corner", "Bottom right corner", "Bottom left corner"];
const LOUPE = 150;
const LOUPE_ZOOM = 4;
/** The stage's padding around the editor. */
export const PAD = 18;

const lerp = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

export default function CornerEditor({
  scan, scanKey, aspect, geometry, selected, onSelect, loupe, thirds, zoom, onZoom, onFit, unit, stageRef, onChange, onCommit,
}: CornerEditorProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [box, setBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const svgRef = useRef<SVGSVGElement>(null);
  const groupRef = useRef<SVGGElement>(null);
  const dragging = useRef<{ index: number; before: Geometry } | null>(null);
  const latest = useRef(geometry);
  latest.current = geometry;

  // The viewBox is the bounding box of the rotated scan, so a quarter turn neither clips the scan
  // nor hides corner handles. Pointer positions go through the group's CTM, so they stay right.
  const quarter = geometry.rotation === 90 || geometry.rotation === 270;
  const vb = quarter ? [(aspect - 1) / 2, (1 - aspect) / 2, 1, aspect] : [0, 0, aspect, 1];

  // Zoom. The picture is `vb` in preview pixels; Fit is pinned to the stage by CSS, other zooms
  // size the editor and scroll the stage so the point under the pointer (or the view's center) stays put.
  const [room, setRoom] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const fit = fitScale(room, [vb[2] * unit, vb[3] * unit]);
  const scale = zoom === "fit" ? null : scaleOf(zoom, fit) * unit;
  const zoomRef = useRef({ zoom, fit });
  zoomRef.current = { zoom, fit };
  const pending = useRef<{ p: Vec; a: Vec } | null>(null);
  const viewCenter = useRef<Vec | null>(null);
  const panning = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);

  useEffect(() => {
    if (room.w > 0 && room.h > 0) onFit?.(fit);
  }, [fit]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The picture point (0..1 of the viewBox) under a client position. */
  const pictureAt = (cx: number, cy: number): Vec | null => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) return null;
    const k = Math.min(r.width / vb[2], r.height / vb[3]);
    const ox = r.left + (r.width - vb[2] * k) / 2;
    const oy = r.top + (r.height - vb[3] * k) / 2;
    return [(cx - ox) / (vb[2] * k), (cy - oy) / (vb[3] * k)];
  };
  const trackCenter = () => {
    const st = stageRef.current;
    if (!st) return;
    const r = st.getBoundingClientRect();
    const k = rootScale();
    viewCenter.current = pictureAt(r.left + (st.clientWidth / 2) * k, r.top + (st.clientHeight / 2) * k) ?? viewCenter.current;
  };

  // A passive effect: the stage's ref is attached after this component's layout effects run.
  useEffect(() => {
    const st = stageRef.current;
    if (!st) return;
    const measure = () => {
      const w = Math.max(0, st.clientWidth - 2 * PAD);
      const h = Math.max(0, st.clientHeight - 2 * PAD);
      setRoom((b) => (b.w === w && b.h === h ? b : { w, h }));
    };
    measure();
    st.addEventListener("scroll", trackCenter);
    if (typeof ResizeObserver === "undefined") return () => st.removeEventListener("scroll", trackCenter);
    const ro = new ResizeObserver(measure);
    ro.observe(st);
    return () => {
      ro.disconnect();
      st.removeEventListener("scroll", trackCenter);
    };
  }, [stageRef]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const st = stageRef.current;
    if (!st) return;
    const c = viewCenter.current;
    const anchor = pending.current ?? (c ? { p: c, a: [st.clientWidth / 2, st.clientHeight / 2] as Vec } : null);
    pending.current = null;
    if (scale !== null && anchor) {
      st.scrollLeft = scrollFor(anchor.p[0], anchor.a[0], vb[2] * scale, PAD);
      st.scrollTop = scrollFor(anchor.p[1], anchor.a[1], vb[3] * scale, PAD);
    }
    trackCenter();
  }, [scale]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Zooms to `next` keeping the picture point under the client position put. */
  const zoomAt = (next: Zoom, cx: number, cy: number) => {
    const st = stageRef.current;
    if (next === zoomRef.current.zoom || !st) return;
    const p = pictureAt(cx, cy);
    const r = st.getBoundingClientRect();
    const k = rootScale();
    if (p) pending.current = { p, a: [(cx - r.left) / k, (cy - r.top) / k] };
    zoomRef.current = { ...zoomRef.current, zoom: next };
    onZoom?.(next);
  };

  useWheel(stageRef, (e) => {
    const { zoom: z, fit: f } = zoomRef.current;
    zoomAt(wheelZoom(e, z, f), e.clientX, e.clientY);
  });

  const isHandle = (t: EventTarget) => t instanceof Element && (t.classList.contains("corner-handle") || t.classList.contains("corner-hit"));
  const onPanDown = (e: PointerEvent<HTMLDivElement>) => {
    const st = stageRef.current;
    if (e.button !== 0 || zoom === "fit" || isHandle(e.target) || !st) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    panning.current = { id: e.pointerId, x: e.clientX, y: e.clientY, left: st.scrollLeft, top: st.scrollTop };
  };
  const onPanMove = (e: PointerEvent<HTMLDivElement>) => {
    const p = panning.current;
    const st = stageRef.current;
    if (!p || p.id !== e.pointerId || !st) return;
    // Pointer deltas are in screen pixels, scroll offsets in layout pixels.
    const k = rootScale();
    st.scrollLeft = p.left - (e.clientX - p.x) / k;
    st.scrollTop = p.top - (e.clientY - p.y) / k;
  };
  const onPanUp = (e: PointerEvent<HTMLDivElement>) => {
    if (panning.current?.id === e.pointerId) panning.current = null;
  };
  const onDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
    if (isHandle(e.target)) return;
    const { zoom: z, fit: f } = zoomRef.current;
    zoomAt(toggleFit(z, f), e.clientX, e.clientY);
  };

  useEffect(() => {
    let alive = true;
    let made: string | null = null;
    scan()
      .then((blob) => {
        if (!alive) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanKey]);

  // The editor's size on screen, for the loupe.
  useLayoutEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setBox((b) => (b.w === r.width && b.h === r.height ? b : { w: r.width, h: r.height }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [scale]);

  const toNormalized = (e: PointerEvent): Point | null => {
    const ctm = groupRef.current?.getScreenCTM?.();
    if (!ctm) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return [p.x / aspect, p.y];
  };

  const onPointerDown = (index: number) => (e: PointerEvent<SVGCircleElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragging.current = { index, before: latest.current };
    onSelect(index);
  };

  const onPointerMove = (e: PointerEvent<SVGCircleElement>) => {
    const d = dragging.current;
    if (!d) return;
    const p = toNormalized(e);
    if (!p) return;
    const g = latest.current;
    const next = { ...g, corners: moveCorner(g.corners, d.index, p) };
    latest.current = next;
    onChange(next);
  };

  const onPointerUp = (e: PointerEvent<SVGCircleElement>) => {
    const d = dragging.current;
    if (!d) return;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    dragging.current = null;
    if (latest.current !== d.before) onCommit(latest.current, d.before);
  };

  const c = geometry.corners;
  const pts = c.map(([x, y]) => [x * aspect, y] as Point);
  const quad = `M${pts.map((p) => `${p[0]} ${p[1]}`).join(" L")}Z`;
  const thirdsLines: [Point, Point][] = [];
  for (const t of [1 / 3, 2 / 3]) {
    thirdsLines.push([lerp(pts[0], pts[1], t), lerp(pts[3], pts[2], t)]);
    thirdsLines.push([lerp(pts[0], pts[3], t), lerp(pts[1], pts[2], t)]);
  }

  // Screen position (px inside the editor) of a point in the group's coordinates.
  const k = vb[2] > 0 && vb[3] > 0 ? Math.min(box.w / vb[2], box.h / vb[3]) : 0;
  const offX = (box.w - vb[2] * k) / 2;
  const offY = (box.h - vb[3] * k) / 2;
  const rad = (geometry.rotation * Math.PI) / 180;
  const toScreen = ([x, y]: Point): Point => {
    const dx = x - aspect / 2;
    const dy = y - 0.5;
    const rx = aspect / 2 + dx * Math.cos(rad) - dy * Math.sin(rad);
    const ry = 0.5 + dx * Math.sin(rad) + dy * Math.cos(rad);
    return [offX + (rx - vb[0]) * k, offY + (ry - vb[1]) * k];
  };

  let loupeEl = null;
  if (loupe && selected !== null && url && k > 0) {
    const p = toScreen(pts[selected]);
    const screenPts = pts.map(toScreen);
    const cx = screenPts.reduce((s, q) => s + q[0], 0) / 4;
    const cy = screenPts.reduce((s, q) => s + q[1], 0) / 4;
    const len = Math.hypot(cx - p[0], cy - p[1]) || 1;
    const reach = Math.min(LOUPE / 2 + 24, len);
    const left = p[0] + ((cx - p[0]) / len) * reach - LOUPE / 2;
    const top = p[1] + ((cy - p[1]) / len) * reach - LOUPE / 2;
    const w = aspect * k * LOUPE_ZOOM;
    const h = k * LOUPE_ZOOM;
    const ox = c[selected][0] * w;
    const oy = c[selected][1] * h;
    loupeEl = (
      <div className="loupe" aria-hidden="true" style={{ left, top, width: LOUPE, height: LOUPE }}>
        <img
          src={url}
          alt=""
          style={{
            width: w,
            height: h,
            left: LOUPE / 2 - ox,
            top: LOUPE / 2 - oy,
            transformOrigin: `${ox}px ${oy}px`,
            transform: `rotate(${geometry.rotation}deg)`,
          }}
        />
      </div>
    );
  }

  const style = scale === null ? undefined : { width: vb[2] * scale, height: vb[3] * scale };

  return (
    <div
      className={scale === null ? "fe fit" : "fe zoomed"}
      style={style}
      onPointerDown={onPanDown}
      onPointerMove={onPanMove}
      onPointerUp={onPanUp}
      onPointerCancel={onPanUp}
      onDoubleClick={onDoubleClick}
    >
      <svg ref={svgRef} className="corner-editor" viewBox={vb.join(" ")} preserveAspectRatio="xMidYMid meet">
        <g ref={groupRef} transform={`rotate(${geometry.rotation} ${aspect / 2} 0.5)`}>
          {url && <image href={url} x={0} y={0} width={aspect} height={1} preserveAspectRatio="none" />}
          <path className="fe-dim" d={`M0 0H${aspect}V1H0Z ${quad}`} fillRule="evenodd" />
          {thirds && (
            <g className="fe-thirds">
              {thirdsLines.map(([a, b], i) => (
                <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />
              ))}
            </g>
          )}
          <path className="fe-quad" d={quad} />
          {c.map(([x, y], i) => [
            <circle
              key={`h${i}`}
              className={i === selected ? "corner-handle on" : "corner-handle"}
              role="slider"
              aria-label={LABELS[i]}
              aria-valuetext={`${x.toFixed(3)}, ${y.toFixed(3)}`}
              tabIndex={0}
              cx={x * aspect}
              cy={y}
              r={k > 0 ? 7 / k : 0.012}
              onFocus={() => onSelect(i)}
              onPointerDown={onPointerDown(i)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            />,
            // A transparent ring over the handle: at least 28 by 28 CSS pixels to press, whatever the zoom.
            <circle
              key={`t${i}`}
              className="corner-hit"
              aria-hidden="true"
              cx={x * aspect}
              cy={y}
              r={k > 0 ? 14 / k : 0.024}
              onPointerDown={onPointerDown(i)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            />,
          ])}
        </g>
      </svg>
      {loupeEl}
    </div>
  );
}
