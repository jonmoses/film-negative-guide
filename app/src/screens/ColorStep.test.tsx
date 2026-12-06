import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { mockApi, resetMock } from "../api/mock";
import type { Adjust, AdjustOverride } from "../api";
import { useStore, initialState } from "../store";
import ColorStep from "./ColorStep";

beforeEach(async () => {
  resetMock();
  const roll = await mockApi.getRoll("roll-1");
  useStore.setState({ ...initialState, screen: "color", roll, selectedFrameId: "f1" });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const slider = (name: string) => screen.getByRole("slider", { name });
const change = (name: string, value: number) => fireEvent.change(slider(name), { target: { value: String(value) } });
const commit = (name: string) => fireEvent.keyUp(slider(name), { key: "ArrowRight" });
const zero: Adjust = { vividness: 0, exposure: 0, brightness: 0, temperature: 0, tint: 0, black_trim: [0, 0, 0], white_trim: [0, 0, 0] };

describe("ColorStep", () => {
  it("starts on Whole roll and saves roll adjustments on commit", async () => {
    const spy = vi.spyOn(mockApi, "setRollAdjust");
    render(<ColorStep />);
    expect(screen.getByRole("button", { name: "Whole roll" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "This frame" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Roll adjustments")).toBeInTheDocument();
    expect(screen.getByText("These apply to every frame on the roll. Set them first.")).toBeInTheDocument();
    change("Vividness", 3);
    commit("Vividness");
    await waitFor(() => expect(spy).toHaveBeenCalledWith("roll-1", { ...zero, vividness: 3 }));
    expect(useStore.getState().roll?.adjust.vividness).toBe(3);
  });

  it("previews with an override while dragging, without saving", async () => {
    const save = vi.spyOn(mockApi, "setRollAdjust");
    const preview = vi.spyOn(mockApi, "renderPreview");
    render(<ColorStep />);
    change("Vividness", 3);
    await waitFor(() => {
      const hit = preview.mock.calls.find(
        (c) => c[2] === 1600 && (c[3] as AdjustOverride | undefined)?.roll_adjust?.vividness === 3,
      );
      expect(hit).toBeDefined();
      expect(hit![0]).toBe("roll-1");
      expect(hit![1]).toBe("f1");
      expect(hit![3]).toEqual({ roll_adjust: { ...zero, vividness: 3 } });
    });
    expect(save).not.toHaveBeenCalled();
  });

  it("saves frame adjustments in This frame mode", async () => {
    const spy = vi.spyOn(mockApi, "setFrameAdjust");
    const rollSpy = vi.spyOn(mockApi, "setRollAdjust");
    render(<ColorStep />);
    click("This frame");
    expect(screen.getByText("Frame adjustments")).toBeInTheDocument();
    expect(screen.getByText("Offsets for this frame, added to the roll's settings.")).toBeInTheDocument();
    change("Temperature", 10);
    commit("Temperature");
    await waitFor(() => expect(spy).toHaveBeenCalledWith("roll-1", "f1", { ...zero, temperature: 10 }));
    expect(rollSpy).not.toHaveBeenCalled();
    const roll = useStore.getState().roll!;
    expect(roll.adjust).toEqual(zero);
    expect(roll.frames[0].adjust.temperature).toBe(10);
  });

  it("resets the roll", async () => {
    useStore.setState((s) => ({ roll: { ...s.roll!, adjust: { ...zero, vividness: 2, brightness: 5, temperature: -3, tint: 1 } } }));
    const spy = vi.spyOn(mockApi, "setRollAdjust");
    render(<ColorStep />);
    click("Reset roll");
    await waitFor(() => expect(spy).toHaveBeenCalledWith("roll-1", zero));
    expect(useStore.getState().roll?.adjust).toEqual(zero);
  });

  it("copies and pastes frame adjustments", async () => {
    const f1: Adjust = { ...zero, vividness: 1.5, brightness: 4, temperature: -6, tint: 2 };
    useStore.setState((s) => ({
      roll: { ...s.roll!, frames: s.roll!.frames.map((f) => (f.id === "f1" ? { ...f, adjust: f1 } : f)) },
    }));
    const spy = vi.spyOn(mockApi, "setFrameAdjust");
    render(<ColorStep />);
    click("This frame");
    expect(screen.getByRole("button", { name: "Paste adjustments" })).toBeDisabled();
    click("Copy adjustments");
    expect(useStore.getState().clipboard).toEqual(f1);
    fireEvent.click(screen.getByRole("button", { name: "_DSF0002.RAF" }));
    expect(useStore.getState().selectedFrameId).toBe("f2");
    click("Paste adjustments");
    await waitFor(() => expect(spy).toHaveBeenCalledWith("roll-1", "f2", f1));
    expect(useStore.getState().roll?.frames[1].adjust).toEqual(f1);
  });

  it("shows only frame adjustments for the loose collection", async () => {
    await mockApi.importFiles(["/scans/a.jpg"], { kind: "loose" }, () => {});
    const loose = await mockApi.getRoll("loose");
    useStore.setState({ roll: loose, selectedFrameId: loose.frames[0].id });
    render(<ColorStep />);
    expect(screen.queryByRole("button", { name: "Whole roll" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "This frame" })).not.toBeInTheDocument();
    expect(screen.getByText("Frame adjustments")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset frame" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy adjustments" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Paste adjustments" })).toBeInTheDocument();
  });

  it("selects the next frame with ArrowRight", () => {
    render(<ColorStep />);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(useStore.getState().selectedFrameId).toBe("f2");
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(useStore.getState().selectedFrameId).toBe("f1");
  });

  it("opens the tuning panel and changes the clip rule", async () => {
    const spy = vi.spyOn(mockApi, "setTuning");
    render(<ColorStep />);
    expect(screen.queryByText("Tuning")).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "T", metaKey: true, shiftKey: true });
    expect(screen.getByText("Tuning")).toBeInTheDocument();
    const radio = await screen.findByRole("radio", { name: "Same share of pixels" });
    await waitFor(() => expect(radio).toBeEnabled());
    fireEvent.click(radio);
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ clip_rule: "pixel_share", edge_percentile: 0.1 }));
    await waitFor(() => expect(useStore.getState().settings?.tuning.clip_rule).toBe("pixel_share"));
    expect(await screen.findByTestId("marker-r-white")).toBeInTheDocument();
    expect(screen.getByTestId("marker-b-black")).toBeInTheDocument();
    expect(screen.getAllByText("20.0%").length).toBeGreaterThan(0);
  });

  it("goes to export", () => {
    render(<ColorStep />);
    click("Next: Export");
    expect(useStore.getState().screen).toBe("export");
  });
});
