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
