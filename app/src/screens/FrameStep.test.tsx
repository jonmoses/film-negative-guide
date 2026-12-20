import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { mockApi, resetMock } from "../api/mock";
import { useStore, initialState } from "../store";
import FrameStep from "./FrameStep";
import { setRootScale } from "../lib/fit";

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

  it("keeps Loupe, Thirds, Auto crop, Auto crop all and Apply to all in the More menu", () => {
    render(<FrameStep />);
    const bar = screen.getByRole("toolbar", { name: "Frame tools" });
    for (const name of [/Loupe/, /Thirds/, /Auto crop/, /Apply to all/]) expect(within(bar).queryByRole("button", { name })).toBeNull();
    openMore();
    expect(menuToggle("Loupe")).toHaveAttribute("aria-checked", "true");
    expect(menuToggle("Thirds")).toHaveAttribute("aria-checked", "true");
    expect(within(screen.getByRole("menu")).queryByRole("menuitemcheckbox", { name: /Zoom/ })).toBeNull();
    for (const name of ["Auto crop", "Auto crop all", "Apply to all frames"]) expect(menuItem(name)).toBeInTheDocument();
  });

  it("shows the Check rotation chip and filmstrip dot only for frames the detector was unsure of", async () => {
    render(<FrameStep />);
    expect(screen.queryByText("Check rotation")).toBeNull();
    const strip = screen.getByRole("listbox", { name: "Frames" });
    expect(within(strip).getAllByRole("img", { name: "Check rotation" })).toHaveLength(2);
    expect(within(within(strip).getByRole("option", { name: "Frame 05" })).getByRole("img", { name: "Check rotation" })).toBeInTheDocument();
    cleanup();
    await open("roll-1", "f5");
    render(<FrameStep />);
    expect(within(screen.getByRole("toolbar", { name: "Frame tools" })).getByText("Check rotation")).toBeInTheDocument();
  });

  it("turning an unsure frame by hand makes it manual and clears the mark", async () => {
    await open("roll-1", "f5");
    const spy = vi.spyOn(mockApi, "setGeometry");
    render(<FrameStep />);
    click("⟲ 90°");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0][2]).toMatchObject({ rotation: 270, orientation: "manual" });
    expect(screen.queryByText("Check rotation")).toBeNull();
    expect(within(screen.getByRole("listbox", { name: "Frames" })).getAllByRole("img", { name: "Check rotation" })).toHaveLength(1);
  });

  it("Rotation is right marks the frame manual", async () => {
    await open("roll-1", "f5");
    const spy = vi.spyOn(mockApi, "setGeometry");
    render(<FrameStep />);
    openMore();
    fireEvent.click(menuItem("Rotation is right"));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0][2]).toMatchObject({ rotation: 0, orientation: "manual" });
    expect(screen.queryByText("Check rotation")).toBeNull();
    openMore();
    expect(menuItem("Rotation is right")).toBeDisabled();
  });

  it("Auto-rotate roll calls the command and shows the returned roll", async () => {
    const spy = vi.spyOn(mockApi, "autoRotateRoll");
    render(<FrameStep />);
    openMore();
    fireEvent.click(menuItem("Auto-rotate roll"));
    await waitFor(() => expect(spy).toHaveBeenCalledWith("roll-1"));
    // The mock detector is unsure of f3 and f10 and sure of the rest.
    await waitFor(() => expect(useStore.getState().roll!.frames[4].geometry.orientation).toBe("auto"));
    const marked = useStore.getState().roll!.frames.filter((f) => f.geometry.orientation === "unsure").map((f) => f.id);
    expect(marked).toEqual(["f3", "f10"]);
    const strip = screen.getByRole("listbox", { name: "Frames" });
    expect(within(within(strip).getByRole("option", { name: "Frame 03" })).getByRole("img", { name: "Check rotation" })).toBeInTheDocument();
  });

  it("shows why Auto-rotate roll was refused", async () => {
    vi.spyOn(mockApi, "autoRotateRoll").mockRejectedValue(new Error("An import is already running"));
    render(<FrameStep />);
    openMore();
    fireEvent.click(menuItem("Auto-rotate roll"));
    expect(await screen.findByText("An import is already running")).toBeInTheDocument();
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

  it("Auto crop all from the menu re-detects every processed frame", async () => {
    const spy = vi.spyOn(mockApi, "redetectFrame");
    render(<FrameStep />);
    openMore();
    fireEvent.click(menuItem("Auto crop all"));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(11));
  });

  it("shows the result size", async () => {
    render(<FrameStep />);
    await waitFor(() => expect(screen.getByText("6059 × 4039 px")).toBeInTheDocument());
    expect(screen.getByText("1.50")).toBeInTheDocument();
    expect(screen.getByText("24.5")).toBeInTheDocument();
  });

});

// Layout for the zoom tests: the stage is 1036 x 736 (1000 x 700 inside its 18 px padding). The scan
// preview is 1600 x 1066.7, so Fit is 0.625 and the picture sits at 18, 34.7, 1000 x 666.7.
describe("FrameStep zoom", () => {
  const STAGE = { w: 1036, h: 736 };
  /** The root's scale: 1 on a desktop, below 1 on an iPad. */
  let S = 1;
  const stageEl = () => document.querySelector(".fs-stage") as HTMLElement;
  /** The editor's box on screen: Fit pinned inside the padding; zoomed, its size at the padding less the scroll. */
  const svgRect = () => {
    const fe = document.querySelector(".fe") as HTMLElement;
    const st = stageEl();
    if (fe.classList.contains("fit")) return { left: 18, top: 18, width: 1000, height: 700 };
    const w = parseFloat(fe.style.width);
    const h = parseFloat(fe.style.height);
    const left = w + 36 > STAGE.w ? 18 - st.scrollLeft : (STAGE.w - w) / 2;
    const top = h + 36 > STAGE.h ? 18 - st.scrollTop : (STAGE.h - h) / 2;
    return { left, top, width: w, height: h };
  };
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("fs-stage") ? STAGE.w : 0;
    });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("fs-stage") ? STAGE.h : 0;
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const l = this.classList.contains("fs-stage")
        ? { left: 0, top: 0, width: STAGE.w, height: STAGE.h }
        : this.classList.contains("corner-editor")
          ? svgRect()
          : { left: 0, top: 0, width: 0, height: 0 };
      // Client rects are in screen pixels: the layout box times the root's scale.
      const r = { left: l.left * S, top: l.top * S, width: l.width * S, height: l.height * S };
      return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => r } as DOMRect;
    });
  });

  it("has the zoom controls, no typed field, and the wheel zooms about the pointer by scrolling the stage", async () => {
    render(<FrameStep />);
    const level = () => screen.getByLabelText("Zoom level").textContent;
    await waitFor(() => expect(screen.getByText(/^Fit · 63% · /)).toBeInTheDocument());
    expect(level()).toBe("Fit");
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    // A quarter of the way across, half way down the picture.
    const at = { x: 18 + 250, y: 34.67 + 333.33 };
    fireEvent.wheel(stageEl(), { deltaY: -100, clientX: at.x, clientY: at.y });
    await waitFor(() => expect(level()).toBe("78%"));
    const fe = document.querySelector(".fe") as HTMLElement;
    expect(parseFloat(fe.style.width)).toBeCloseTo(1600 * 0.78125, 1);
    // The picture point under the pointer is still under it.
    const r = svgRect();
    expect(Math.abs((at.x - r.left) / r.width - 0.25) * r.width).toBeLessThan(1);
    expect(Math.abs((at.y - r.top) / r.height - 0.5) * r.height).toBeLessThan(1);
  });

  it("+, keys and double-click zoom; − past the fit size returns to Fit", async () => {
    render(<FrameStep />);
    const level = () => screen.getByLabelText("Zoom level").textContent;
    await waitFor(() => expect(screen.getByText(/^Fit · 63% · /)).toBeInTheDocument());
    click("Zoom in");
    expect(level()).toBe("67%");
    click("Zoom out");
    expect(level()).toBe("Fit");
    fireEvent.keyDown(window, { key: "1" });
    expect(level()).toBe("100%");
    fireEvent.keyDown(window, { key: "=" });
    expect(level()).toBe("150%");
    fireEvent.keyDown(window, { key: "0" });
    expect(level()).toBe("Fit");
    fireEvent.doubleClick(document.querySelector(".fe")!, { clientX: 300, clientY: 300 });
    expect(level()).toBe("100%");
    fireEvent.keyDown(window, { key: "z" });
    expect(level()).toBe("Fit");
  });

  it("dragging a corner when zoomed lands on the scan point under the pointer", async () => {
    // jsdom has no SVG geometry: a CTM for the group as the browser makes it (no rotation), from the editor's box.
    class Pt {
      constructor(public x = 0, public y = 0) {}
      matrixTransform(m: { a: number; d: number; e: number; f: number }) { return new Pt(m.a * this.x + m.e, m.d * this.y + m.f); }
    }
    vi.stubGlobal("DOMPoint", Pt);
    Object.defineProperty(SVGElement.prototype, "getScreenCTM", {
      configurable: true,
      value() {
        const r = svgRect();
        const k = Math.min(r.width / 1.5, r.height / 1);
        const ox = r.left + (r.width - 1.5 * k) / 2;
        const oy = r.top + (r.height - k) / 2;
        return { inverse: () => ({ a: 1 / k, d: 1 / k, e: -ox / k, f: -oy / k }) };
      },
    });
    const spy = vi.spyOn(mockApi, "setGeometry");
    render(<FrameStep />);
    await waitFor(() => expect(screen.getByText(/^Fit · 63% · /)).toBeInTheDocument());
    click("100%");
    fireEvent.wheel(stageEl(), { deltaY: -300, clientX: 500, clientY: 400 });
    const s = Number(screen.getByLabelText("Zoom level").textContent!.replace("%", "")) / 100;
    expect(s).toBeGreaterThan(1);
    const handle = screen.getByRole("slider", { name: "Top left corner" });
    const r = svgRect();
    // Drag to the screen point of scan (0.12, 0.15).
    const to = { x: r.left + 0.12 * r.width, y: r.top + 0.15 * r.height };
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: to.x - 5, clientY: to.y - 5 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: to.x, clientY: to.y });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: to.x, clientY: to.y });
    await waitFor(() => expect(spy).toHaveBeenCalled());
    const [x, y] = lastOf(spy.mock.calls)[2].corners[0];
    expect(x).toBeCloseTo(0.12, 3);
    expect(y).toBeCloseTo(0.15, 3);
    delete (SVGElement.prototype as { getScreenCTM?: unknown }).getScreenCTM;
    vi.unstubAllGlobals();
  });

  describe("under a scaled root", () => {
    beforeEach(() => {
      S = 0.5;
      setRootScale(S);
    });
    afterEach(() => {
      S = 1;
      setRootScale(1);
    });

    it("a pan of N screen pixels scrolls the stage N / scale layout pixels", async () => {
      render(<FrameStep />);
      await waitFor(() => expect(screen.getByText(/^Fit · 63% · /)).toBeInTheDocument());
      click("100%");
      const st = stageEl();
      const fe = document.querySelector(".fe") as HTMLElement;
      const left0 = st.scrollLeft;
      const top0 = st.scrollTop;
      fireEvent.pointerDown(fe, { pointerId: 1, button: 0, clientX: 300, clientY: 200 });
      fireEvent.pointerMove(fe, { pointerId: 1, clientX: 250, clientY: 180 });
      fireEvent.pointerUp(fe, { pointerId: 1, clientX: 250, clientY: 180 });
      expect(st.scrollLeft).toBeCloseTo(left0 + 100, 6);
      expect(st.scrollTop).toBeCloseTo(top0 + 40, 6);
    });

    it("the wheel zooms about the point under the pointer", async () => {
      render(<FrameStep />);
      const level = () => screen.getByLabelText("Zoom level").textContent;
      await waitFor(() => expect(screen.getByText(/^Fit · 63% · /)).toBeInTheDocument());
      // A quarter of the way across, half way down the picture, in screen pixels.
      const at = { x: (18 + 250) * S, y: (34.67 + 333.33) * S };
      fireEvent.wheel(stageEl(), { deltaY: -100, clientX: at.x, clientY: at.y });
      await waitFor(() => expect(level()).toBe("78%"));
      const l = svgRect();
      const r = { left: l.left * S, top: l.top * S, width: l.width * S, height: l.height * S };
      expect(Math.abs((at.x - r.left) / r.width - 0.25) * l.width).toBeLessThan(1);
      expect(Math.abs((at.y - r.top) / r.height - 0.5) * l.height).toBeLessThan(1);
    });

    it("zooming with the keys keeps the view's center put", async () => {
      render(<FrameStep />);
      const level = () => screen.getByLabelText("Zoom level").textContent;
      await waitFor(() => expect(screen.getByText(/^Fit · 63% · /)).toBeInTheDocument());
      fireEvent.keyDown(window, { key: "1" });
      expect(level()).toBe("100%");
      const center = () => {
        const l = svgRect();
        return [(STAGE.w / 2 - l.left) / l.width, (STAGE.h / 2 - l.top) / l.height];
      };
      const c0 = center();
      fireEvent.keyDown(window, { key: "=" });
      expect(level()).toBe("150%");
      const c1 = center();
      expect(Math.abs(c1[0] - c0[0]) * svgRect().width).toBeLessThan(1);
      expect(Math.abs(c1[1] - c0[1]) * svgRect().height).toBeLessThan(1);
    });
  });
});

const lastOf = <T,>(a: T[]): T => a[a.length - 1];
