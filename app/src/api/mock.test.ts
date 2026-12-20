import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockApi, resetMock, setMockUnlock } from "./mock";
import type { Adjust, Progress, Stage } from "./types";

const ZERO: Adjust = { vividness: 0, exposure: 0, brightness: 0, temperature: 0, tint: 0, black_trim: [0, 0, 0], white_trim: [0, 0, 0] };

describe("mockApi", () => {
  beforeEach(() => {
    resetMock();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("unlock: unlocked by default; purchase unlocks; restore finds nothing unless restorable", async () => {
    expect(await mockApi.getUnlock()).toEqual({ unlocked: true, price: null });
    setMockUnlock({ unlocked: false, price: "$19.99" });
    expect(await mockApi.restorePurchases()).toEqual({ unlocked: false, price: "$19.99" });
    expect(await mockApi.purchaseUnlock()).toEqual({ unlocked: true, price: "$19.99" });
    expect(await mockApi.getUnlock()).toEqual({ unlocked: true, price: "$19.99" });
    setMockUnlock({ unlocked: false, price: "$19.99" }, true);
    expect((await mockApi.restorePurchases()).unlocked).toBe(true);
    resetMock();
    expect((await mockApi.getUnlock()).unlocked).toBe(true);
  });

  it("starts with three rolls of 36, 11 and 14 frames", async () => {
    const rolls = await mockApi.listRolls();
    expect(rolls.map((r) => r.frame_count).sort((a, b) => a - b)).toEqual([11, 14, 36]);
    expect(rolls.some((r) => r.needs_review === 2)).toBe(true);
    expect(rolls.some((r) => r.pending === 3)).toBe(true);
    const roll = await mockApi.getRoll(rolls[0].id);
    expect(roll.frames[0].meta?.camera).toBeTruthy();
  });

  it("imports with one progress event per stage per frame, in order", async () => {
    const events: Progress[] = [];
    const run = mockApi.importFiles(["/a.raf", "/b.raf", "/c.raf"], { kind: "loose" }, (p) => events.push(p));
    await vi.runAllTimersAsync();
    const out = await run;
    expect(out.canceled).toBe(false);
    expect(out.new_frame_ids).toHaveLength(3);
    const order: Stage[] = ["copying", "reading", "edges", "color", "done"];
    for (const name of ["a.raf", "b.raf", "c.raf"]) {
      expect(events.filter((e) => e.file_name === name).map((e) => e.stage)).toEqual(order);
    }
    for (const e of events.filter((e) => e.stage === "copying")) {
      expect(e.roll_id).toBe("");
      expect(e.frame_id).toBeNull();
    }
    for (let i = 1; i < events.length; i++) expect(events[i].fraction).toBeGreaterThanOrEqual(events[i - 1].fraction);
    const last = events[events.length - 1];
    expect(last.done).toBe(last.total);
    expect(last.job).toBe("import");
    expect((await mockApi.getRoll("loose")).frames).toHaveLength(3);
  });

  it("cancels an import mid-run", async () => {
    const events: Progress[] = [];
    const run = mockApi.importFiles(["/a.raf", "/b.raf", "/c.raf"], { kind: "loose" }, (p) => events.push(p));
    await vi.advanceTimersByTimeAsync(70);
    expect(events.length).toBeGreaterThan(0);
    await mockApi.cancelJob("import");
    await vi.runAllTimersAsync();
    const out = await run;
    expect(out.canceled).toBe(true);
    expect(events.filter((e) => e.stage === "done").length).toBeLessThan(3);
  });

  it("resumes pending frames", async () => {
    const rolls = await mockApi.listRolls();
    const pending = rolls.find((r) => r.pending === 3)!;
    const events: Progress[] = [];
    const run = mockApi.processPending(pending.id, (p) => events.push(p));
    await vi.runAllTimersAsync();
    expect((await run).canceled).toBe(false);
    expect(events[events.length - 1].done).toBe(3);
    expect((await mockApi.listRolls()).find((r) => r.id === pending.id)!.pending).toBe(0);
  });

  it("exports with progress and honors cancel", async () => {
    const rolls = await mockApi.listRolls();
    const roll = await mockApi.getRoll(rolls[0].id);
    const preset = (await mockApi.getSettings()).export_presets[1];
    const ids = roll.frames.slice(0, 4).map((f) => f.id);
    const events: Progress[] = [];
    const run = mockApi.exportFrames(roll.id, ids, preset, null, false, (p) => events.push(p));
    await vi.advanceTimersByTimeAsync(30);
    await mockApi.cancelJob("export");
    await vi.runAllTimersAsync();
    const out = await run;
    expect(out.canceled).toBe(true);
    expect(out.files.length).toBeLessThan(4);
    expect(events.every((e) => e.job === "export")).toBe(true);
  });

  it("returns analysis with 256-bin histograms and clip shares", async () => {
    const roll = await mockApi.getRoll((await mockApi.listRolls())[0].id);
    const a = await mockApi.getAnalysis(roll.id, roll.frames[0].id);
    expect(a.hist.every((h) => h.length === 256)).toBe(true);
    expect(a.clip_low.some((v) => v > 0)).toBe(true);
    expect(a.clip_high.some((v) => v > 0)).toBe(true);
  });

  it("renders views as pictures of the asked rect and size, and thumbnails as JPEG blobs", async () => {
    const roll = await mockApi.getRoll((await mockApi.listRolls())[0].id);
    const f = roll.frames[0];
    for (const source of ["proxy", "full"] as const) {
      const view = await mockApi.renderView(roll.id, f.id, { source, rect: [0.25, 0.5, 0.1, 0.2], out_width: 300, out_height: 200, mode: "positive", clipping: false });
      expect(view.type).toBe("image/svg+xml");
      const text = await view.text();
      expect(text).toContain('width="300" height="200"');
      expect(text.includes('filter="url(#b)"')).toBe(source === "proxy");
    }
    expect((await mockApi.getThumbnail(roll.id, f.id, "scan")).type).toBe("image/jpeg");
  });

  it("stores the roll adjust", async () => {
    const id = (await mockApi.listRolls())[0].id;
    const a: Adjust = { ...ZERO, vividness: 1.5, exposure: 0.5, brightness: 10, temperature: -5, tint: 3, black_trim: [0.01, 0, 0] };
    await mockApi.setRollAdjust(id, a);
    expect((await mockApi.getRoll(id)).adjust).toEqual(a);
  });

  it("rejects a preset named like a built-in", async () => {
    await expect(
      mockApi.saveExportPreset({ name: "Social Media", builtin: false, format: "jpeg", bit_depth: 8, quality: 80, long_edge: null, naming: "{name}" }),
    ).rejects.toThrow("A built-in preset has that name");
  });

  it("setRollInfo stores the labels and refuses bad ones with the library's messages", async () => {
    vi.useRealTimers();
    const info = { name: " Harbor ", film_stock: "Ilford HP5 Plus", iso: 1600, shot_on: "2026-11-27", dev_notes: "Pushed two stops" };
    const roll = await mockApi.setRollInfo("roll-3", info);
    expect([roll.name, roll.iso, roll.shot_on, roll.dev_notes]).toEqual(["Harbor", 1600, "2026-11-27", "Pushed two stops"]);
    const s = (await mockApi.listRolls()).find((r) => r.id === "roll-3")!;
    expect([s.name, s.iso, s.shot_on, s.dev_notes]).toEqual(["Harbor", 1600, "2026-11-27", "Pushed two stops"]);
    await expect(mockApi.setRollInfo("roll-3", { ...info, name: "  " })).rejects.toThrow("Roll title is required");
    await expect(mockApi.setRollInfo("roll-3", { ...info, iso: 0 })).rejects.toThrow("ISO must be between 1 and 102400");
    await expect(mockApi.setRollInfo("roll-3", { ...info, shot_on: "tomorrow" })).rejects.toThrow("Date shot must be a date (YYYY-MM-DD)");
    await expect(mockApi.setRollInfo("roll-3", { ...info, shot_on: "2026-02-30" })).rejects.toThrow("Date shot must be a date (YYYY-MM-DD)");
    await expect(mockApi.setRollInfo("roll-3", { ...info, dev_notes: "n".repeat(4001) })).rejects.toThrow("Development notes can be at most 4000 characters");
    await expect(mockApi.setRollInfo("loose", info)).rejects.toThrow();
    expect((await mockApi.getRoll("roll-3")).name).toBe("Harbor");
  });
  it("auto-rotates every processed frame except manual ones, and refuses during an import", async () => {
    vi.useRealTimers();
    const before = await mockApi.getRoll("roll-1");
    expect(before.frames.filter((f) => f.geometry.orientation === "unsure").map((f) => f.id)).toEqual(["f5", "f10"]);
    await mockApi.setGeometry("roll-1", "f10", { ...before.frames[9].geometry, rotation: 90, orientation: "manual" });
    const roll = await mockApi.autoRotateRoll("roll-1");
    expect(roll.frames[9].geometry).toMatchObject({ rotation: 90, orientation: "manual" });
    expect(roll.frames[4].geometry.orientation).toBe("auto");
    expect(roll.frames[2].geometry.orientation).toBe("unsure");
    const run = mockApi.importFiles(["/a.raf"], { kind: "loose" }, () => {});
    await expect(mockApi.autoRotateRoll("roll-1")).rejects.toThrow("An import is already running");
    await run;
    await expect(mockApi.autoRotateRoll("roll-1")).resolves.toBeTruthy();
  });

  it("apply geometry to roll makes the targets manual; re-detect keeps rotation and orientation", async () => {
    vi.useRealTimers();
    const roll = await mockApi.applyGeometryToRoll("roll-1", "f1");
    expect(roll.frames.slice(1).every((f) => f.geometry.orientation === "manual")).toBe(true);
    await mockApi.setGeometry("roll-1", "f2", { ...roll.frames[1].geometry, rotation: 270 });
    const g = await mockApi.redetectFrame("roll-1", "f2");
    expect([g.rotation, g.orientation]).toEqual([270, "manual"]);
  });
});

describe("mockApi import sources", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lists the computer on a Mac and Files and Photos on iPad", () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 0 });
    expect(mockApi.importSources()).toEqual(["computer"]);
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 5 });
    expect(mockApi.importSources()).toEqual(["files", "photos"]);
  });

  it("saves to Photos only on iPad", async () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 0 });
    await expect(mockApi.saveToPhotos(["/a.jpg"])).rejects.toThrow("Save to Photos is only on iPad.");
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 5 });
    await expect(mockApi.saveToPhotos(["/a.jpg", "/b.jpg"])).resolves.toBe(2);
  });
});

