import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Geometry } from "../api";
import { moveCorner } from "../lib/geometry";

export interface CornerEditorProps {
  scan: () => Promise<Blob>;
  scanKey: string;
  aspect: number;
  geometry: Geometry;
  onChange(g: Geometry): void;
  onCommit(g: Geometry): void;
}

const LABELS = ["Top left corner", "Top right corner", "Bottom right corner", "Bottom left corner"];

const KEY_STEPS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export default function CornerEditor({ scan, scanKey, aspect, geometry, onChange, onCommit }: CornerEditorProps) {
  const [url, setUrl] = useState<string | null>(null);
  const groupRef = useRef<SVGGElement>(null);
  const dragging = useRef<number | null>(null);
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

  const moveTo = (index: number, x: number, y: number): Geometry => {
    const g = latest.current;
    const next = { ...g, corners: moveCorner(g.corners, index, [x, y]) };
    latest.current = next;
    onChange(next);
    return next;
  };

  const toNormalized = (e: PointerEvent): [number, number] | null => {
    const ctm = groupRef.current?.getScreenCTM();
    if (!ctm) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return [p.x / aspect, p.y / 1];
  };

  const onPointerDown = (index: number) => (e: PointerEvent<SVGCircleElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragging.current = index;
  };

  const onPointerMove = (e: PointerEvent<SVGCircleElement>) => {
    if (dragging.current === null) return;
    const p = toNormalized(e);
    if (p) moveTo(dragging.current, p[0], p[1]);
  };

  const onPointerUp = (e: PointerEvent<SVGCircleElement>) => {
    if (dragging.current === null) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    dragging.current = null;
    onCommit(latest.current);
  };

  const onKeyDown = (index: number) => (e: KeyboardEvent<SVGCircleElement>) => {
    const dir = KEY_STEPS[e.key];
    if (!dir) return;
    e.preventDefault();
    const step = e.shiftKey ? 0.02 : 0.002;
    const [x, y] = latest.current.corners[index];
    onCommit(moveTo(index, x + dir[0] * step, y + dir[1] * step));
  };

  const points = geometry.corners.map(([x, y]) => `${x * aspect},${y}`).join(" ");
  // The viewBox is the bounding box of the rotated scan, so a quarter turn neither clips the scan
  // nor hides corner handles. Pointer positions go through the group's CTM, so they stay right.
  const quarter = geometry.rotation === 90 || geometry.rotation === 270;
  const viewBox = quarter ? `${(aspect - 1) / 2} ${(1 - aspect) / 2} 1 ${aspect}` : `0 0 ${aspect} 1`;

  return (
    <svg className="corner-editor" viewBox={viewBox} preserveAspectRatio="xMidYMid meet">
      <g ref={groupRef} transform={`rotate(${geometry.rotation} ${aspect / 2} 0.5)`}>
        {url && <image href={url} x={0} y={0} width={aspect} height={1} preserveAspectRatio="none" />}
        <polygon points={points} fill="none" stroke="#5ac8fa" strokeWidth={2} style={{ vectorEffect: "non-scaling-stroke" }} />
        {geometry.corners.map(([x, y], i) => (
          <circle
            key={i}
            className="corner-handle"
            role="slider"
            aria-label={LABELS[i]}
            aria-valuetext={`${x.toFixed(3)}, ${y.toFixed(3)}`}
            tabIndex={0}
            cx={x * aspect}
            cy={y}
            r={0.015}
            onPointerDown={onPointerDown(i)}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onKeyDown={onKeyDown(i)}
          />
        ))}
      </g>
    </svg>
  );
}
