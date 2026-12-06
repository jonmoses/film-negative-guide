import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import { mockApi, resetMock } from "../../api/mock";
import type { AdjustOverride, ViewRequest } from "../../api";
import { useStore, initialState } from "../../store";
import Viewer from "./Viewer";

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

  it("100% requests the full scan with a rect narrower than 1 and shows the loading note until it arrives", async () => {
    const full = deferred<Blob>();
    const spy = vi.spyOn(mockApi, "renderView").mockImplementation(async (_r, _f, view) =>
      view.source === "full" ? full.promise : new Blob(["proxy"], { type: "image/jpeg" }),
    );
    render(<Viewer {...base} zoom={1} />);
    await waitFor(() => expect(views(spy).some((v) => v.source === "full")).toBe(true));
    const v = views(spy).find((x) => x.source === "full")!;
    expect(v.rect[2]).toBeLessThan(1);
    expect(v.rect[2]).toBeGreaterThan(0);
    expect(screen.getByText("Loading full resolution…")).toBeInTheDocument();
    full.resolve(new Blob(["full"], { type: "image/jpeg" }));
    await waitFor(() => expect(screen.queryByText("Loading full resolution…")).not.toBeInTheDocument());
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
});
