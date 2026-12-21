import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { mockApi, resetMock } from "../api/mock";
import { useStore, initialState } from "../store";
import Library from "./Library";

beforeEach(() => {
  resetMock();
  localStorage.clear();
  useStore.setState(initialState);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const openMore = () => fireEvent.click(screen.getByRole("button", { name: /^More/ }));
const changeFolder = () => {
  openMore();
  fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Change library folder…" }));
};

async function renderLibrary() {
  await useStore.getState().loadSettings();
  render(<Library />);
  await screen.findByText("Gold 200 Test");
}

describe("Library", () => {
  it("lists rolls", async () => {
    await renderLibrary();
    expect(screen.getByText("Kodak Gold 200 · 11 frames")).toBeInTheDocument();
    expect(screen.getByText("9 framed · 0 adjusted · 0 exported · 2 need review")).toBeInTheDocument();
    expect(screen.getByText("Ilford HP5 Plus · ISO 800 · 14 frames")).toBeInTheDocument();
    expect(screen.getByText("11 framed · 0 adjusted · 0 exported · 3 not processed")).toBeInTheDocument();
    expect(screen.getByText("Kodak Portra 400 · ISO 400 · 36 frames")).toBeInTheDocument();
    expect(screen.getByText("36 framed · 5 adjusted · 12 exported")).toBeInTheDocument();
    expect(screen.getAllByText(/^Scanned \d{4}-\d{2}-\d{2} · /)).toHaveLength(1);
    expect(screen.getByText(/^Shot 2026-11-02 · /)).toBeInTheDocument();
    expect(screen.getByText(/^Shot 2026-11-28 · /)).toBeInTheDocument();
    expect(screen.getByText(/^3 rolls · 61 frames · /)).toBeInTheDocument();
  });

  it("search filters by stock", async () => {
    await renderLibrary();
    fireEvent.change(screen.getByPlaceholderText("Search rolls, stocks, dates"), { target: { value: "gold" } });
    expect(screen.getByText("Gold 200 Test")).toBeInTheDocument();
    expect(screen.queryByText("Lisbon")).not.toBeInTheDocument();
    expect(screen.queryByText("Harbor Walk")).not.toBeInTheDocument();
  });

  it("search also matches development notes, ISO and date shot", async () => {
    await renderLibrary();
    const search = screen.getByPlaceholderText("Search rolls, stocks, dates");
    const visible = () => Array.from(document.querySelectorAll(".lib-card .lib-name")).map((n) => n.textContent);
    fireEvent.change(search, { target: { value: "carmencita" } });
    expect(visible()).toEqual(["Lisbon"]);
    fireEvent.change(search, { target: { value: "ISO 800" } });
    expect(visible()).toEqual(["Harbor Walk"]);
    fireEvent.change(search, { target: { value: "2026-11-28" } });
    expect(visible()).toEqual(["Harbor Walk"]);
  });

  it("card shows stock, ISO and the date shot; a roll without labels keeps its plain lines", async () => {
    await renderLibrary();
    const card = screen.getByText("Lisbon").closest(".lib-card") as HTMLElement;
    expect(within(card).getByText("Kodak Portra 400 · ISO 400 · 36 frames")).toBeInTheDocument();
    expect(within(card).getByText(/^Shot 2026-11-02 · /)).toBeInTheDocument();
    expect(within(card).queryByText(/^Scanned /)).toBeNull();
    const gold = screen.getByText("Gold 200 Test").closest(".lib-card") as HTMLElement;
    expect(within(gold).getByText("Kodak Gold 200 · 11 frames")).toBeInTheDocument();
  });

  it("has no buttons inside buttons", async () => {
    await renderLibrary();
    expect(document.querySelectorAll("button button")).toHaveLength(0);
    fireEvent.click(screen.getByRole("radio", { name: "List" }));
    expect(document.querySelectorAll("button button")).toHaveLength(0);
  });

  it("Details opens the dialog with the stored labels, without opening the roll", async () => {
    await renderLibrary();
    fireEvent.click(screen.getByRole("button", { name: "Details: Lisbon" }));
    const dialog = await screen.findByRole("dialog", { name: "Roll details" });
    expect(within(dialog).getByLabelText("Title")).toHaveValue("Lisbon");
    expect(within(dialog).getByLabelText("Film stock")).toHaveValue("Kodak Portra 400");
    expect(within(dialog).getByLabelText("ISO")).toHaveValue("400");
    expect(within(dialog).getByLabelText("Date shot")).toHaveValue("2026-11-02");
    expect(within(dialog).getByLabelText("Development notes")).toHaveValue("Lab: Carmencita, standard C-41, scanned at home");
    expect(useStore.getState().screen).toBe("library");
    expect(useStore.getState().roll).toBeNull();
  });

  it("Save in the Library's dialog calls setRollInfo and the card shows the new title", async () => {
    const spy = vi.spyOn(mockApi, "setRollInfo");
    await renderLibrary();
    fireEvent.click(screen.getByRole("button", { name: "Details: Lisbon" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Lisbon, November" } });
    fireEvent.change(within(dialog).getByLabelText("ISO"), { target: { value: "800" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Lisbon, November")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(spy).toHaveBeenCalledWith("roll-2", {
      name: "Lisbon, November", film_stock: "Kodak Portra 400", iso: 800, shot_on: "2026-11-02",
      dev_notes: "Lab: Carmencita, standard C-41, scanned at home",
    });
    expect(screen.getByText("Kodak Portra 400 · ISO 800 · 36 frames")).toBeInTheDocument();
    expect(useStore.getState().screen).toBe("library");
  });

  it("Details in the list view opens the dialog and not the roll", async () => {
    await renderLibrary();
    fireEvent.click(screen.getByRole("radio", { name: "List" }));
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).toEqual(expect.arrayContaining(["ISO", "Shot"]));
    const row = screen.getByRole("button", { name: "Lisbon" }).closest("tr") as HTMLElement;
    expect(within(row).getByText("400")).toBeInTheDocument();
    expect(within(row).getByText("2026-11-02")).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Details: Lisbon" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(useStore.getState().roll).toBeNull();
  });

  it("sort Name orders alphabetically", async () => {
    await renderLibrary();
    openMore();
    fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitemradio", { name: "By name" }));
    const names = Array.from(document.querySelectorAll(".lib-card .lib-name")).map((n) => n.textContent);
    expect(names).toEqual(["Gold 200 Test", "Harbor Walk", "Lisbon"]);
  });

  it("List view shows a table and survives a remount", async () => {
    await renderLibrary();
    fireEvent.click(screen.getByRole("radio", { name: "List" }));
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(4);
    expect(localStorage.getItem("fng.libraryView")).toBe("list");
    cleanup();
    render(<Library />);
    await screen.findByText("Gold 200 Test");
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("opens a roll with frames to review in frame", async () => {
    await renderLibrary();
    fireEvent.click(screen.getByText("Gold 200 Test"));
    await waitFor(() => expect(useStore.getState().screen).toBe("frame"));
  });

  it("opens a roll on click", async () => {
    await renderLibrary();
    fireEvent.click(screen.getByText("Lisbon"));
    await waitFor(() => expect(useStore.getState().screen).toBe("color"));
    expect(useStore.getState().roll?.id).toBe("roll-2");
  });

  it("Import goes to import", async () => {
    await renderLibrary();
    fireEvent.click(screen.getByRole("button", { name: "Import scans" }));
    expect(useStore.getState().screen).toBe("import");
  });

  it("shows empty text", async () => {
    vi.spyOn(mockApi, "listRolls").mockResolvedValue([]);
    render(<Library />);
    expect(await screen.findByText("No rolls yet. Import a roll of scans to begin.")).toBeInTheDocument();
  });

  it("keeps Sort and Change library folder in the More menu, with no footer path button", async () => {
    await renderLibrary();
    expect(screen.queryByLabelText("Sort")).toBeNull();
    expect(screen.queryByRole("button", { name: "Change…" })).toBeNull();
    expect(document.querySelector(".lib-foot")).toBeNull();
    openMore();
    const menu = screen.getByRole("menu");
    expect(within(menu).getByRole("menuitemradio", { name: "Newest first" })).toHaveAttribute("aria-checked", "true");
    expect(within(menu).getByRole("menuitem", { name: "Change library folder…" })).toBeInTheDocument();
  });

  it("Change library folder confirms and uses folder", async () => {
    vi.spyOn(mockApi, "pickFolder").mockResolvedValue("/tmp/lib");
    const set = vi.spyOn(mockApi, "setLibraryRoot");
    await renderLibrary();
    changeFolder();
    expect(await screen.findByText(/New imports will go to \/tmp\/lib\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Use this folder" }));
    await waitFor(() => expect(set).toHaveBeenCalledWith("/tmp/lib"));
    await waitFor(() => expect(useStore.getState().settings?.library_root).toBe("/tmp/lib"));
  });

  it("shows an unavailable library folder as an alert with a way to change it", async () => {
    vi.spyOn(mockApi, "getLibraryProblem").mockResolvedValue("Library folder /Volumes/Film is not available");
    await renderLibrary();
    expect(await screen.findByRole("alert")).toHaveTextContent("Library folder /Volumes/Film is not available");
    expect(screen.getByRole("button", { name: "Change library folder…" })).toBeInTheDocument();
  });

  it("on iPad: no way to change the library folder", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)");
    vi.spyOn(mockApi, "getLibraryProblem").mockResolvedValue("Library folder /Volumes/Film is not available");
    await renderLibrary();
    expect(await screen.findByRole("alert")).toHaveTextContent("Library folder /Volumes/Film is not available");
    expect(screen.queryByRole("button", { name: "Change library folder…" })).toBeNull();
    openMore();
    expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: "Change library folder…" })).toBeNull();
  });

  it("shows no problem when the library folder is available", async () => {
    await renderLibrary();
    expect(screen.queryByText(/is not available/)).not.toBeInTheDocument();
  });

  it("Keep current does not set", async () => {
    vi.spyOn(mockApi, "pickFolder").mockResolvedValue("/tmp/lib");
    const set = vi.spyOn(mockApi, "setLibraryRoot");
    await renderLibrary();
    changeFolder();
    fireEvent.click(await screen.findByRole("button", { name: "Keep current" }));
    expect(set).not.toHaveBeenCalled();
    expect(screen.queryByText(/New imports will go to/)).not.toBeInTheDocument();
  });
});
