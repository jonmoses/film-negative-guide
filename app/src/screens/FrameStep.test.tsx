import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { mockApi, resetMock } from "../api/mock";
import { useStore, initialState } from "../store";
import FrameStep from "./FrameStep";

const open = async (rollId: string, frameId: string) => {
  const roll = await mockApi.getRoll(rollId);
  useStore.setState({ ...initialState, screen: "frame", roll, selectedFrameId: frameId });
};

beforeEach(async () => {
  resetMock();
  localStorage.clear();
  await open("roll-1", "f1");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const openCorners = () => click("Corners");
const openMore = () => fireEvent.click(screen.getByRole("button", { name: /^More/ }));
const menuItem = (name: string) => within(screen.getByRole("menu")).getByRole("menuitem", { name });
const menuToggle = (name: string) => within(screen.getByRole("menu")).getByRole("menuitemcheckbox", { name });
const width = () => useStore.getState().roll!.frames[0].width;

describe("FrameStep", () => {
  it("lists every frame with its status and the count line", () => {
    render(<FrameStep />);
    const list = screen.getByRole("list", { name: "Frame list" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(11);
    expect(within(rows[0]).getByText("01")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Auto")).toBeInTheDocument();
    expect(within(rows[0]).getByText("0.90")).toBeInTheDocument();
    expect(within(rows[2]).getByText("Needs review")).toBeInTheDocument();
    expect(within(rows[7]).getByText("Needs review")).toBeInTheDocument();
    expect(screen.getByText("9 auto · 2 need review · 0 confirmed")).toBeInTheDocument();
  });

  it("shows corners as read-only scan pixels and moves one with the arrow keys", async () => {
    const spy = vi.spyOn(mockApi, "setGeometry");
    render(<FrameStep />);
    openCorners();
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByRole("spinbutton")).toHaveLength(0);
    const row = screen.getByRole("button", { name: "TL" }).closest("tr")!;
    const x = Math.round(0.1 * width());
    expect(within(row).getByText(String(x))).toBeInTheDocument();
    click("TL");
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0][0]).toBe("roll-1");
    expect(spy.mock.calls[0][1]).toBe("f1");
    expect(useStore.getState().history[useStore.getState().history.length - 1]?.label).toBe("Frame 01 · Corner TL");
    await waitFor(() => expect(within(screen.getByRole("button", { name: /TL/ }).closest("tr")!).getByText(String(x + 1))).toBeInTheDocument());
  });

  it("nudges the selected corner with the arrow keys", async () => {
    const spy = vi.spyOn(mockApi, "setGeometry");
    render(<FrameStep />);
    openCorners();
    click("TL");
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0][2].corners[0][0]).toBeCloseTo(0.1 + 1 / width(), 12);
    expect(spy.mock.calls[0][2].corners[0][1]).toBeCloseTo(0.1, 12);
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(spy.mock.calls[1][2].corners[0][0]).toBeCloseTo(0.1 + 11 / width(), 12);
    // A corner is selected, so the frame does not change.
    expect(useStore.getState().selectedFrameId).toBe("f1");
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(useStore.getState().selectedFrameId).toBe("f2");
  });

  it("Tab cycles the selected corner", async () => {
    const spy = vi.spyOn(mockApi, "setGeometry");
    render(<FrameStep />);
    openCorners();
    click("TL");
    fireEvent.keyDown(window, { key: "Tab" });
    fireEvent.keyDown(window, { key: "ArrowDown" });
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0][2].corners[1][1]).toBeCloseTo(0.1 + 1 / useStore.getState().roll!.frames[0].height, 12);
  });

  it("rotates and flips", async () => {
    const spy = vi.spyOn(mockApi, "setGeometry");
    render(<FrameStep />);
    click("⟳ 90°");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0][2].rotation).toBe(90);
    click("⟳ 90°");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(spy.mock.calls[1][2].rotation).toBe(180);
    click("Flip ↕");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(3));
    expect(spy.mock.calls[2][2].flip_v).toBe(true);
  });

  it("confirms and moves to the next frame", async () => {
    const spy = vi.spyOn(mockApi, "setGeometry");
    render(<FrameStep />);
    click("Confirm · next frame");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0][1]).toBe("f1");
    expect(spy.mock.calls[0][2].status).toBe("confirmed");
    expect(useStore.getState().selectedFrameId).toBe("f2");
    expect(screen.getByText("8 auto · 2 need review · 1 confirmed")).toBeInTheDocument();
  });

  it("goes to Color after confirming the last frame", async () => {
    await open("roll-1", "f11");
    render(<FrameStep />);
    click("Confirm · next frame");
    await waitFor(() => expect(useStore.getState().screen).toBe("color"));
  });

  it("offers Resume for a roll with pending frames", async () => {
    await open("roll-3", "f48");
    const spy = vi.spyOn(mockApi, "processPending");
    render(<FrameStep />);
    expect(screen.getByText("3 scans are not processed yet")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Frame list" })).getAllByText("Not processed")).toHaveLength(3);
    click("Resume");
    await waitFor(() => expect(spy).toHaveBeenCalledWith("roll-3", expect.any(Function)));
    await waitFor(() => expect(screen.queryByText(/scans are not processed yet/)).not.toBeInTheDocument(), { timeout: 3000 });
  });

  it("shows no editor for a pending frame", async () => {
    await open("roll-3", "f59");
    const { container } = render(<FrameStep />);
    expect(container.querySelector("svg.corner-editor")).toBeNull();
  });

  it("undoes a change", async () => {
    render(<FrameStep />);
    click("Flip ↔");
    await waitFor(() => expect(useStore.getState().history).toHaveLength(1));
    expect(useStore.getState().roll!.frames[0].geometry.flip_h).toBe(true);
    const spy = vi.spyOn(mockApi, "setGeometry");
    click("Undo");
    await waitFor(() => expect(useStore.getState().roll!.frames[0].geometry.flip_h).toBe(false));
    expect(spy.mock.calls[spy.mock.calls.length - 1][2].flip_h).toBe(false);
  });

  it("keeps Loupe, Thirds, Re-detect, Re-detect all and Apply to all in the More menu", () => {
    render(<FrameStep />);
    const bar = screen.getByRole("toolbar", { name: "Frame tools" });
    for (const name of [/Loupe/, /Thirds/, /Re-detect/, /Apply to all/]) expect(within(bar).queryByRole("button", { name })).toBeNull();
    openMore();
    expect(menuToggle("Loupe")).toHaveAttribute("aria-checked", "true");
    expect(menuToggle("Thirds")).toHaveAttribute("aria-checked", "true");
    expect(menuToggle("Zoom to 200%")).toHaveAttribute("aria-checked", "false");
    for (const name of ["Re-detect", "Re-detect all", "Apply to all frames"]) expect(menuItem(name)).toBeInTheDocument();
  });

  it("starts with Corners closed", () => {
    render(<FrameStep />);
    expect(screen.getByRole("button", { name: "Corners" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "TL" })).toBeNull();
  });

  it("D re-detects with the menu closed", async () => {
    const spy = vi.spyOn(mockApi, "redetectFrame");
    render(<FrameStep />);
    fireEvent.keyDown(window, { key: "d" });
    await waitFor(() => expect(spy).toHaveBeenCalledWith("roll-1", "f1"));
  });

  it("Re-detect all from the menu re-detects every processed frame", async () => {
    const spy = vi.spyOn(mockApi, "redetectFrame");
    render(<FrameStep />);
    openMore();
    fireEvent.click(menuItem("Re-detect all"));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(11));
  });

  it("shows the result size", async () => {
    render(<FrameStep />);
    await waitFor(() => expect(screen.getByText("6059 × 4039 px")).toBeInTheDocument());
    expect(screen.getByText("1.50")).toBeInTheDocument();
    expect(screen.getByText("24.5")).toBeInTheDocument();
  });
});
