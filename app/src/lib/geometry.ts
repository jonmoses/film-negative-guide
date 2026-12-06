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
