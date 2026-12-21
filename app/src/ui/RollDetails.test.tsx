import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { mockApi, resetMock } from "../api/mock";
import { useStore, initialState } from "../store";
import ColorStep from "../screens/ColorStep";
import FrameStep from "../screens/FrameStep";
import ExportStep from "../screens/ExportStep";
import { RollDetails, labelLine } from "./RollDetails";

beforeEach(async () => {
  resetMock();
  localStorage.clear();
  const roll = await mockApi.getRoll("roll-2");
  const settings = await mockApi.getSettings();
  useStore.setState({ ...initialState, screen: "color", roll, selectedFrameId: roll.frames[0].id, selectedIds: [roll.frames[0].id], settings });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const openMore = () => fireEvent.click(screen.getByRole("button", { name: /^More/ }));
const openDetails = () => {
  openMore();
  fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Roll details…" }));
  return screen.getByRole("dialog", { name: "Roll details" });
};
const title = () => document.querySelector(".top .ttl")?.textContent;
const sub = () => document.querySelector(".top .sub")?.textContent;

describe("labelLine", () => {
  it("joins the parts that are set", () => {
    expect(labelLine({ film_stock: "Kodak Portra 400", iso: 400 }, "Frame 1 of 36")).toBe("Kodak Portra 400 · ISO 400 · Frame 1 of 36");
    expect(labelLine({ film_stock: "", iso: 400 }, "Frame 1 of 36")).toBe("ISO 400 · Frame 1 of 36");
    expect(labelLine({ film_stock: "Kodak Gold 200", iso: null }, "Frame 2 of 11")).toBe("Kodak Gold 200 · Frame 2 of 11");
    expect(labelLine({ film_stock: "", iso: null }, "Frame 2 of 11")).toBe("Frame 2 of 11");
    expect(labelLine({ film_stock: "", iso: null })).toBe("");
  });
});

describe("Roll details dialog", () => {
  it("opens from the Color screen's More menu as a modal with the stored values", () => {
    render(<ColorStep />);
    const dialog = openDetails();
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByLabelText("Title")).toHaveValue("Lisbon");
    expect(within(dialog).getByLabelText("Film stock")).toHaveValue("Kodak Portra 400");
    expect(within(dialog).getByLabelText("ISO")).toHaveValue("400");
    expect(within(dialog).getByLabelText("Date shot")).toHaveValue("2026-11-02");
    expect(within(dialog).getByLabelText("Development notes")).toHaveValue("Lab: Carmencita, standard C-41, scanned at home");
    expect(within(dialog).getByLabelText("Title")).toHaveFocus();
  });

  it("Save calls setRollInfo and the screen shows the new title and labels", async () => {
    const spy = vi.spyOn(mockApi, "setRollInfo");
    render(<ColorStep />);
    expect(sub()).toBe("Kodak Portra 400 · ISO 400 · Frame 1 of 36");
    const dialog = openDetails();
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Lisbon at dusk" } });
    fireEvent.change(within(dialog).getByLabelText("Film stock"), { target: { value: "Kodak Portra 800" } });
    fireEvent.change(within(dialog).getByLabelText("ISO"), { target: { value: "800" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(spy).toHaveBeenCalledWith("roll-2", {
      name: "Lisbon at dusk", film_stock: "Kodak Portra 800", iso: 800, shot_on: "2026-11-02",
      dev_notes: "Lab: Carmencita, standard C-41, scanned at home",
    });
    expect(title()).toBe("Lisbon at dusk");
    expect(sub()).toBe("Kodak Portra 800 · ISO 800 · Frame 1 of 36");
    expect(useStore.getState().roll!.name).toBe("Lisbon at dusk");
    expect((await mockApi.getRoll("roll-2")).iso).toBe(800);
  });

  it("Cancel changes nothing and returns focus to the More button", () => {
    const spy = vi.spyOn(mockApi, "setRollInfo");
    render(<ColorStep />);
    const dialog = openDetails();
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Changed" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    expect(title()).toBe("Lisbon");
    expect(screen.getByRole("button", { name: /^More/ })).toHaveFocus();
  });

  it("Escape cancels without reaching the screen's shortcuts", () => {
    const spy = vi.spyOn(mockApi, "setRollInfo");
    const undo = vi.spyOn(useStore.getState(), "undo");
    render(<ColorStep />);
    const dialog = openDetails();
    const field = within(dialog).getByLabelText("Title");
    fireEvent.change(field, { target: { value: "Changed" } });
    fireEvent.keyDown(within(dialog).getByRole("button", { name: "Cancel" }), { key: "z", metaKey: true });
    expect(undo).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    expect(title()).toBe("Lisbon");
    expect(useStore.getState().roll!.name).toBe("Lisbon");
  });

  it("a click on the backdrop cancels; a click inside does not", () => {
    render(<ColorStep />);
    const dialog = openDetails();
    fireEvent.pointerDown(within(dialog).getByLabelText("Film stock"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.pointerDown(dialog.parentElement!);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Save is off while Title is empty", () => {
    render(<ColorStep />);
    const dialog = openDetails();
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(save).toBeEnabled();
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "  " } });
    expect(save).toBeDisabled();
  });

  it("Tab stays inside the dialog", () => {
    render(<ColorStep />);
    const dialog = openDetails();
    const save = within(dialog).getByRole("button", { name: "Save" });
    save.focus();
    fireEvent.keyDown(save, { key: "Tab" });
    expect(within(dialog).getByLabelText("Title")).toHaveFocus();
    fireEvent.keyDown(within(dialog).getByLabelText("Title"), { key: "Tab", shiftKey: true });
    expect(save).toHaveFocus();
  });

  it("shows the library's refusal and stays open", async () => {
    vi.spyOn(mockApi, "setRollInfo").mockRejectedValue(new Error("Date shot must be a date (YYYY-MM-DD)"));
    render(<ColorStep />);
    const dialog = openDetails();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Date shot must be a date (YYYY-MM-DD)");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("is offered in the Frame and Export More menus", async () => {
    render(<FrameStep />);
    expect(sub()).toBe("Kodak Portra 400 · ISO 400 · Frame 1 of 36");
    openDetails();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    cleanup();
    render(<ExportStep />);
    expect(sub()).toBe("Kodak Portra 400 · ISO 400");
    const dialog = openDetails();
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Lisbon II" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(title()).toBe("Lisbon II"));
  });

  it("is not offered for loose frames", async () => {
    await mockApi.importFiles(["/x/a.RAF"], { kind: "loose" }, () => {});
    const loose = await mockApi.getRoll("loose");
    useStore.setState({ roll: loose, selectedFrameId: loose.frames[0].id, selectedIds: [loose.frames[0].id] });
    render(<ColorStep />);
    openMore();
    expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: "Roll details…" })).toBeNull();
  });

  it("offers a stored ISO that is not one of the choices", () => {
    render(
      <RollDetails rollId="roll-2" initial={{ name: "R", film_stock: "", iso: 640, shot_on: null, dev_notes: "" }} onCancel={() => {}} onSaved={() => {}} />,
    );
    expect(screen.getByLabelText("ISO")).toHaveValue("640");
  });
});
