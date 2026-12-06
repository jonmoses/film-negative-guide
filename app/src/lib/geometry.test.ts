import { describe, it, expect } from "vitest";
import { fromPixels, isConvex, moveCorner, nudge, toPixels } from "./geometry";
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

describe("pixels", () => {
  const quad: [Point, Point, Point, Point] = [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]];

  it("toPixels rounds to integer scan pixels", () => {
    expect(toPixels(quad, 7728, 5152)).toEqual([[773, 515], [6955, 515], [6955, 4637], [773, 4637]]);
  });

  it("fromPixels normalizes", () => {
    const out = fromPixels([[1200, 500], [6000, 500], [6000, 4000], [1200, 4000]], 7728, 5152);
    expect(out[0][0]).toBe(1200 / 7728);
    expect(out[2][1]).toBe(4000 / 5152);
  });

  it("nudge moves a corner by scan pixels", () => {
    const out = nudge(quad, 0, 10, -1, 7728, 5152);
    expect(out[0][0]).toBeCloseTo(0.1 + 10 / 7728, 12);
    expect(out[0][1]).toBeCloseTo(0.1 - 1 / 5152, 12);
    expect(out.slice(1)).toEqual(quad.slice(1));
  });

  it("nudge does not move a corner outside 0..1", () => {
    const edge: [Point, Point, Point, Point] = [[0, 0], [1, 0], [1, 1], [0, 1]];
    expect(nudge(edge, 0, -10, -10, 7728, 5152)[0]).toEqual([0, 0]);
    expect(nudge(edge, 2, 10, 10, 7728, 5152)[2]).toEqual([1, 1]);
    const near: [Point, Point, Point, Point] = [[0.0005, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]];
    expect(nudge(near, 0, -10, 0, 7728, 5152)[0]).toEqual([0, 0.1]);
  });
});
