import { describe, it, expect } from "vitest";
import { isConvex, moveCorner } from "./geometry";
import type { Point } from "../api";

const square: [Point, Point, Point, Point] = [[0, 0], [1, 0], [1, 1], [0, 1]];

describe("geometry", () => {
  it("isConvex", () => {
    expect(isConvex(square)).toBe(true);
    expect(isConvex([[0, 0], [1, 0], [0.2, 0.2], [0, 1]])).toBe(false);
  });

  it("moveCorner clamps", () => {
    const out = moveCorner(square, 0, [-0.5, 0.2]);
    expect(out[0]).toEqual([0, 0.2]);
    expect(out.slice(1)).toEqual(square.slice(1));
  });

  it("moveCorner rejects a non-convex result", () => {
    expect(moveCorner(square, 0, [0.9, 0.9])).toEqual(square);
  });
});
