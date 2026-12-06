import type { Point } from "../api";

export type Corners = [Point, Point, Point, Point];

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function isConvex(corners: Corners): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = corners[i];
    const [bx, by] = corners[(i + 1) % 4];
    const [cx, cy] = corners[(i + 2) % 4];
    const cross = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (cross === 0) return false;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

export function moveCorner(corners: Corners, index: number, to: Point): Corners {
  const next = corners.map((c, i) => (i === index ? [clamp01(to[0]), clamp01(to[1])] : c)) as Corners;
  return isConvex(next) ? next : corners;
}

/** Corners in scan pixels, rounded to integers. */
export function toPixels(corners: Corners, width: number, height: number): Corners {
  return corners.map(([x, y]) => [Math.round(x * width), Math.round(y * height)]) as Corners;
}

/** Corners in scan pixels to normalized 0..1. */
export function fromPixels(corners: Corners, width: number, height: number): Corners {
  return corners.map(([x, y]) => [x / width, y / height]) as Corners;
}

/** Moves corner `index` by `dx`, `dy` scan pixels, clamped to the scan; a non-convex result leaves the corners as they were. */
export function nudge(corners: Corners, index: number, dx: number, dy: number, width: number, height: number): Corners {
  const [x, y] = corners[index];
  return moveCorner(corners, index, [x + dx / width, y + dy / height]);
}
