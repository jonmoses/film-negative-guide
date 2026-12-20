import { describe, expect, it } from "vitest";
import { fitScale } from "./fit";

describe("fitScale", () => {
  it("keeps 1 at or above 1180 by 760 and scales smaller viewports down", () => {
    expect(fitScale(1376, 1032)).toBe(1);
    expect(fitScale(1133, 744)).toBeCloseTo(0.959, 2);
    expect(fitScale(1180, 820)).toBe(1);
  });
});
