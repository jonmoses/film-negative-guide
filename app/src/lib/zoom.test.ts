import { describe, it, expect } from "vitest";
import {
  MAX_ZOOM, STEPS, clampZoom, fitScale, keptCenter, scrollFor, stepIn, stepOut, toggleFit, visibleRect, wheelFactor, zoomCenter,
  zoomLabel, type Vec,
} from "./zoom";

const stage = { w: 1200, h: 800 };
const size: Vec = [6000, 4000];
const fit = fitScale(stage, size); // 0.2

describe("zoom", () => {
  it("fit is the scale at which the picture fits", () => {
    expect(fit).toBeCloseTo(0.2);
    expect(fitScale({ w: 1000, h: 200 }, [100, 100])).toBe(2);
  });

  it("+ from Fit goes to the first step above the fit scale; − from there returns to Fit; − at Fit does nothing", () => {
    expect(stepIn("fit", fit)).toBe(0.25);
    expect(stepOut(0.25, fit)).toBe("fit");
    expect(stepOut("fit", fit)).toBe("fit");
    expect(stepIn("fit", 0.4)).toBe(0.5);
    expect(stepIn(0.5, 0.4)).toBe(0.67);
    expect(stepOut(0.67, 0.4)).toBe(0.5);
    expect(stepOut(0.5, 0.4)).toBe("fit");
    // Between steps: to the neighbors.
    expect(stepIn(1.2, fit)).toBe(1.5);
    expect(stepOut(1.2, fit)).toBe(1);
  });

  it("never goes past 800% or below Fit", () => {
    expect(stepIn(8, fit)).toBe(8);
    expect(stepIn(7, fit)).toBe(8);
    expect(clampZoom(20, fit)).toBe(MAX_ZOOM);
    expect(clampZoom(0.1, fit)).toBe("fit");
    expect(clampZoom(fit, fit)).toBe("fit");
    expect(clampZoom(3, 9)).toBe("fit");
    let z: ReturnType<typeof clampZoom> = "fit";
    for (let i = 0; i < 100; i++) z = clampZoom((z === "fit" ? fit : z) * wheelFactor(-1000), fit);
    expect(z).toBe(MAX_ZOOM);
  });

  it("steps through the listed percentages", () => {
    expect(STEPS.map((s) => Math.round(s * 100))).toEqual([25, 33, 50, 67, 100, 150, 200, 300, 400, 600, 800]);
  });

  it("a wheel step multiplies by 2^(-deltaY/300), clamped to 0.8..1.25", () => {
    expect(wheelFactor(-30)).toBeCloseTo(2 ** 0.1);
    expect(wheelFactor(30)).toBeCloseTo(2 ** -0.1);
    expect(wheelFactor(-1000)).toBe(1.25);
    expect(wheelFactor(1000)).toBe(0.8);
    expect(wheelFactor(-1, 1)).toBeCloseTo(2 ** (16 / 300));
  });

  it("Z toggles Fit and 100%", () => {
    expect(toggleFit("fit", fit)).toBe(1);
    expect(toggleFit(3, fit)).toBe("fit");
    expect(toggleFit("fit", 2)).toBe("fit");
  });

  it("labels Fit or a percent", () => {
    expect(zoomLabel("fit")).toBe("Fit");
    expect(zoomLabel(0.667)).toBe("67%");
  });

  it("keeps the rect inside 0..1", () => {
    for (const c of [[-1, -1], [2, 2], [0.5, 0.5], [0, 1]] as Vec[]) {
      for (const s of [fit, 0.3, 1, 8]) {
        const [x, y, w, h] = visibleRect(stage, size, s, c);
        expect(x).toBeGreaterThanOrEqual(0);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(x + w).toBeLessThanOrEqual(1 + 1e-9);
        expect(y + h).toBeLessThanOrEqual(1 + 1e-9);
      }
    }
    expect(keptCenter(stage, size, 1, [0, 0])).toEqual([0.1, 0.1]);
  });

  it("zooming about a point keeps the picture point under it (within one pixel)", () => {
    // Picture point under stage pixel `at` for a view at `scale` centered on `c`.
    const under = (scale: number, c: Vec, at: Vec): Vec => {
      const [x, y, w, h] = visibleRect(stage, size, scale, c);
      const pw = Math.min(stage.w, size[0] * scale);
      const ph = Math.min(stage.h, size[1] * scale);
      return [x + ((at[0] - (stage.w - pw) / 2) / pw) * w, y + ((at[1] - (stage.h - ph) / 2) / ph) * h];
    };
    const at: Vec = [900, 200];
    let c: Vec = [0.5, 0.5];
    let s = fit;
    const p0 = under(s, c, at);
    for (const next of [0.25, 0.6, 1, 3, 8, 2]) {
      c = zoomCenter(stage, size, s, next, c, at);
      s = next;
      const p = under(s, c, at);
      expect(Math.abs(p[0] - p0[0]) * size[0] * s).toBeLessThan(1);
      expect(Math.abs(p[1] - p0[1]) * size[1] * s).toBeLessThan(1);
    }
    // About the center (null) the center stays.
    expect(zoomCenter(stage, size, 1, 2, [0.4, 0.6], null)).toEqual([0.4, 0.6]);
  });

  it("scrollFor puts a picture point under the anchor", () => {
    expect(scrollFor(0.5, 300, 2000, 18)).toBe(18 + 1000 - 300);
    expect(scrollFor(0, 300, 2000, 18)).toBe(0);
  });
});
