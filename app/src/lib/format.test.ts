import { describe, it, expect } from "vitest";
import { formatBytes, formatClock, formatEta, formatShutter, formatStage } from "./format";

describe("format", () => {
  it("formatEta", () => {
    expect(formatEta(14000)).toBe("about 14 seconds left");
    expect(formatEta(null)).toBe("Estimating…");
    expect(formatEta(200000)).toBe("about 3 minutes left");
    expect(formatEta(60000)).toBe("about 1 minute left");
    expect(formatEta(1500)).toBe("almost done");
  });

  it("formatBytes", () => {
    expect(formatBytes(1180000000)).toBe("1.18 GB");
    expect(formatBytes(988000000)).toBe("988 MB");
    expect(formatBytes(27400000)).toBe("27.4 MB");
  });

  it("formatClock", () => {
    expect(formatClock(7000)).toBe("0:07");
    expect(formatClock(760000)).toBe("12:40");
  });

  it("formatShutter", () => {
    expect(formatShutter(1 / 15)).toBe("1/15");
    expect(formatShutter(2)).toBe("2 s");
  });

  it("formatStage", () => {
    expect(formatStage("copying")).toBe("Copying");
    expect(formatStage("reading")).toBe("Reading scan");
    expect(formatStage("edges")).toBe("Finding edges");
    expect(formatStage("color")).toBe("Measuring color");
    expect(formatStage("writing")).toBe("Writing");
    expect(formatStage("done")).toBe("Done");
    expect(formatStage("failed")).toBe("Failed");
  });
});
