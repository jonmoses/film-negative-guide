import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { mockApi, resetMock } from "../api/mock";
import { useStore, initialState } from "../store";
import ExportStep from "./ExportStep";

beforeEach(async () => {
  resetMock();
  const roll = await mockApi.getRoll("roll-1");
  const settings = await mockApi.getSettings();
  useStore.setState({ ...initialState, screen: "export", roll, selectedFrameId: "f1", settings });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const HQ = { name: "Highest Quality", builtin: true, format: "tiff", bit_depth: 16, quality: 100, long_edge: null, naming: "{name}" };

describe("ExportStep", () => {
  it("lists built-in presets with Highest Quality selected", () => {
    render(<ExportStep />);
    expect(screen.getByRole("radio", { name: "Highest Quality" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Social Media" })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: "Full-Size JPEG" })).not.toBeChecked();
    expect(screen.getByText("16-bit TIFF at full size, for further editing.")).toBeInTheDocument();
    expect(screen.getByText("JPEG, 2048 px on the long edge.")).toBeInTheDocument();
    expect(screen.getByText("JPEG at full size, quality 95.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export 11 frames" })).toBeEnabled();
  });

  it("main view and side panel are direct children of the app grid", () => {
    const { container } = render(<ExportStep />);
    const app = container.querySelector(".app")!;
    expect(app.querySelector(":scope > main.main-view.export-main")).not.toBeNull();
    expect(app.querySelector(":scope > aside.side-panel")).not.toBeNull();
    expect(app.querySelector(":scope > main .export-grid .export-thumb")).not.toBeNull();
  });

  it("Select none disables export; one checked reads Export 1 frame", () => {
    render(<ExportStep />);
    click("Select none");
    expect(screen.getByRole("button", { name: "Export 0 frames" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "_DSF0001.RAF" }));
    expect(screen.getByRole("button", { name: "Export 1 frame" })).toBeEnabled();
    click("Select all");
    expect(screen.getByRole("button", { name: "Export 11 frames" })).toBeEnabled();
  });

  it("exports with defaults", async () => {
    const spy = vi.spyOn(mockApi, "exportFrames");
    render(<ExportStep />);
    click("Export 11 frames");
    await waitFor(() => expect(screen.getByText(/Exported 11 files to/)).toBeInTheDocument(), { timeout: 3000 });
    expect(spy).toHaveBeenCalledWith("roll-1", Array.from({ length: 11 }, (_, i) => `f${i + 1}`), HQ, null, expect.any(Function));
  });

  it("customized Social Media exports as Custom", async () => {
    const spy = vi.spyOn(mockApi, "exportFrames");
    render(<ExportStep />);
    fireEvent.click(screen.getByRole("radio", { name: "Social Media" }));
    click("Customize");
    fireEvent.change(screen.getByLabelText("Quality"), { target: { value: "70" } });
    click("Export 11 frames");
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.calls[0][2]).toEqual({ name: "Custom", builtin: false, format: "jpeg", bit_depth: 8, quality: 70, long_edge: 2048, naming: "{name}" });
  });

  it("Customize fields follow format and resize", () => {
    render(<ExportStep />);
    fireEvent.click(screen.getByRole("radio", { name: "Social Media" }));
    click("Customize");
    expect(screen.getByLabelText("Quality")).toBeInTheDocument();
    expect(screen.queryByLabelText("Bit depth")).toBeNull();
    expect(screen.getByLabelText("Pixels")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Format"), { target: { value: "tiff" } });
    expect(screen.queryByLabelText("Quality")).toBeNull();
    expect(screen.getByLabelText("Bit depth")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Resize"), { target: { value: "full" } });
    expect(screen.queryByLabelText("Pixels")).toBeNull();
  });

  it("saves presets and shows rejections", async () => {
    const spy = vi.spyOn(mockApi, "saveExportPreset");
    render(<ExportStep />);
    click("Customize");
    click("Save as preset…");
    fireEvent.change(screen.getByLabelText("Preset name"), { target: { value: "Web small" } });
    click("Save");
    await waitFor(() => expect(screen.getByRole("radio", { name: "Web small" })).toBeInTheDocument());
    expect(spy.mock.calls[0][0]).toMatchObject({ name: "Web small", builtin: false });
    const row = screen.getByRole("radio", { name: "Web small" }).closest("li")!;
    expect(within(row as HTMLElement).getByRole("button", { name: "Delete" })).toBeInTheDocument();

    click("Save as preset…");
    fireEvent.change(screen.getByLabelText("Preset name"), { target: { value: "Social Media" } });
    click("Save");
    await waitFor(() => expect(screen.getByText("A built-in preset has that name")).toBeInTheDocument());
  });

  it("Choose folder sets destination", async () => {
    vi.spyOn(mockApi, "pickFolder").mockResolvedValue("/tmp/out");
    const spy = vi.spyOn(mockApi, "exportFrames");
    render(<ExportStep />);
    expect(screen.getByText("Roll's Exports folder")).toBeInTheDocument();
    click("Choose folder…");
    await waitFor(() => expect(screen.getByText("/tmp/out")).toBeInTheDocument());
    click("Export 11 frames");
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.calls[0][3]).toBe("/tmp/out");
  });

  it("Show in Finder reveals dest_dir", async () => {
    vi.spyOn(mockApi, "exportFrames").mockResolvedValue({ dest_dir: "/x/out", files: ["a.tif"], canceled: false });
    const spy = vi.spyOn(mockApi, "revealPath");
    render(<ExportStep />);
    click("Export 11 frames");
    await waitFor(() => expect(screen.getByRole("button", { name: "Show in Finder" })).toBeInTheDocument());
    click("Show in Finder");
    expect(spy).toHaveBeenCalledWith("/x/out");
  });
});
