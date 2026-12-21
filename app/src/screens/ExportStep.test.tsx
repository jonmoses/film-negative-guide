import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { act, render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { mockApi, resetMock, setMockUnlock } from "../api/mock";
import { useStore, initialState } from "../store";
import ExportStep from "./ExportStep";
import { setPlatform } from "../lib/platform";

const ADJ = { vividness: 0, exposure: 0.5, brightness: 0, temperature: 0, tint: 0, black_trim: [0, 0, 0] as [number, number, number], white_trim: [0, 0, 0] as [number, number, number] };

beforeEach(async () => {
  resetMock();
  localStorage.clear();
  await mockApi.setFrameAdjust("roll-1", "f2", ADJ);
  await mockApi.setFrameAdjust("roll-1", "f5", { ...ADJ, exposure: 0, tint: 3 });
  const roll = await mockApi.getRoll("roll-1");
  const settings = await mockApi.getSettings();
  useStore.setState({ ...initialState, screen: "export", roll, selectedFrameId: "f1", settings });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const openMore = () => fireEvent.click(screen.getByRole("button", { name: /^More/ }));
const menuItem = (name: string) => within(screen.getByRole("menu")).getByRole("menuitem", { name });
const choose = (name: string) => {
  openMore();
  fireEvent.click(menuItem(name));
};
const HQ = { name: "Highest Quality", builtin: true, format: "tiff", bit_depth: 16, quality: 100, long_edge: null, naming: "{name}" };
const checked = () => screen.getAllByRole("checkbox").filter((c) => (c as HTMLInputElement).checked).map((c) => c.getAttribute("aria-label"));

describe("ExportStep", () => {
  it("toolbar selects all, none and counts", () => {
    render(<ExportStep />);
    expect(screen.getByText("11 of 11 selected")).toBeInTheDocument();
    click("None");
    expect(screen.getByText("0 of 11 selected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export 0 frames" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "01" }));
    expect(screen.getByRole("button", { name: "Export 1 frame" })).toBeEnabled();
    click("Select all");
    expect(screen.getByRole("button", { name: "Export 11 frames" })).toBeEnabled();
  });

  it("Adjusted only selects exactly the adjusted frames", () => {
    render(<ExportStep />);
    choose("Adjusted only");
    expect(checked()).toEqual(["02", "05"]);
    expect(screen.getByText("2 of 11 selected")).toBeInTheDocument();
  });

  it("pending frames cannot be selected", async () => {
    const roll = await mockApi.getRoll("roll-3");
    useStore.setState({ roll });
    render(<ExportStep />);
    expect(screen.getByRole("checkbox", { name: "12" })).toBeDisabled();
    expect(screen.getAllByText("Not processed")).toHaveLength(3);
    expect(screen.getByText("11 of 14 selected")).toBeInTheDocument();
  });

  it("changing Quality on a built-in shows modified and leaves it unchanged", async () => {
    const save = vi.spyOn(mockApi, "saveExportPreset");
    render(<ExportStep />);
    fireEvent.click(screen.getByRole("radio", { name: "Social Media" }));
    expect(screen.queryByText("modified ●")).toBeNull();
    fireEvent.change(screen.getByLabelText("Quality"), { target: { value: "70" } });
    expect(screen.getByText("modified ●")).toBeInTheDocument();
    const sm = useStore.getState().settings!.export_presets.find((p) => p.name === "Social Media")!;
    expect(sm.quality).toBe(85);
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: "Highest Quality" }));
    fireEvent.click(screen.getByRole("radio", { name: "Social Media" }));
    expect((screen.getByLabelText("Quality") as HTMLInputElement).value).toBe("85");
  });

  it("JPEG quality is a slider with a read-only readout, neutral at the preset's quality", async () => {
    const est = vi.spyOn(mockApi, "estimateExport");
    render(<ExportStep />);
    fireEvent.click(screen.getByRole("radio", { name: "Social Media" }));
    expect(screen.queryByRole("spinbutton", { name: "Quality" })).toBeNull();
    expect(screen.queryAllByRole("spinbutton").filter((e) => e.id === "xs-quality")).toHaveLength(0);
    const quality = screen.getByRole("slider", { name: "Quality" });
    expect(quality).toHaveAttribute("min", "1");
    expect(quality).toHaveAttribute("max", "100");
    expect(quality).toHaveAttribute("step", "1");
    expect(screen.getByLabelText("Quality value")).toHaveTextContent("85");
    expect(screen.getByLabelText("Quality value").tagName).toBe("OUTPUT");
    fireEvent.change(quality, { target: { value: "70" } });
    fireEvent.keyUp(quality, { key: "ArrowLeft" });
    expect(screen.getByLabelText("Quality value")).toHaveTextContent("70");
    expect(screen.getByText("modified ●")).toBeInTheDocument();
    await waitFor(() => expect(est.mock.calls.some((c) => c[2].quality === 70 && c[2].name === "Custom")).toBe(true));
    fireEvent.doubleClick(quality);
    expect(screen.getByLabelText("Quality value")).toHaveTextContent("85");
    expect(screen.queryByText("modified ●")).toBeNull();
    fireEvent.change(screen.getByLabelText("Format"), { target: { value: "tiff" } });
    expect(screen.queryByRole("slider", { name: "Quality" })).toBeNull();
  });

  it("fields follow format and long edge", () => {
    render(<ExportStep />);
    expect(screen.getByText("…/Gold 200 Test/Exports/Highest Quality")).toBeInTheDocument();
    expect(screen.getByLabelText("Bit depth")).toBeInTheDocument();
    expect(screen.queryByLabelText("Quality")).toBeNull();
    fireEvent.change(screen.getByLabelText("Format"), { target: { value: "jpeg" } });
    expect(screen.queryByLabelText("Bit depth")).toBeNull();
    expect(screen.getByLabelText("Quality")).toBeInTheDocument();
    expect(screen.queryByLabelText("Pixels")).toBeNull();
    fireEvent.change(screen.getByLabelText("Long edge"), { target: { value: "px" } });
    expect(screen.getByLabelText("Pixels")).toBeInTheDocument();
    expect(screen.getByText("sRGB")).toBeInTheDocument();
    click("File naming");
    expect(screen.getByLabelText("Naming")).toHaveAttribute("placeholder", "{name}");
    expect(screen.getByText("{name} {roll} {frame}")).toBeInTheDocument();
  });

  it("shows the estimate's total and per-frame sizes", async () => {
    const spy = vi.spyOn(mockApi, "estimateExport").mockResolvedValue({
      files: 11, bytes: 1_180_000_000, free_bytes: 412_000_000_000,
      frames: Array.from({ length: 11 }, (_, i) => ({ frame_id: `f${i + 1}`, width: 4980, height: 4960, bytes: 148_000_000 })),
    });
    render(<ExportStep />);
    await waitFor(() => expect(screen.getByText("≈ 1.18 GB")).toBeInTheDocument());
    expect(screen.getByText("412 GB")).toBeInTheDocument();
    expect(screen.getAllByText("4980×4960")).toHaveLength(11);
    expect(screen.getAllByText("148 MB")).toHaveLength(11);
    expect(screen.getAllByText("TIFF 16")).not.toHaveLength(0);
    expect(screen.queryByText("Not enough free space")).toBeNull();
    expect(spy).toHaveBeenCalledWith("roll-1", Array.from({ length: 11 }, (_, i) => `f${i + 1}`), HQ);
  });

  it("warns when free space is short", async () => {
    vi.spyOn(mockApi, "estimateExport").mockResolvedValue({ files: 11, bytes: 2_000_000_000, free_bytes: 1_000_000_000, frames: [] });
    render(<ExportStep />);
    await waitFor(() => expect(screen.getByText("Not enough free space")).toBeInTheDocument());
    expect(screen.getByText("Not enough free space")).toHaveClass("warn");
  });

  it("Export 2 frames passes the ids and the edited preset with naming", async () => {
    const spy = vi.spyOn(mockApi, "exportFrames");
    render(<ExportStep />);
    choose("Adjusted only");
    click("File naming");
    fireEvent.change(screen.getByLabelText("Naming"), { target: { value: "{roll}-{frame}" } });
    click("Export 2 frames");
    await waitFor(() => expect(screen.getByText("Exported 2 files")).toBeInTheDocument(), { timeout: 3000 });
    expect(spy).toHaveBeenCalledWith("roll-1", ["f2", "f5"], { ...HQ, name: "Custom", builtin: false, naming: "{roll}-{frame}" }, null, false, expect.any(Function));
  });

  it("Cancel calls cancelJob and shows the canceled message", async () => {
    const spy = vi.spyOn(mockApi, "cancelJob");
    render(<ExportStep />);
    click("Export 11 frames");
    await waitFor(() => expect(screen.getByText(/^Writing \d+ of 11$/)).toBeInTheDocument());
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    click("Cancel");
    expect(spy).toHaveBeenCalledWith("export");
    await waitFor(() => expect(screen.getByText(/^Export canceled after \d+ files$/)).toBeInTheDocument(), { timeout: 3000 });
  });

  it("saves presets under a new name and shows rejections", async () => {
    render(<ExportStep />);
    openMore();
    expect(menuItem("Delete preset")).toBeDisabled();
    fireEvent.click(menuItem("Save as preset…"));
    fireEvent.change(screen.getByLabelText("Preset name"), { target: { value: "Web small" } });
    click("Save");
    await waitFor(() => expect(screen.getByRole("radio", { name: "Web small" })).toBeChecked());
    openMore();
    expect(menuItem("Delete preset")).toBeEnabled();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    choose("Save as preset…");
    fireEvent.change(screen.getByLabelText("Preset name"), { target: { value: "Social Media" } });
    click("Save");
    await waitFor(() => expect(screen.getByText("A built-in preset has that name")).toBeInTheDocument());
  });

  it("Delete preset in the menu deletes the chosen custom preset", async () => {
    const del = vi.spyOn(mockApi, "deleteExportPreset");
    render(<ExportStep />);
    choose("Save as preset…");
    fireEvent.change(screen.getByLabelText("Preset name"), { target: { value: "Web small" } });
    click("Save");
    await waitFor(() => expect(screen.getByRole("radio", { name: "Web small" })).toBeChecked());
    choose("Delete preset");
    await waitFor(() => expect(del).toHaveBeenCalledWith("Web small"));
    await waitFor(() => expect(screen.queryByRole("radio", { name: "Web small" })).toBeNull());
  });

  it("hides the naming field until File naming is opened; Adjusted only and Save as preset are in the menu", () => {
    render(<ExportStep />);
    expect(screen.queryByLabelText("Naming")).toBeNull();
    expect(screen.getByRole("button", { name: "File naming" })).toHaveAttribute("aria-expanded", "false");
    expect(within(screen.getByRole("toolbar", { name: "Selection" })).queryByRole("button", { name: "Adjusted only" })).toBeNull();
    expect(screen.queryByRole("button", { name: "+ new" })).toBeNull();
    openMore();
    expect(menuItem("Adjusted only")).toBeInTheDocument();
    expect(menuItem("Save as preset…")).toBeInTheDocument();
    click("File naming");
    expect(screen.getByLabelText("Naming")).toBeInTheDocument();
  });

  it("Choose folder sets the destination; Show in Finder reveals it", async () => {
    vi.spyOn(mockApi, "pickFolder").mockResolvedValue("/tmp/out");
    vi.spyOn(mockApi, "exportFrames").mockResolvedValue({ dest_dir: "/tmp/out", files: ["a.tif"], canceled: false });
    const reveal = vi.spyOn(mockApi, "revealPath");
    render(<ExportStep />);
    click("Choose…");
    await waitFor(() => expect(screen.getByText("/tmp/out")).toBeInTheDocument());
    click("Export 11 frames");
    await waitFor(() => expect(screen.getByText("Exported 1 files")).toBeInTheDocument());
    click("Show in Finder");
    expect(reveal).toHaveBeenCalledWith("/tmp/out");
  });

  it("on Windows: Show in Explorer, and the roll folder joins with a backslash", async () => {
    setPlatform("windows");
    vi.spyOn(mockApi, "pickFolder").mockResolvedValue("C:\\Users\\Zoë\\Out");
    vi.spyOn(mockApi, "exportFrames").mockResolvedValue({ dest_dir: "C:\\Users\\Zoë\\Out\\Gold 200 Test", files: ["a.tif"], canceled: false });
    const reveal = vi.spyOn(mockApi, "revealPath");
    render(<ExportStep />);
    click("Choose…");
    await waitFor(() => expect(screen.getByTestId("xs-final")).toHaveTextContent("C:\\Users\\Zoë\\Out\\Gold 200 Test"));
    click("Export 11 frames");
    await waitFor(() => expect(screen.getByText("Exported 1 files")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Show in Finder" })).toBeNull();
    click("Show in Explorer");
    expect(reveal).toHaveBeenCalledWith("C:\\Users\\Zoë\\Out\\Gold 200 Test");
  });

  it("no chosen folder: no Arrange switch and destDir null", async () => {
    const spy = vi.spyOn(mockApi, "exportFrames");
    render(<ExportStep />);
    expect(screen.queryByRole("radiogroup", { name: "Arrange" })).toBeNull();
    click("Export 11 frames");
    await waitFor(() => expect(screen.getByText("Exported 11 files")).toBeInTheDocument(), { timeout: 3000 });
    expect(spy.mock.calls[0][3]).toBeNull();
  });

  it("chosen folder: Roll folder by default, This folder goes straight in", async () => {
    vi.spyOn(mockApi, "pickFolder").mockResolvedValue("/tmp/out");
    const spy = vi.spyOn(mockApi, "exportFrames").mockResolvedValue({ dest_dir: "/tmp/out/Gold 200 Test", files: ["a.tif"], canceled: false });
    render(<ExportStep />);
    click("Choose…");
    await waitFor(() => expect(screen.getByRole("radiogroup", { name: "Arrange" })).toBeInTheDocument());
    expect(screen.getByRole("radio", { name: "Roll folder" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("xs-final")).toHaveTextContent(/^\/tmp\/out\/Gold 200 Test$/);
    click("Export 11 frames");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0][3]).toBe("/tmp/out");
    expect(spy.mock.calls[0][4]).toBe(true);
    await waitFor(() => expect(screen.getByText("Exported 1 files")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("radio", { name: "This folder" }));
    expect(screen.getByTestId("xs-final")).toHaveTextContent(/^\/tmp\/out$/);
    click("Export 11 frames");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(spy.mock.calls[1][4]).toBe(false);
  });

  it("restores the chosen folder and the Arrange choice after remounting", async () => {
    vi.spyOn(mockApi, "pickFolder").mockResolvedValue("/tmp/out");
    const first = render(<ExportStep />);
    click("Choose…");
    await waitFor(() => expect(screen.getByRole("radiogroup", { name: "Arrange" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("radio", { name: "This folder" }));
    first.unmount();
    render(<ExportStep />);
    expect(screen.getByRole("radio", { name: "This folder" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("xs-final")).toHaveTextContent(/^\/tmp\/out$/);
    click("Default");
    expect(localStorage.getItem("fng.export.dest")).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Arrange" })).toBeNull();
  });
  it("locked with a price: the unlock row, capped sizes and Restore purchase", async () => {
    setMockUnlock({ unlocked: false, price: "$19.99" });
    const est = vi.spyOn(mockApi, "estimateExport");
    render(<ExportStep />);
    await waitFor(() => expect(screen.getByText("Free version exports up to 1600 pixels.")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Unlock full size · $19.99" })).toBeInTheDocument();
    await waitFor(() => expect(est).toHaveBeenCalled());
    expect(est.mock.calls[est.mock.calls.length - 1][2].long_edge).toBe(1600);
    await waitFor(() => expect(screen.getAllByText(/^1600×\d+$/)).toHaveLength(11));
    openMore();
    expect(menuItem("Restore purchase")).toBeInTheDocument();
  });

  it("locked without a price: the button has no price", async () => {
    setMockUnlock({ unlocked: false, price: null });
    render(<ExportStep />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Unlock full size" })).toBeInTheDocument());
  });

  it("a successful purchase removes the row", async () => {
    setMockUnlock({ unlocked: false, price: "$19.99" });
    const buy = vi.spyOn(mockApi, "purchaseUnlock");
    render(<ExportStep />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Unlock full size · $19.99" })).toBeInTheDocument());
    click("Unlock full size · $19.99");
    await waitFor(() => expect(screen.queryByText("Free version exports up to 1600 pixels.")).toBeNull());
    expect(buy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /^Unlock full size/ })).toBeNull();
  });

  it("Restore with nothing to restore shows the message for 4 seconds", async () => {
    setMockUnlock({ unlocked: false, price: "$19.99" });
    render(<ExportStep />);
    await waitFor(() => expect(screen.getByText("Free version exports up to 1600 pixels.")).toBeInTheDocument());
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      choose("Restore purchase");
      await waitFor(() => expect(screen.getByText("No purchase found for this Apple Account.")).toBeInTheDocument());
      expect(screen.getByText("No purchase found for this Apple Account.")).toHaveClass("warn");
      expect(screen.getByText("Free version exports up to 1600 pixels.")).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(3800);
      expect(screen.getByText("No purchase found for this Apple Account.")).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(300));
      expect(screen.queryByText("No purchase found for this Apple Account.")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("unlocked: no row and no Restore purchase", async () => {
    setMockUnlock({ unlocked: true, price: "$19.99" });
    const get = vi.spyOn(mockApi, "getUnlock");
    render(<ExportStep />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByText("Free version exports up to 1600 pixels.")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Unlock full size/ })).toBeNull();
    openMore();
    expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: "Restore purchase" })).toBeNull();
  });

  it("on iPad: no folder choice; the default folder is Exports/<roll>", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)");
    render(<ExportStep />);
    expect(screen.queryByRole("button", { name: "Choose…" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Default" })).toBeNull();
    expect(screen.getByText("…/Exports/Gold 200 Test")).toBeInTheDocument();
  });

  it("on iPad: Save to Photos is on by default and saves the exported files", async () => {
    const ua = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)");
    // The backend returns bare file names next to the folder they were written to.
    vi.spyOn(mockApi, "exportFrames").mockResolvedValue({ dest_dir: "/docs/Exports", files: ["a.jpg"], canceled: false });
    const save = vi.spyOn(mockApi, "saveToPhotos");
    render(<ExportStep />);
    expect(screen.getByRole("button", { name: "Save to Photos" })).toHaveAttribute("aria-pressed", "true");
    click("Export 11 frames");
    await waitFor(() => expect(save).toHaveBeenCalledWith(["/docs/Exports/a.jpg"]));
    ua.mockRestore();
  });

  it("on iPad with Save to Photos off: nothing goes to Photos; elsewhere no toggle", async () => {
    render(<ExportStep />);
    expect(screen.queryByRole("button", { name: "Save to Photos" })).toBeNull();
    cleanup();
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)");
    vi.spyOn(mockApi, "exportFrames").mockResolvedValue({ dest_dir: "/docs/Exports", files: ["a.jpg"], canceled: false });
    const save = vi.spyOn(mockApi, "saveToPhotos");
    render(<ExportStep />);
    click("Save to Photos");
    expect(screen.getByRole("button", { name: "Save to Photos" })).toHaveAttribute("aria-pressed", "false");
    click("Export 11 frames");
    await waitFor(() => expect(screen.getByText("Exported 1 files")).toBeInTheDocument());
    expect(save).not.toHaveBeenCalled();
  });
});
