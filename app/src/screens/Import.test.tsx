import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { mockApi, resetMock } from "../api/mock";
import { useStore, initialState } from "../store";
import Import from "./Import";

beforeEach(() => {
  resetMock();
  useStore.setState({ ...initialState, screen: "import" });
  vi.spyOn(mockApi, "pickImportPaths").mockResolvedValue(["/x/a.RAF", "/x/b.RAF"]);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const importBtn = () => screen.getByRole("button", { name: "Import" });

async function chooseFiles() {
  fireEvent.click(screen.getByRole("button", { name: "Choose files…" }));
  await screen.findByText("2 items selected");
}

describe("Import", () => {
  it("enables Import after files and name", async () => {
    render(<Import />);
    expect(importBtn()).toBeDisabled();
    await chooseFiles();
    expect(importBtn()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Roll name"), { target: { value: "Trip" } });
    expect(importBtn()).toBeEnabled();
  });

  it("imports as a roll", async () => {
    const spy = vi.spyOn(mockApi, "importFiles");
    render(<Import />);
    await chooseFiles();
    fireEvent.change(screen.getByLabelText("Roll name"), { target: { value: "Trip" } });
    fireEvent.click(importBtn());
    await waitFor(() => expect(useStore.getState().screen).toBe("frame"));
    expect(spy.mock.calls[0][1]).toEqual({ kind: "roll", name: "Trip", film_stock: "" });
    expect(useStore.getState().roll?.name).toBe("Trip");
    expect(useStore.getState().selectedFrameId).toBe(useStore.getState().roll?.frames[0].id);
  });

  it("imports as frames", async () => {
    const spy = vi.spyOn(mockApi, "importFiles");
    render(<Import />);
    fireEvent.click(screen.getByLabelText("Import as frames"));
    expect(screen.queryByLabelText("Roll name")).not.toBeInTheDocument();
    await chooseFiles();
    fireEvent.click(importBtn());
    await waitFor(() => expect(useStore.getState().screen).toBe("frame"));
    expect(spy.mock.calls[0][1]).toEqual({ kind: "loose" });
  });

  it("shows skipped then continues", async () => {
    const orig = mockApi.importFiles;
    vi.spyOn(mockApi, "importFiles").mockImplementation(async (p, t, cb) => ({ ...(await orig(p, t, cb)), skipped: ["/x/notes.txt"] }));
    render(<Import />);
    await chooseFiles();
    fireEvent.change(screen.getByLabelText("Roll name"), { target: { value: "Trip" } });
    fireEvent.click(importBtn());
    expect(await screen.findByText("Skipped 1 files that are not supported scans.")).toBeInTheDocument();
    expect(useStore.getState().screen).toBe("import");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(useStore.getState().screen).toBe("frame");
  });

  it("shows error and stays", async () => {
    vi.spyOn(mockApi, "importFiles").mockRejectedValue(new Error("Disk full"));
    render(<Import />);
    await chooseFiles();
    fireEvent.change(screen.getByLabelText("Roll name"), { target: { value: "Trip" } });
    fireEvent.click(importBtn());
    expect(await screen.findByText("Disk full")).toBeInTheDocument();
    expect(useStore.getState().screen).toBe("import");
  });
});

describe("Import progress", () => {
  async function start(paths = ["/x/a.RAF", "/x/b.RAF", "/x/c.RAF"]) {
    vi.spyOn(mockApi, "pickImportPaths").mockResolvedValue(paths);
    render(<Import />);
    fireEvent.click(screen.getByRole("button", { name: "Choose files…" }));
    await screen.findByText(`${paths.length} items selected`);
    fireEvent.change(screen.getByLabelText("Roll name"), { target: { value: "Trip" } });
    fireEvent.click(importBtn());
  }

  it("disables Import until files and a roll name", async () => {
    render(<Import />);
    expect(importBtn()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Roll name"), { target: { value: "Trip" } });
    expect(importBtn()).toBeDisabled();
    await chooseFiles();
    expect(importBtn()).toBeEnabled();
  });

  it("raises the ring and shows the frame count", async () => {
    await start();
    const ring = await screen.findByRole("progressbar");
    const first = Number(ring.getAttribute("aria-valuenow"));
    expect(await screen.findByText("Frame 2 of 3")).toBeInTheDocument();
    expect(Number(screen.getByRole("progressbar").getAttribute("aria-valuenow"))).toBeGreaterThan(first);
    expect(screen.getByText("Developing")).toBeInTheDocument();
    expect(screen.getByText("“Trip” ·")).toBeInTheDocument();
  });

  it("counts review edges", async () => {
    const orig = mockApi.importFiles;
    vi.spyOn(mockApi, "importFiles").mockImplementation((p, t, cb) =>
      orig(p, t, (ev) => cb(ev.stage === "done" && ev.done === 1 ? { ...ev, status: "needs_review" } : ev)));
    await start();
    expect(await screen.findByText("0 auto · 1 review")).toBeInTheDocument();
  });

  it("cancels once and shows the canceled message", async () => {
    const spy = vi.spyOn(mockApi, "cancelJob");
    await start(["/x/a.RAF", "/x/b.RAF", "/x/c.RAF", "/x/d.RAF", "/x/e.RAF"]);
    await screen.findByText("Developing");
    const btn = screen.getByRole("button", { name: "Cancel" });
    fireEvent.click(btn);
    fireEvent.click(screen.getByRole("button", { name: "Canceling…" }));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith("import");
    expect(await screen.findByText(/^Import canceled\. \d+ scans are not processed yet\.$/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument();
  });

  it("shows the latest frame from the real roll and one row per file", async () => {
    const thumb = vi.spyOn(mockApi, "getThumbnail");
    await start();
    expect(await screen.findByText("Frame 1 of 3")).toBeInTheDocument();
    await waitFor(() => expect(thumb).toHaveBeenCalled());
    expect(thumb.mock.calls.every(([rollId]) => rollId !== "")).toBe(true);
    expect(screen.getAllByText("a.RAF")).toHaveLength(1);
    expect(screen.getAllByText("b.RAF")).toHaveLength(1);
  });

  it("goes to frame with the new frames after a full import", async () => {
    await start();
    await waitFor(() => expect(useStore.getState().screen).toBe("frame"), { timeout: 5000 });
    expect(useStore.getState().roll?.frames).toHaveLength(3);
  });
});
