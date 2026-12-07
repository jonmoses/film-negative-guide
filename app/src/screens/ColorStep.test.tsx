import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, act, within } from "@testing-library/react";
import { mockApi, resetMock } from "../api/mock";
import type { Adjust, AdjustOverride, ViewRequest } from "../api";
import { useStore, initialState } from "../store";
import ColorStep from "./ColorStep";
import { setPlatform } from "../lib/platform";

const flags = vi.hoisted(() => ({ internals: true }));
vi.mock("../lib/internals", () => ({ internals: () => flags.internals }));

beforeEach(async () => {
  resetMock();
  localStorage.clear();
  flags.internals = true;
  const roll = await mockApi.getRoll("roll-1");
  useStore.setState({ ...initialState, screen: "color", roll, selectedFrameId: "f1", selectedIds: ["f1"] });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const zero: Adjust = { vividness: 0, exposure: 0, brightness: 0, temperature: 0, tint: 0, black_trim: [0, 0, 0], white_trim: [0, 0, 0] };
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const tab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));
const slider = (name: string) => screen.getByRole("slider", { name });
/** Moves a slider as the keyboard does: a change, then the key release that commits it. */
const slide = (name: string, value: string) => {
  fireEvent.change(slider(name), { target: { value } });
  fireEvent.keyUp(slider(name), { key: "ArrowRight" });
};
const readout = (name: string) => screen.getByLabelText(`${name} value`);
const openMore = () => fireEvent.click(screen.getByRole("button", { name: /^More/ }));
const menuItem = (name: string) => within(screen.getByRole("menu")).getByRole("menuitem", { name });
const menuToggle = (name: string) => within(screen.getByRole("menu")).getByRole("menuitemcheckbox", { name });
const choose = (name: string) => {
  openMore();
  fireEvent.click(menuItem(name));
};
const lastOf = <T,>(a: T[]): T => a[a.length - 1];
const views = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((c) => c[2] as ViewRequest);

describe("ColorStep", () => {
  it("saves an exposure slider move on the frame's adjust in frame scope", async () => {
    const spy = vi.spyOn(mockApi, "setFrameAdjust");
    render(<ColorStep />);
    slide("Exposure", "0.5");
    await waitFor(() => expect(spy).toHaveBeenCalledWith("roll-1", "f1", { ...zero, exposure: 0.5 }));
    expect(useStore.getState().roll!.frames[0].adjust.exposure).toBe(0.5);
    expect(useStore.getState().roll!.adjust.exposure).toBe(0);
    const last = lastOf(useStore.getState().history);
    expect(last.label).toBe("Frame · Exposure");
    expect(last.detail).toBe("+0.50");
    expect(readout("Exposure")).toHaveTextContent("+0.50");
  });

  it("previews a Contrast drag with an override and saves the roll once after the debounce", async () => {
    const view = vi.spyOn(mockApi, "renderView");
    const save = vi.spyOn(mockApi, "setRollAdjust");
    render(<ColorStep />);
    tab("Whole roll");
    const s = screen.getByRole("slider", { name: "Contrast" });
    fireEvent.change(s, { target: { value: "2" } });
    fireEvent.change(s, { target: { value: "3" } });
    fireEvent.keyUp(s, { key: "ArrowRight" });
    await waitFor(() =>
      expect(view.mock.calls.some((c) => (c[3] as AdjustOverride | undefined)?.roll_adjust?.vividness === 3)).toBe(true),
    );
    expect(save).not.toHaveBeenCalled();
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith("roll-1", { ...zero, vividness: 3 });
    await new Promise((r) => setTimeout(r, 400));
    expect(save).toHaveBeenCalledTimes(1);
    expect(screen.getByText("+3.0 roll 0.0 frame")).toBeInTheDocument();
    const last = lastOf(useStore.getState().history);
    expect(last.label).toBe("Roll · Contrast");
    expect(last.detail).toBe("+3.0");
  });

  it("turns a black point slider move into a trim in the current scope", async () => {
    vi.spyOn(mockApi, "getAnalysis").mockImplementation(async () => ({
      hist: [[], [], []], lo: [0.2, 0.25, 0.3], hi: [0.9, 0.75, 0.7],
      black: [0.28, 0.25, 0.3], white: [0.9, 0.75, 0.7], auto_black: [0.28, 0.25, 0.3], auto_white: [0.9, 0.75, 0.7],
      clip_low: [0.1, 0.2, 0.3], clip_high: [1.8, 1.1, 1.0],
    }));
    const save = vi.spyOn(mockApi, "setRollAdjust");
    render(<ColorStep />);
    tab("Whole roll");
    click("Levels");
    await waitFor(() => expect(readout("Red black")).toHaveTextContent("0.280"));
    slide("Red black", "0.3");
    await waitFor(() => expect(save).toHaveBeenCalled());
    const saved = lastOf(save.mock.calls)[1];
    expect(saved.black_trim[0]).toBeCloseTo(0.02, 6);
    expect(saved.black_trim[1]).toBe(0);
    expect(lastOf(useStore.getState().history).label).toBe("Roll · Red black pt");
  });

  it("clamps a point trim to ±0.2 and double-click returns the point to auto", async () => {
    // Shown points follow the trims, as the engine's do.
    vi.spyOn(mockApi, "getAnalysis").mockImplementation(async (_r, _f, o?: AdjustOverride) => {
      const a = o?.roll_adjust ?? useStore.getState().roll!.adjust;
      const add = (p: number[], t: number[]) => p.map((v, i) => v + t[i]);
      return {
        hist: [[], [], []], lo: [0.2, 0.25, 0.3], hi: [0.9, 0.75, 0.7],
        black: add([0.28, 0.25, 0.3], a.black_trim), white: add([0.9, 0.75, 0.7], a.white_trim),
        auto_black: [0.28, 0.25, 0.3], auto_white: [0.9, 0.75, 0.7],
        clip_low: [0.1, 0.2, 0.3], clip_high: [1.8, 1.1, 1.0],
      };
    });
    const save = vi.spyOn(mockApi, "setRollAdjust");
    render(<ColorStep />);
    tab("Whole roll");
    click("Levels");
    await waitFor(() => expect(readout("Green white")).toHaveTextContent("0.750"));
    slide("Green white", "0.2");
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(lastOf(save.mock.calls)[1].white_trim[1]).toBe(-0.2);
    expect(lastOf(useStore.getState().history).detail).toBe("−0.200");
    await waitFor(() => expect(readout("Green white")).toHaveTextContent("0.550"));
    fireEvent.doubleClick(slider("Green white"));
    await waitFor(() => expect(lastOf(save.mock.calls)[1].white_trim[1]).toBe(0));
  });

  it("has no typed fields with every section open", async () => {
    render(<ColorStep />);
    for (const name of ["Levels", "Scan details", "History", "Tuning"]) click(name);
    await waitFor(() => expect(screen.getByRole("slider", { name: "Edge percentile" })).toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("slider", { name: "Red black" })).toBeInTheDocument());
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByRole("spinbutton")).toHaveLength(0);
  });

  it("Auto levels zeros the trims with a history entry, and Undo restores them through the Api", async () => {
    const trimmed: Adjust = { ...zero, black_trim: [0.01, -0.02, 0], white_trim: [0, 0.005, -0.006] };
    useStore.setState((s) => ({ roll: { ...s.roll!, adjust: trimmed } }));
    const save = vi.spyOn(mockApi, "setRollAdjust");
    render(<ColorStep />);
    tab("Whole roll");
    choose("Auto levels");
    await waitFor(() => expect(save).toHaveBeenCalledWith("roll-1", zero));
    expect(lastOf(useStore.getState().history).label).toBe("Roll · Auto levels");
    click("Undo");
    await waitFor(() => expect(save).toHaveBeenLastCalledWith("roll-1", trimmed));
    expect(useStore.getState().roll!.adjust).toEqual(trimmed);
  });

  it("requests the picture again after Undo once the save has flushed", async () => {
    const view = vi.spyOn(mockApi, "renderView");
    const save = vi.spyOn(mockApi, "setRollAdjust");
    render(<ColorStep />);
    tab("Whole roll");
    const s = screen.getByRole("slider", { name: "Contrast" });
    fireEvent.change(s, { target: { value: "3" } });
    fireEvent.keyUp(s, { key: "ArrowRight" });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 400));
    const before = view.mock.calls.length;
    click("Undo");
    await waitFor(() => expect(save).toHaveBeenLastCalledWith("roll-1", zero));
    await waitFor(() => expect(view.mock.calls.length).toBeGreaterThan(before));
  });

  it("Sync to selected copies this frame's adjust to the other selected frames", async () => {
    const f1: Adjust = { ...zero, exposure: 0.35, tint: -2 };
    useStore.setState((s) => ({
      roll: { ...s.roll!, frames: s.roll!.frames.map((f) => (f.id === "f1" ? { ...f, adjust: f1 } : f)) },
      selectedIds: ["f1"],
    }));
    render(<ColorStep />);
    openMore();
    expect(menuItem("Sync settings")).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    fireEvent.click(screen.getByRole("option", { name: "Frame 02" }), { metaKey: true });
    fireEvent.click(screen.getByRole("option", { name: "Frame 03" }), { metaKey: true });
    act(() => useStore.getState().selectFrame("f1"));
    const spy = vi.spyOn(mockApi, "setFrameAdjust");
    choose("Sync settings");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(spy).toHaveBeenCalledWith("roll-1", "f2", f1);
    expect(spy).toHaveBeenCalledWith("roll-1", "f3", f1);
  });

  it("requests clipping when Clipping is on and the negative while \\ is held", async () => {
    const spy = vi.spyOn(mockApi, "renderView");
    render(<ColorStep />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(views(spy).every((v) => !v.clipping)).toBe(true);
    openMore();
    fireEvent.click(menuToggle("Exposure warning"));
    await waitFor(() => expect(views(spy).some((v) => v.clipping && v.mode === "positive")).toBe(true));
    fireEvent.keyDown(window, { key: "\\" });
    await waitFor(() => expect(lastOf(views(spy)).mode).toBe("negative"));
    fireEvent.keyUp(window, { key: "\\" });
    await waitFor(() => expect(lastOf(views(spy)).mode).toBe("positive"));
  });

  it("zooms with − readout + and Fit / 100%, all from the proxy in Fast mode", async () => {
    const spy = vi.spyOn(mockApi, "renderView");
    render(<ColorStep />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(views(spy)[0].source).toBe("proxy");
    expect(views(spy)[0].rect).toEqual([0, 0, 1, 1]);
    const level = () => screen.getByLabelText("Zoom level").textContent;
    // The frame is 6059 x 4039; the unmeasured stage is 1600 wide, so Fit is 26%.
    await waitFor(() => expect(screen.getByText(/^Fit · 26% · 6059 × 4039 px$/)).toBeInTheDocument());
    expect(level()).toBe("Fit");
    expect(screen.getByRole("button", { name: "Zoom out" })).toBeDisabled();
    click("Zoom in");
    expect(level()).toBe("33%");
    expect(screen.getByText("33% · 6059 × 4039 px")).toBeInTheDocument();
    click("Zoom out");
    expect(level()).toBe("Fit");
    click("100%");
    expect(level()).toBe("100%");
    await waitFor(() => expect(lastOf(views(spy)).rect[2]).toBeLessThan(1));
    click("Fit");
    expect(level()).toBe("Fit");
    expect(views(spy).every((v) => v.source === "proxy")).toBe(true);
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
  });

  it("keys: = and + in, - out, 0 Fit, 1 100%, Z Fit and 100% in turn; none while typing", async () => {
    render(<ColorStep />);
    const level = () => screen.getByLabelText("Zoom level").textContent;
    const key = (k: string, target: Window | Element = window) => fireEvent.keyDown(target, { key: k });
    await waitFor(() => expect(screen.getByText(/^Fit · 26%/)).toBeInTheDocument());
    key("=");
    expect(level()).toBe("33%");
    key("+");
    expect(level()).toBe("50%");
    key("-");
    expect(level()).toBe("33%");
    key("-");
    expect(level()).toBe("Fit");
    key("-");
    expect(level()).toBe("Fit");
    key("1");
    expect(level()).toBe("100%");
    key("0");
    expect(level()).toBe("Fit");
    key("z");
    expect(level()).toBe("100%");
    key("z");
    expect(level()).toBe("Fit");
    const input = document.createElement("input");
    document.body.appendChild(input);
    for (const k of ["=", "1", "z", "q"]) key(k, input);
    expect(level()).toBe("Fit");
    expect(screen.getByRole("button", { name: /Full quality/ })).toHaveAttribute("aria-pressed", "false");
    input.remove();
  });

  it("Full quality (Q) renders every view from the full scan, keeps it on between frames, and is off on reopening", async () => {
    const spy = vi.spyOn(mockApi, "renderView");
    const { unmount } = render(<ColorStep />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(screen.getByText("Preview: fast")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "q" });
    expect(screen.getByRole("button", { name: /Full quality/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Preview: full quality")).toBeInTheDocument();
    await waitFor(() => expect(views(spy).some((v) => v.source === "full" && v.rect[2] === 1)).toBe(true));
    spy.mockClear();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.calls[0][1]).toBe("f2");
    expect(views(spy)[0].source).toBe("full");
    unmount();
    spy.mockClear();
    render(<ColorStep />);
    expect(screen.getByRole("button", { name: /Full quality/ })).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(views(spy).every((v) => v.source === "proxy")).toBe(true);
  });

  it("Cmd+C then Cmd+V on another frame saves the copied adjust there", async () => {
    const f1: Adjust = { ...zero, vividness: 1.5, brightness: 4, temperature: -6, tint: 2 };
    useStore.setState((s) => ({
      roll: { ...s.roll!, frames: s.roll!.frames.map((f) => (f.id === "f1" ? { ...f, adjust: f1 } : f)) },
    }));
    const spy = vi.spyOn(mockApi, "setFrameAdjust");
    render(<ColorStep />);
    fireEvent.keyDown(window, { key: "c", metaKey: true });
    expect(useStore.getState().clipboard).toEqual(f1);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(useStore.getState().selectedFrameId).toBe("f2");
    fireEvent.keyDown(window, { key: "v", metaKey: true });
    await waitFor(() => expect(spy).toHaveBeenCalledWith("roll-1", "f2", f1));
    expect(useStore.getState().roll!.frames[1].adjust).toEqual(f1);
    expect(lastOf(useStore.getState().history).label).toBe("Frame · Paste");
  });

  it("has no scope tabs or banner for the loose collection", async () => {
    await mockApi.importFiles(["/scans/a.jpg"], { kind: "loose" }, () => {});
    const loose = await mockApi.getRoll("loose");
    useStore.setState({ roll: loose, selectedFrameId: loose.frames[0].id });
    const { container } = render(<ColorStep />);
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.queryByText(/Changes apply to all/)).not.toBeInTheDocument();
    expect(container.querySelector(".cs")).toHaveAttribute("data-scope", "frame");
    openMore();
    expect(menuItem("Reset frame")).toBeInTheDocument();
  });

  it("on Windows labels the shortcuts with Ctrl and Ctrl+C / Ctrl+V copy and paste", async () => {
    setPlatform("windows");
    const f1: Adjust = { ...zero, vividness: 2.5 };
    useStore.setState((s) => ({
      roll: { ...s.roll!, frames: s.roll!.frames.map((f) => (f.id === "f1" ? { ...f, adjust: f1 } : f)) },
    }));
    const spy = vi.spyOn(mockApi, "setFrameAdjust");
    const { container } = render(<ColorStep />);
    expect(container.textContent).not.toMatch(/[⌘⇧]/);
    expect(screen.getByText("Ctrl+Shift+T")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "c", ctrlKey: true });
    expect(useStore.getState().clipboard).toEqual(f1);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "v", ctrlKey: true });
    await waitFor(() => expect(spy).toHaveBeenCalledWith("roll-1", "f2", f1));
    openMore();
    expect(within(screen.getByRole("menu")).getByText("Ctrl+C")).toBeInTheDocument();
    expect(within(screen.getByRole("menu")).getByText("Ctrl+V")).toBeInTheDocument();
  });

  it("opens the tuning panel with Cmd+Shift+T and changes the clip rule", async () => {
    const spy = vi.spyOn(mockApi, "setTuning");
    render(<ColorStep />);
    fireEvent.keyDown(window, { key: "T", metaKey: true, shiftKey: true });
    const radio = await screen.findByRole("radio", { name: "Same share of pixels" });
    await waitFor(() => expect(radio).toBeEnabled());
    fireEvent.click(radio);
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ clip_rule: "pixel_share", edge_percentile: 0.1 }));
  });

  it("keeps the less-used tools in the More menu, not the toolbar", () => {
    render(<ColorStep />);
    const bar = screen.getByRole("toolbar", { name: "Color tools" });
    for (const name of [/Exposure warning/, /^Grid/, /Readout/, /^Copy/, /^Paste/, /^Sync/, /Auto levels/, /^Reset/]) {
      expect(within(bar).queryByRole("button", { name })).toBeNull();
    }
    openMore();
    for (const name of ["Exposure warning", "Grid", "Pixel readout", "Show negative"]) expect(menuToggle(name)).toBeInTheDocument();
    expect(within(screen.getByRole("menu")).queryByRole("menuitemcheckbox", { name: /Zoom/ })).toBeNull();
    for (const name of ["Copy settings", "Paste settings", "Sync settings", "Auto levels", "Reset frame"]) expect(menuItem(name)).toBeInTheDocument();
  });

  it("J toggles clipping with the menu closed, and the menu shows it checked with a dot on More", async () => {
    const spy = vi.spyOn(mockApi, "renderView");
    const { container } = render(<ColorStep />);
    expect(container.querySelector(".menu-dot")).toBeNull();
    fireEvent.keyDown(window, { key: "j" });
    await waitFor(() => expect(views(spy).some((v) => v.clipping)).toBe(true));
    expect(container.querySelector(".menu-dot")).not.toBeNull();
    openMore();
    expect(menuToggle("Exposure warning")).toHaveAttribute("aria-checked", "true");
  });

  it("N shows the negative", async () => {
    const spy = vi.spyOn(mockApi, "renderView");
    render(<ColorStep />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    fireEvent.keyDown(window, { key: "n" });
    await waitFor(() => expect(lastOf(views(spy)).mode).toBe("negative"));
  });

  it("a shipped build shows nothing of the method: no Tuning, no clip wording, Lightroom's slider order", async () => {
    flags.internals = false;
    render(<ColorStep />);
    expect(screen.queryByRole("button", { name: "Tuning" })).toBeNull();
    for (const name of ["Levels", "Scan details", "History"]) click(name);
    await waitFor(() => expect(readout("Red black")).toBeInTheDocument());
    openMore();
    expect(document.body.textContent).not.toMatch(/clip|percentile|trim|confidence|tuning/i);
    const names = screen.getAllByRole("slider").slice(0, 7).map((el) => el.getAttribute("aria-label"));
    expect(names).toEqual(["Temperature", "Tint", "Exposure", "Contrast", "Brightness", "Whites", "Blacks"]);
    expect(screen.getByText("White balance")).toBeInTheDocument();
    expect(screen.getByText("Tone")).toBeInTheDocument();
  });

  it("starts with points, scan details and history closed and the main sliders visible", () => {
    render(<ColorStep />);
    for (const name of ["Levels", "Scan details", "History", "Tuning"]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute("aria-expanded", "false");
    }
    expect(screen.queryByRole("slider", { name: "Red black" })).toBeNull();
    expect(screen.queryByText("Camera")).toBeNull();
    for (const name of ["Exposure", "Whites", "Blacks", "Brightness", "Temperature", "Tint", "Contrast"]) {
      expect(screen.getByRole("slider", { name })).toBeInTheDocument();
    }
    click("History");
    expect(screen.getByRole("list", { name: "History" })).toBeInTheDocument();
    expect(localStorage.getItem("fng.section.color.History")).toBe("open");
  });

  it("goes to export", () => {
    render(<ColorStep />);
    click("Next: Export");
    expect(useStore.getState().screen).toBe("export");
  });
});

describe("ColorStep scope tabs", () => {
  const root = (c: HTMLElement) => c.querySelector(".cs")!;

  it("Whole roll marks the root, shows the banner and saves on the roll", async () => {
    const roll = vi.spyOn(mockApi, "setRollAdjust");
    const { container } = render(<ColorStep />);
    tab("Whole roll");
    expect(screen.getByRole("tab", { name: "Whole roll" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "This frame" })).toHaveAttribute("aria-selected", "false");
    expect(root(container)).toHaveAttribute("data-scope", "roll");
    expect(screen.getByText("Changes apply to all 11 frames")).toBeInTheDocument();
    slide("Exposure", "0.35");
    await waitFor(() => expect(roll).toHaveBeenCalledWith("roll-1", { ...zero, exposure: 0.35 }));
    expect(lastOf(useStore.getState().history).label).toBe("Roll · Exposure");
    openMore();
    expect(menuItem("Reset roll")).toBeInTheDocument();
  });

  it("This frame has no banner and saves on the frame", async () => {
    const frame = vi.spyOn(mockApi, "setFrameAdjust");
    const roll = vi.spyOn(mockApi, "setRollAdjust");
    const { container } = render(<ColorStep />);
    tab("Whole roll");
    tab("This frame");
    expect(root(container)).toHaveAttribute("data-scope", "frame");
    expect(screen.queryByText(/Changes apply to all/)).not.toBeInTheDocument();
    slide("Exposure", "0.35");
    await waitFor(() => expect(frame).toHaveBeenCalledWith("roll-1", "f1", { ...zero, exposure: 0.35 }));
    expect(roll).not.toHaveBeenCalled();
  });

  it("opens on This frame again after leaving in Whole roll", () => {
    const first = render(<ColorStep />);
    tab("Whole roll");
    first.unmount();
    render(<ColorStep />);
    expect(screen.getByRole("tab", { name: "This frame" })).toHaveAttribute("aria-selected", "true");
  });

  it("stays on Whole roll while moving between frames", () => {
    render(<ColorStep />);
    tab("Whole roll");
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(useStore.getState().selectedFrameId).toBe("f2");
    expect(screen.getByRole("tab", { name: "Whole roll" })).toHaveAttribute("aria-selected", "true");
  });

  it("says 1 frame for a one-frame roll", () => {
    useStore.setState((s) => ({ roll: { ...s.roll!, frames: s.roll!.frames.slice(0, 1) } }));
    render(<ColorStep />);
    tab("Whole roll");
    expect(screen.getByText("Changes apply to all 1 frame")).toBeInTheDocument();
  });
});

describe("ColorStep Whites and Blacks", () => {
  const setFrameTrims = (black_trim: Adjust["black_trim"], white_trim: Adjust["white_trim"]) =>
    useStore.setState((s) => ({
      roll: { ...s.roll!, frames: s.roll!.frames.map((f) => (f.id === "f1" ? { ...f, adjust: { ...zero, black_trim, white_trim } } : f)) },
    }));

  it("Whites +10 lowers all three white trims by 0.02, with one history entry", async () => {
    const save = vi.spyOn(mockApi, "setFrameAdjust");
    render(<ColorStep />);
    slide("Whites", "10");
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(lastOf(save.mock.calls)[2].white_trim).toEqual([-0.02, -0.02, -0.02]);
    expect(lastOf(save.mock.calls)[2].black_trim).toEqual([0, 0, 0]);
    expect(readout("Whites")).toHaveTextContent("+10");
    const last = lastOf(useStore.getState().history);
    expect(last.label).toBe("Frame · Whites");
    expect(last.detail).toBe("+10");
    expect(useStore.getState().history).toHaveLength(1);
  });

  it("Blacks +10 in Whole roll lowers all three roll black trims by 0.02", async () => {
    const save = vi.spyOn(mockApi, "setRollAdjust");
    render(<ColorStep />);
    tab("Whole roll");
    slide("Blacks", "10");
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(lastOf(save.mock.calls)[1].black_trim).toEqual([-0.02, -0.02, -0.02]);
    expect(lastOf(useStore.getState().history).label).toBe("Roll · Blacks");
    expect(screen.getByText("+10 roll 0 frame")).toBeInTheDocument();
  });

  it("stops when the first channel reaches its limit, and shows the mean", async () => {
    setFrameTrims([0.19, 0, 0], [0, 0, 0]);
    const save = vi.spyOn(mockApi, "setFrameAdjust");
    render(<ColorStep />);
    expect(readout("Blacks")).toHaveTextContent("−32");
    slide("Blacks", "-100");
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(lastOf(save.mock.calls)[2].black_trim).toEqual([0.2, 0.01, 0.01]);
    expect(readout("Blacks")).toHaveTextContent("−37");
  });

  it("double-click sets the mean to zero and keeps the channel differences", async () => {
    setFrameTrims([0, 0, 0], [0.05, 0, -0.05]);
    const save = vi.spyOn(mockApi, "setFrameAdjust");
    const { unmount } = render(<ColorStep />);
    expect(readout("Whites")).toHaveTextContent("0");
    fireEvent.doubleClick(slider("Whites"));
    await new Promise((r) => setTimeout(r, 400));
    expect(useStore.getState().roll!.frames[0].adjust.white_trim).toEqual([0.05, 0, -0.05]);
    expect(useStore.getState().history).toHaveLength(0);
    unmount();
    save.mockClear();

    setFrameTrims([0, 0, 0], [0.06, 0.03, 0]);
    render(<ColorStep />);
    expect(readout("Whites")).toHaveTextContent("−15");
    fireEvent.doubleClick(slider("Whites"));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(lastOf(save.mock.calls)[2].white_trim).toEqual([0.03, 0, -0.03]);
    expect(readout("Whites")).toHaveTextContent("0");
  });

  it("Undo after a Whites move restores the trims", async () => {
    setFrameTrims([0, 0, 0], [0.01, 0, -0.01]);
    const save = vi.spyOn(mockApi, "setFrameAdjust");
    render(<ColorStep />);
    slide("Whites", "20");
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(lastOf(save.mock.calls)[2].white_trim).toEqual([-0.03, -0.04, -0.05]);
    click("Undo");
    await waitFor(() => expect(lastOf(save.mock.calls)[2].white_trim).toEqual([0.01, 0, -0.01]));
  });

  it("moves the shown points with the trims (mock analysis follows them)", async () => {
    render(<ColorStep />);
    click("Levels");
    await waitFor(() => expect(readout("Red white")).toHaveTextContent("0.900"));
    slide("Whites", "10");
    await waitFor(() => expect(readout("Red white")).toHaveTextContent("0.880"));
    expect(readout("Green white")).toHaveTextContent("0.730");
  });
});
