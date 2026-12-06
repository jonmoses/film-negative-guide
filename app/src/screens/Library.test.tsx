import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { mockApi, resetMock } from "../api/mock";
import { useStore, initialState } from "../store";
import Library from "./Library";
import Slider from "../components/Slider";

beforeEach(() => {
  resetMock();
  useStore.setState(initialState);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function renderLibrary() {
  await useStore.getState().loadSettings();
  render(<Library />);
  await screen.findByText("Gold 200 Test");
}

describe("Library", () => {
  it("lists rolls", async () => {
    await renderLibrary();
    expect(screen.getByText("Kodak Gold 200")).toBeInTheDocument();
    expect(screen.getByText("11 frames")).toBeInTheDocument();
  });

  it("opens a roll on click", async () => {
    await renderLibrary();
    fireEvent.click(screen.getByText("Gold 200 Test"));
    await waitFor(() => expect(useStore.getState().screen).toBe("color"));
    expect(useStore.getState().roll?.id).toBe("roll-1");
  });

  it("Import goes to import", async () => {
    await renderLibrary();
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(useStore.getState().screen).toBe("import");
  });

  it("shows empty text", async () => {
    vi.spyOn(mockApi, "listRolls").mockResolvedValue([]);
    render(<Library />);
    expect(await screen.findByText("No rolls yet. Import a roll of scans to begin.")).toBeInTheDocument();
  });

  it("Change… confirms and uses folder", async () => {
    vi.spyOn(mockApi, "pickFolder").mockResolvedValue("/tmp/lib");
    const set = vi.spyOn(mockApi, "setLibraryRoot");
    await renderLibrary();
    fireEvent.click(screen.getByRole("button", { name: "Change…" }));
    expect(await screen.findByText(/New imports will go to \/tmp\/lib\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Use this folder" }));
    await waitFor(() => expect(set).toHaveBeenCalledWith("/tmp/lib"));
    await waitFor(() => expect(useStore.getState().settings?.library_root).toBe("/tmp/lib"));
  });

  it("shows an unavailable library folder beside Change…", async () => {
    vi.spyOn(mockApi, "getLibraryProblem").mockResolvedValue("Library folder /Volumes/Film is not available");
    await renderLibrary();
    expect(await screen.findByText("Library folder /Volumes/Film is not available")).toBeInTheDocument();
  });

  it("shows no problem when the library folder is available", async () => {
    await renderLibrary();
    expect(screen.queryByText(/is not available/)).not.toBeInTheDocument();
  });

  it("Keep current does not set", async () => {
    vi.spyOn(mockApi, "pickFolder").mockResolvedValue("/tmp/lib");
    const set = vi.spyOn(mockApi, "setLibraryRoot");
    await renderLibrary();
    fireEvent.click(screen.getByRole("button", { name: "Change…" }));
    fireEvent.click(await screen.findByRole("button", { name: "Keep current" }));
    expect(set).not.toHaveBeenCalled();
    expect(screen.queryByText(/New imports will go to/)).not.toBeInTheDocument();
  });
});

describe("Slider", () => {
  it("double-click resets to 0", () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    render(<Slider label="Brightness" value={20} min={-100} max={100} step={1} onChange={onChange} onCommit={onCommit} />);
    fireEvent.doubleClick(screen.getByLabelText("Brightness"));
    expect(onChange).toHaveBeenCalledWith(0);
    expect(onCommit).toHaveBeenCalledWith(0);
  });
});
