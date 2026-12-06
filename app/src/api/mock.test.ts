import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockApi, resetMock } from "./mock";
import type { Adjust } from "./types";

describe("mockApi", () => {
  beforeEach(() => resetMock());

  it("starts with one roll of three frames", async () => {
    const rolls = await mockApi.listRolls();
    expect(rolls).toHaveLength(1);
    expect(rolls[0].frame_count).toBe(3);
  });

  it("imports loose frames with progress", async () => {
    const cb = vi.fn();
    const out = await mockApi.importFiles(["/a.raf", "/b.raf"], { kind: "loose" }, cb);
    expect(cb).toHaveBeenCalledTimes(2);
    expect(out.skipped).toEqual([]);
    expect((await mockApi.getRoll("loose")).frames).toHaveLength(2);
  });

  it("stores the roll adjust", async () => {
    const a: Adjust = { vividness: 1.5, brightness: 10, temperature: -5, tint: 3 };
    await mockApi.setRollAdjust("roll-1", a);
    expect((await mockApi.getRoll("roll-1")).adjust).toEqual(a);
  });

  it("rejects a preset named like a built-in", async () => {
    await expect(
      mockApi.saveExportPreset({ name: "Social Media", builtin: false, format: "jpeg", bit_depth: 8, quality: 80, long_edge: null }),
    ).rejects.toThrow("A built-in preset has that name");
  });
});
