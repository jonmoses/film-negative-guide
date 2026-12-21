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
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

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
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Trip" } });
    expect(importBtn()).toBeEnabled();
  });

  it("imports as a roll", async () => {
    const spy = vi.spyOn(mockApi, "importFiles");
    render(<Import />);
    await chooseFiles();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Trip" } });
    fireEvent.click(importBtn());
    await waitFor(() => expect(useStore.getState().screen).toBe("frame"));
    expect(spy.mock.calls[0][1]).toEqual({ kind: "roll", name: "Trip", film_stock: "", iso: null, shot_on: null, dev_notes: "" });
    expect(useStore.getState().roll?.name).toBe("Trip");
    expect(useStore.getState().selectedFrameId).toBe(useStore.getState().roll?.frames[0].id);
  });

  it("imports as frames", async () => {
    const spy = vi.spyOn(mockApi, "importFiles");
    render(<Import />);
    fireEvent.click(screen.getByLabelText("Import as frames"));
    expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();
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
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Trip" } });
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
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Trip" } });
    fireEvent.click(importBtn());
    expect(await screen.findByText("Disk full")).toBeInTheDocument();
    expect(useStore.getState().screen).toBe("import");
  });
});

describe("Import roll labels", () => {
  const LABELS = ["Title", "Film stock", "ISO", "Date shot", "Development notes"];

  it("shows the five fields, in order, for a roll and none for loose frames", async () => {
    render(<Import />);
    const fields = LABELS.map((l) => screen.getByLabelText(l));
    for (let i = 1; i < fields.length; i++) {
      expect(fields[i - 1].compareDocumentPosition(fields[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(screen.getByLabelText("Film stock")).toHaveAttribute("placeholder", "Kodak Gold 200");
    expect(screen.getByLabelText("Date shot")).toHaveAttribute("type", "date");
    expect(screen.getByLabelText("Development notes").tagName).toBe("TEXTAREA");
    expect(screen.getByLabelText("Development notes")).toHaveAttribute("rows", "4");
    expect(screen.getByLabelText("Development notes")).toHaveAttribute("placeholder", "Lab, developer, push or pull, anything worth remembering");
    const iso = Array.from((screen.getByLabelText("ISO") as HTMLSelectElement).options).map((o) => o.textContent);
    expect(iso).toEqual(["—", "25", "50", "64", "100", "125", "160", "200", "250", "320", "400", "500", "800", "1600", "3200"]);
    fireEvent.click(screen.getByLabelText("Import as frames"));
    for (const l of LABELS) expect(screen.queryByLabelText(l)).toBeNull();
  });

  it("offers the stocks already in the library", async () => {
    render(<Import />);
    const list = screen.getByLabelText("Film stock").getAttribute("list")!;
    await waitFor(() => {
      const options = Array.from(document.getElementById(list)!.querySelectorAll("option")).map((o) => o.value);
      expect(options).toEqual(["Ilford HP5 Plus", "Kodak Gold 200", "Kodak Portra 400"]);
    });
  });

  it("passes all five labels in the target", async () => {
    const spy = vi.spyOn(mockApi, "importFiles");
    render(<Import />);
    await chooseFiles();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: " Coast " } });
    fireEvent.change(screen.getByLabelText("Film stock"), { target: { value: "Ektar 100" } });
    fireEvent.change(screen.getByLabelText("ISO"), { target: { value: "100" } });
    fireEvent.change(screen.getByLabelText("Date shot"), { target: { value: "2026-09-14" } });
    fireEvent.change(screen.getByLabelText("Development notes"), { target: { value: "Lab: Carmencita" } });
    fireEvent.click(importBtn());
    await waitFor(() => expect(useStore.getState().screen).toBe("frame"));
    expect(spy.mock.calls[0][1]).toEqual({
      kind: "roll", name: "Coast", film_stock: "Ektar 100", iso: 100, shot_on: "2026-09-14", dev_notes: "Lab: Carmencita",
    });
    const roll = useStore.getState().roll!;
    expect([roll.name, roll.iso, roll.shot_on, roll.dev_notes]).toEqual(["Coast", 100, "2026-09-14", "Lab: Carmencita"]);
  });

  it("keeps Import off while the title is empty or blank", async () => {
    render(<Import />);
    await chooseFiles();
    fireEvent.change(screen.getByLabelText("Film stock"), { target: { value: "Ektar 100" } });
    expect(importBtn()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "   " } });
    expect(importBtn()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Coast" } });
    expect(importBtn()).toBeEnabled();
  });
});

describe("Import progress", () => {
  async function start(paths = ["/x/a.RAF", "/x/b.RAF", "/x/c.RAF"]) {
    vi.spyOn(mockApi, "pickImportPaths").mockResolvedValue(paths);
    render(<Import />);
    fireEvent.click(screen.getByRole("button", { name: "Choose files…" }));
    await screen.findByText(`${paths.length} items selected`);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Trip" } });
    fireEvent.click(importBtn());
  }

  it("disables Import until files and a roll name", async () => {
    render(<Import />);
    expect(importBtn()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Trip" } });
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

describe("Import sources", () => {
  it("offers Files and Photos on iPad", async () => {
    vi.stubGlobal("navigator", { ...navigator, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", maxTouchPoints: 5 });
    const pick = vi.spyOn(mockApi, "pickImportPaths");
    render(<Import />);
    expect(screen.getByRole("button", { name: "Choose from Files" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose from Photos" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose files…" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Choose from Photos" }));
    await screen.findByText("2 items selected");
    expect(pick).toHaveBeenCalledWith("photos");
  });

  it("offers today's button on macOS", async () => {
    vi.stubGlobal("navigator", { ...navigator, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", maxTouchPoints: 0 });
    const pick = vi.spyOn(mockApi, "pickImportPaths");
    render(<Import />);
    expect(screen.queryByRole("button", { name: "Choose from Files" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Choose from Photos" })).toBeNull();
    await chooseFiles();
    expect(pick).toHaveBeenCalledWith("computer");
  });
});
