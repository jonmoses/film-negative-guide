import { describe, it, expect } from "vitest";
import { levelOf, withLevel } from "./levels";

describe("levels", () => {
  it("shows round(-mean * 500)", () => {
    expect(levelOf([0, 0, 0])).toBe(0);
    expect(Object.is(levelOf([0, 0, 0]), -0)).toBe(false);
    expect(levelOf([-0.02, -0.02, -0.02])).toBe(10);
    expect(levelOf([0.2, 0.2, 0.2])).toBe(-100);
    expect(levelOf([0.05, 0, -0.05])).toBe(0);
  });

  it("+10 from zero lowers all three trims by 0.02", () => {
    expect(withLevel([0, 0, 0], 10)).toEqual([-0.02, -0.02, -0.02]);
  });

  it("moves all three by the same amount and stops at the first channel's limit", () => {
    expect(withLevel([0.19, 0, 0], -100)).toEqual([0.2, 0.01, 0.01]);
    expect(withLevel([-0.19, 0, 0.05], 100)).toEqual([-0.2, -0.01, 0.04]);
    expect(withLevel([0.01, 0, -0.01], 20)).toEqual([-0.03, -0.04, -0.05]);
  });

  it("zero keeps channel differences and centers the mean", () => {
    expect(withLevel([0.05, 0, -0.05], 0)).toEqual([0.05, 0, -0.05]);
    expect(withLevel([0.06, 0.03, 0], 0)).toEqual([0.03, 0, -0.03]);
  });
});
