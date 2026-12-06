import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import type { Geometry, Point } from "../../api";
import { moveCorner } from "../../lib/geometry";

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
  /** Pixels per scan height; null fits the editor to its container. */
  scale: number | null;
  onChange(g: Geometry): void;
  /** `before` is the geometry when the drag started. */
  onCommit(g: Geometry, before: Geometry): void;
}

const LABELS = ["Top left corner", "Top right corner", "Bottom right corner", "Bottom left corner"];
const LOUPE = 150;
const LOUPE_ZOOM = 4;

const lerp = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

export default function CornerEditor({
  scan, scanKey, aspect, geometry, selected, onSelect, loupe, thirds, scale, onChange, onCommit,
}: CornerEditorProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [box, setBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const svgRef = useRef<SVGSVGElement>(null);
  const groupRef = useRef<SVGGElement>(null);
  const dragging = useRef<{ index: number; before: Geometry } | null>(null);
  const latest = useRef(geometry);
  latest.current = geometry;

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
  // The viewBox is the bounding box of the rotated scan, so a quarter turn neither clips the scan
  // nor hides corner handles. Pointer positions go through the group's CTM, so they stay right.
  const quarter = geometry.rotation === 90 || geometry.rotation === 270;
  const vb = quarter ? [(aspect - 1) / 2, (1 - aspect) / 2, 1, aspect] : [0, 0, aspect, 1];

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
    <div className={scale === null ? "fe fit" : "fe"} style={style}>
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
          {c.map(([x, y], i) => (
            <circle
              key={i}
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
            />
          ))}
        </g>
      </svg>
      {loupeEl}
    </div>
  );
}
