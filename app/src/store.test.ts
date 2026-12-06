import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mockApi, resetMock } from "./api/mock";
import type { Adjust } from "./api";
import { useStore, initialState, type HistoryEntry } from "./store";

const adj = (exposure: number): Adjust => ({
  vividness: 0, exposure, brightness: 0, temperature: 0, tint: 0, black_trim: [0, 0, 0], white_trim: [0, 0, 0],
});
const entry = (label: string, from: number, to: number): HistoryEntry => ({
  label, detail: `${to}`, undo: { kind: "roll_adjust", adjust: adj(from) }, redo: { kind: "roll_adjust", adjust: adj(to) },
});

beforeEach(async () => {
  resetMock();
  const roll = await mockApi.getRoll("roll-1");
  useStore.setState({ ...initialState, roll, selectedFrameId: roll.frames[0].id });
});
afterEach(() => vi.restoreAllMocks());

describe("store history", () => {
  it("drops entries after the cursor on push, and undo applies the undo patch", async () => {
    const A = entry("A", 0, 1);
    const B = entry("B", 1, 2);
    const C = entry("C", 1, 3);
    const s = () => useStore.getState();
    s().pushHistory(A);
    s().pushHistory(B);
    await s().undo();
    s().pushHistory(C);
    expect(s().history.map((h) => h.label)).toEqual(["A", "C"]);
    expect(s().cursor).toBe(2);
    const spy = vi.spyOn(mockApi, "setRollAdjust");
    await s().undo();
    expect(spy).toHaveBeenCalledWith("roll-1", C.undo.kind === "roll_adjust" ? C.undo.adjust : null);
    expect(s().roll?.adjust.exposure).toBe(1);
    expect(s().cursor).toBe(1);
    await s().redo();
    expect(s().roll?.adjust.exposure).toBe(3);
    expect(s().cursor).toBe(2);
  });

  it("keeps the newest 100 entries", () => {
    for (let i = 0; i < 105; i++) useStore.getState().pushHistory(entry(`e${i}`, i, i + 1));
    const { history, cursor } = useStore.getState();
    expect(history).toHaveLength(100);
    expect(history[0].label).toBe("e5");
    expect(cursor).toBe(100);
  });

  it("opening another roll empties the history and the selection", async () => {
    useStore.getState().pushHistory(entry("A", 0, 1));
    useStore.getState().setSelectedIds(["f1", "f2"]);
    await useStore.getState().openRoll("roll-2");
    expect(useStore.getState().history).toEqual([]);
    expect(useStore.getState().cursor).toBe(0);
    expect(useStore.getState().selectedIds).toEqual([]);
  });

  it("setRoll with the same roll keeps the history", async () => {
    useStore.getState().pushHistory(entry("A", 0, 1));
    const roll = useStore.getState().roll!;
    useStore.getState().setRoll({ ...roll, name: "Renamed" });
    expect(useStore.getState().history).toHaveLength(1);
  });

  it("remembers whether Tuning is open", () => {
    useStore.getState().toggleTuning();
    expect(useStore.getState().tuningOpen).toBe(true);
    expect(localStorage.getItem("fng.section.color.Tuning")).toBe("open");
    useStore.getState().toggleTuning();
    expect(localStorage.getItem("fng.section.color.Tuning")).toBe("closed");
  });
});
