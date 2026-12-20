import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { useState } from "react";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";
import { mockApi, resetMock } from "../../api/mock";
import type { AdjustOverride, ViewRequest } from "../../api";
import { useStore, initialState } from "../../store";
import Viewer, { type Zoom } from "./Viewer";
import { setRootScale } from "../../lib/fit";

beforeEach(async () => {
  resetMock();
  const roll = await mockApi.getRoll("roll-1");
  useStore.setState({ ...initialState, screen: "color", roll, selectedFrameId: "f1" });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const base = {
  rollId: "roll-1",
  frameId: "f1",
  override: undefined as AdjustOverride | undefined,
  mode: "positive" as const,
  clipping: false,
  grid: false,
  readout: false,
  frameSize: [6400, 4800] as [number, number],
};

const views = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((c) => c[2] as ViewRequest);

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("Viewer", () => {
  it("fit requests the proxy and the whole frame", async () => {
    const spy = vi.spyOn(mockApi, "renderView");
    render(<Viewer {...base} zoom="fit" />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    const v = views(spy)[0];
    expect(v.source).toBe("proxy");
    expect(v.rect).toEqual([0, 0, 1, 1]);
    expect(v.mode).toBe("positive");
    expect(v.out_width).toBeGreaterThan(0);
    expect(v.out_width).toBeLessThanOrEqual(4096);
  });

  it("shows a response that arrives while a newer request is pending, then the newer one", async () => {
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => `blob:${(b as Blob & { tag?: string }).tag ?? "x"}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const older = deferred<Blob>();
    const newer = deferred<Blob>();
    const queue = [older, newer];
    const spy = vi.spyOn(mockApi, "renderView").mockImplementation(() => queue.shift()!.promise);
    const tagged = (tag: string) => Object.assign(new Blob([tag], { type: "image/jpeg" }), { tag });

    const { rerender } = render(<Viewer {...base} zoom="fit" />);
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    rerender(<Viewer {...base} zoom="fit" override={{ roll_adjust: { vividness: 3, exposure: 0, brightness: 0, temperature: 0, tint: 0, black_trim: [0, 0, 0], white_trim: [0, 0, 0] } }} />);
    // Let the debounce for the newer request run while the older one is still in flight.
    await new Promise((r) => setTimeout(r, 150));
    older.resolve(tagged("older"));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("img", { name: "Positive" })).toHaveAttribute("src", "blob:older"));
    newer.resolve(tagged("newer"));
    await waitFor(() => expect(screen.getByRole("img", { name: "Positive" })).toHaveAttribute("src", "blob:newer"));
    expect(views(spy)[1]).toBeDefined();
    expect(spy.mock.calls[1][3]).toEqual({ roll_adjust: expect.objectContaining({ vividness: 3 }) });
  });

  it("does not show a response for a frame that is no longer shown", async () => {
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => `blob:${(b as Blob & { tag?: string }).tag ?? "x"}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const first = deferred<Blob>();
    const second = deferred<Blob>();
    const queue = [first, second];
    const spy = vi.spyOn(mockApi, "renderView").mockImplementation(() => queue.shift()!.promise);
    const tagged = (tag: string) => Object.assign(new Blob([tag], { type: "image/jpeg" }), { tag });

    const { rerender } = render(<Viewer {...base} zoom="fit" />);
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    rerender(<Viewer {...base} frameId="f2" zoom="fit" />);
    first.resolve(tagged("f1"));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("img", { name: "Positive" })?.getAttribute("src") ?? null).not.toBe("blob:f1");
    second.resolve(tagged("f2"));
    await waitFor(() => expect(screen.getByRole("img", { name: "Positive" })).toHaveAttribute("src", "blob:f2"));
  });

  it("requests again when the version changes", async () => {
    const spy = vi.spyOn(mockApi, "renderView");
    const { rerender } = render(<Viewer {...base} zoom="fit" version="a" />);
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    rerender(<Viewer {...base} zoom="fit" version="b" />);
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
  });

  it("100% in Fast mode requests a rect of the proxy narrower than 1, never the full scan", async () => {
    const spy = vi.spyOn(mockApi, "renderView");
    render(<Viewer {...base} zoom={1} />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    const v = views(spy)[0];
    expect(v.source).toBe("proxy");
    expect(v.rect[2]).toBeLessThan(1);
    expect(v.rect[2]).toBeGreaterThan(0);
  });
});

/** The Viewer with its zoom and Full quality held as ColorStep holds them. */
function Harness({ initial = "fit" as Zoom, full: startFull = false, frameId = "f1" }: { initial?: Zoom; full?: boolean; frameId?: string }) {
  const [zoom, setZoom] = useState<Zoom>(initial);
  const [full, setFull] = useState(startFull);
  return (
    <>
      <output aria-label="zoom">{String(zoom)}</output>
      <output aria-label="full">{String(full)}</output>
      <Viewer {...base} frameId={frameId} zoom={zoom} onZoom={setZoom} full={full} onLoadFull={() => setFull(true)} />
    </>
  );
}
const zoomNow = () => screen.getByLabelText("zoom").textContent!;
const stage = (c: HTMLElement) => c.querySelector(".cv-stage") as HTMLElement;
const pic = (c: HTMLElement) => c.querySelector(".cv-pic") as HTMLElement;

// Unmeasured in jsdom, the stage is 1600 wide and has the frame's aspect: 1600 x 1200, fit 0.25.
describe("Viewer zoom", () => {
  it("wheel up at Fit zooms in about the pointer: the picture point under it stays (within one pixel)", async () => {
    const spy = vi.spyOn(mockApi, "renderView");
    const { container } = render(<Harness />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    const at = { x: 1200, y: 300 };
    const p0 = [at.x / 1600, at.y / 1200];
    fireEvent.wheel(stage(container), { deltaY: -100, clientX: at.x, clientY: at.y });
    expect(Number(zoomNow())).toBeCloseTo(0.25 * 1.25);
    await waitFor(() => expect(lastOf(views(spy)).rect[2]).toBeLessThan(1));
    const s = Number(zoomNow());
    const [x, y, w, h] = lastOf(views(spy)).rect;
    expect(Math.abs(x + (at.x / 1600) * w - p0[0]) * 6400 * s).toBeLessThan(1);
    expect(Math.abs(y + (at.y / 1200) * h - p0[1]) * 4800 * s).toBeLessThan(1);
  });

  it("the wheel never goes past 800% or out of the picture, and back down to Fit", async () => {
    const spy = vi.spyOn(mockApi, "renderView");
    const { container } = render(<Harness />);
    for (let i = 0; i < 40; i++) fireEvent.wheel(stage(container), { deltaY: -400, clientX: 1590, clientY: 5 });
    expect(zoomNow()).toBe("8");
    await waitFor(() => expect(lastOf(views(spy)).rect[2]).toBeCloseTo(1600 / (6400 * 8)));
    for (const [x, y, w, h] of views(spy).map((v) => v.rect)) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x + w).toBeLessThanOrEqual(1 + 1e-9);
      expect(y + h).toBeLessThanOrEqual(1 + 1e-9);
    }
    for (let i = 0; i < 40; i++) fireEvent.wheel(stage(container), { deltaY: 400, clientX: 10, clientY: 10 });
    expect(zoomNow()).toBe("fit");
  });

  it("the wheel listener is not passive: the page does not scroll", () => {
    const { container } = render(<Harness />);
    const e = new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true });
    stage(container).dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
  });

  it("double-click toggles Fit and 100% about the clicked point", async () => {
    const spy = vi.spyOn(mockApi, "renderView");
    const { container } = render(<Harness />);
    fireEvent.doubleClick(pic(container), { clientX: 400, clientY: 300 });
    expect(zoomNow()).toBe("1");
    await waitFor(() => expect(lastOf(views(spy)).rect[2]).toBeCloseTo(0.25));
    const [x, y, w, h] = lastOf(views(spy)).rect;
    // The clicked point (0.25, 0.25 of the frame) is still under the pointer.
    expect(Math.abs(x + 0.25 * w - 0.25) * 6400).toBeLessThan(1);
    expect(Math.abs(y + 0.25 * h - 0.25) * 4800).toBeLessThan(1);
    fireEvent.doubleClick(pic(container), { clientX: 400, clientY: 300 });
    expect(zoomNow()).toBe("fit");
  });

  it("a new zoom moves the picture on screen at once, before the sharper render arrives", async () => {
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => "blob:fit");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const later = deferred<Blob>();
    let n = 0;
    vi.spyOn(mockApi, "renderView").mockImplementation(async () => (n++ === 0 ? new Blob(["fit"]) : later.promise));
    const { container } = render(<Harness />);
    const img = await screen.findByRole("img", { name: "Positive" });
    expect(img.style.width).toBe("100%");
    fireEvent.doubleClick(pic(container), { clientX: 800, clientY: 600 });
    // The fit picture, now 4 times the box, centered on the clicked point.
    expect(img.style.width).toBe("400%");
    expect(img.style.left).toBe("-150%");
  });

  it("Fast mode at 200% asks only for the proxy and shows Soft preview; its button turns Full quality on", async () => {
    const spy = vi.spyOn(mockApi, "renderView");
    render(<Harness initial={2} />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(views(spy).every((v) => v.source === "proxy")).toBe(true);
    expect(screen.getByText("Soft preview")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load full quality" }));
    expect(screen.getByLabelText("full").textContent).toBe("true");
    await waitFor(() => expect(views(spy).some((v) => v.source === "full")).toBe(true));
    expect(screen.queryByText("Soft preview")).not.toBeInTheDocument();
  });

  it("Fit in Fast mode is not a soft preview (the proxy has more pixels than shown)", async () => {
    render(<Harness />);
    await screen.findByRole("img", { name: "Positive" });
    expect(screen.queryByText("Soft preview")).not.toBeInTheDocument();
  });

  it("Full quality shows the fast view and a chip until the first full render arrives, then full at any zoom", async () => {
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => `blob:${(b as Blob & { tag?: string }).tag ?? "x"}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const full = deferred<Blob>();
    const tagged = (tag: string) => Object.assign(new Blob([tag]), { tag });
    const spy = vi.spyOn(mockApi, "renderView").mockImplementation(async (_r, _f, v) =>
      v.source === "full" ? full.promise : tagged("proxy"),
    );
    render(<Harness initial={1} full />);
    await waitFor(() => expect(views(spy)[0]?.source).toBe("full"));
    expect(screen.getByText("Loading full quality…")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("img", { name: "Positive" })).toHaveAttribute("src", "blob:proxy"));
    full.resolve(tagged("full"));
    await waitFor(() => expect(screen.queryByText("Loading full quality…")).not.toBeInTheDocument());
    expect(screen.getByRole("img", { name: "Positive" })).toHaveAttribute("src", "blob:full");
    const before = spy.mock.calls.length;
    fireEvent.doubleClick(document.querySelector(".cv-pic")!, { clientX: 10, clientY: 10 });
    expect(zoomNow()).toBe("fit");
    await waitFor(() => expect(spy.mock.calls.length).toBeGreaterThan(before));
    expect(views(spy).slice(before).every((v) => v.source === "full")).toBe(true);
    expect(lastOf(views(spy)).rect).toEqual([0, 0, 1, 1]);
  });

  it("Full quality on, next frame: the new frame's first calls are full", async () => {
    const spy = vi.spyOn(mockApi, "renderView");
    const { rerender } = render(<Viewer {...base} zoom="fit" full />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    spy.mockClear();
    rerender(<Viewer {...base} frameId="f2" zoom="fit" full />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.calls[0][1]).toBe("f2");
    expect(views(spy)[0].source).toBe("full");
    expect(spy.mock.calls.filter((c) => (c[2] as ViewRequest).mode === "positive" && c[1] === "f2")[0][2]).toMatchObject({ source: "full" });
  });

  it("a rejected full render says so and keeps the fast view", async () => {
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => `blob:${(b as Blob & { tag?: string }).tag ?? "x"}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const tagged = (tag: string) => Object.assign(new Blob([tag]), { tag });
    vi.spyOn(mockApi, "renderView").mockImplementation(async (_r, _f, v) => {
      if (v.source === "full") throw new Error("no original");
      return tagged("proxy");
    });
    render(<Harness full />);
    expect(await screen.findByText("Full quality is not available for this frame")).toBeInTheDocument();
    expect(screen.queryByText("Loading full quality…")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("img", { name: "Positive" })).toHaveAttribute("src", "blob:proxy"));
  });
});

// On an iPad the root is scaled down (here by half): pointer positions are in screen pixels, the
// stage and the picture in layout pixels (still 1600 x 1200 unmeasured).
describe("Viewer under a scaled root", () => {
  beforeEach(() => setRootScale(0.5));
  afterEach(() => setRootScale(1));

  it("a pan of N screen pixels moves the view N / scale layout pixels", async () => {
    const spy = vi.spyOn(mockApi, "renderView");
    const { container } = render(<Harness initial={1} />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    const x0 = lastOf(views(spy)).rect[0];
    fireEvent.pointerDown(pic(container), { pointerId: 1, button: 0, clientX: 400, clientY: 300 });
    fireEvent.pointerMove(pic(container), { pointerId: 1, clientX: 300, clientY: 300 });
    fireEvent.pointerUp(pic(container), { pointerId: 1, clientX: 300, clientY: 300 });
    // 100 screen pixels are 200 layout pixels: 200 frame pixels at 100%.
    await waitFor(() => expect(lastOf(views(spy)).rect[0]).toBeCloseTo(x0 + 200 / 6400, 6));
  });

  it("the wheel zooms about the point under the pointer", async () => {
    const spy = vi.spyOn(mockApi, "renderView");
    const { container } = render(<Harness />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    // Screen (600, 150) is layout (1200, 300) in the 1600 x 1200 stage.
    fireEvent.wheel(stage(container), { deltaY: -100, clientX: 600, clientY: 150 });
    await waitFor(() => expect(lastOf(views(spy)).rect[2]).toBeLessThan(1));
    const s = Number(zoomNow());
    const [x, y, w, h] = lastOf(views(spy)).rect;
    expect(Math.abs(x + (1200 / 1600) * w - 0.75) * 6400 * s).toBeLessThan(1);
    expect(Math.abs(y + (300 / 1200) * h - 0.25) * 4800 * s).toBeLessThan(1);
  });

  it("double-click zooms about the clicked point", async () => {
    const spy = vi.spyOn(mockApi, "renderView");
    const { container } = render(<Harness />);
    // Screen (200, 150) is layout (400, 300): frame point (0.25, 0.25).
    fireEvent.doubleClick(pic(container), { clientX: 200, clientY: 150 });
    expect(zoomNow()).toBe("1");
    await waitFor(() => expect(lastOf(views(spy)).rect[2]).toBeCloseTo(0.25));
    const [x, y, w, h] = lastOf(views(spy)).rect;
    expect(Math.abs(x + 0.25 * w - 0.25) * 6400).toBeLessThan(1);
    expect(Math.abs(y + 0.25 * h - 0.25) * 4800).toBeLessThan(1);
  });
});

const lastOf = <T,>(a: T[]): T => a[a.length - 1];
