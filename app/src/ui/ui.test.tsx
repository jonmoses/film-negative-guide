import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { useState } from "react";
import { Slider, Segmented, Filmstrip, Menu, Section, type MenuItem } from "./index";
import type { Frame, Id } from "../api";
import { useStore, initialState } from "../store";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("Slider", () => {
  it("double-click commits neutral", () => {
    const onCommit = vi.fn();
    render(<Slider label="Exposure" value={1.5} min={-3} max={3} step={0.05} decimals={2} neutral={0} onChange={() => {}} onCommit={onCommit} />);
    fireEvent.doubleClick(screen.getByRole("slider", { name: "Exposure" }));
    expect(onCommit).toHaveBeenCalledWith(0);
  });

  it("shows the value as a read-only readout, not a textbox", () => {
    render(<Slider label="Tint" value={12} min={-100} max={100} step={1} neutral={0} onChange={() => {}} onCommit={() => {}} />);
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByRole("spinbutton")).toHaveLength(0);
    const out = screen.getByLabelText("Tint value");
    expect(out.tagName).toBe("OUTPUT");
    expect(out).toHaveTextContent("12");
  });

  it("signs the readout when asked", () => {
    const show = (value: number) => {
      cleanup();
      render(<Slider label="Exposure" value={value} min={-3} max={3} step={0.05} decimals={2} neutral={0} signed onChange={() => {}} onCommit={() => {}} />);
      return screen.getByLabelText("Exposure value").textContent;
    };
    expect(show(0.35)).toBe("+0.35");
    expect(show(-0.5)).toBe("−0.50");
    expect(show(0)).toBe("0.00");
  });

  it("commits a keyboard move on key release", () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    render(<Slider label="Tint" value={0} min={-100} max={100} step={1} neutral={0} onChange={onChange} onCommit={onCommit} />);
    const s = screen.getByRole("slider", { name: "Tint" });
    fireEvent.change(s, { target: { value: "5" } });
    expect(onChange).toHaveBeenCalledWith(5);
    fireEvent.keyUp(s, { key: "ArrowRight" });
    expect(onCommit).toHaveBeenCalledWith(5);
  });
});

describe("Segmented", () => {
  it("calls onChange and marks the active option", () => {
    const onChange = vi.fn();
    render(<Segmented label="Zoom" options={[{ value: "fit", label: "Fit" }, { value: "100", label: "100%" }]} value="fit" onChange={onChange} />);
    expect(screen.getByRole("radio", { name: "Fit" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "100%" })).toHaveAttribute("aria-checked", "false");
    fireEvent.click(screen.getByRole("radio", { name: "100%" }));
    expect(onChange).toHaveBeenCalledWith("100");
  });
});

describe("Filmstrip", () => {
  const frame = (id: string): Frame => ({
    id, file_name: `${id}.RAF`, width: 10, height: 10,
    geometry: { corners: [[0, 0], [1, 0], [1, 1], [0, 1]], inset: 0, rotation: 0, flip_h: false, status: "auto", confidence: 1, straighten: 0, flip_v: false, orientation: "auto" },
    adjust: { vividness: 0, exposure: 0, brightness: 0, temperature: 0, tint: 0, black_trim: [0, 0, 0], white_trim: [0, 0, 0] },
    meta: null, exported_at: null,
  });
  const frames = [frame("f1"), frame("f2"), frame("f3")];
  useStore.setState({ ...initialState, roll: { id: "roll-1", kind: "roll", name: "R", film_stock: "", iso: null, shot_on: null, dev_notes: "", created_at: "", adjust: frames[0].adjust, frames } });

  function Harness({ onSelect }: { onSelect: (id: Id, ids: Id[]) => void }) {
    const [sel, setSel] = useState<Id>("f1");
    const [ids, setIds] = useState<Id[]>(["f1"]);
    return (
      <Filmstrip
        frames={frames}
        selectedId={sel}
        selectedIds={ids}
        kind="positive"
        onSelect={(id, next) => { setSel(id); setIds(next); onSelect(id, next); }}
      />
    );
  }

  it("Cmd-click adds an id to selectedIds", () => {
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("option", { name: /02/ }), { metaKey: true });
    expect(onSelect).toHaveBeenLastCalledWith("f2", ["f1", "f2"]);
  });

  it("ArrowRight selects the next frame", () => {
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "ArrowRight" });
    expect(onSelect).toHaveBeenLastCalledWith("f2", ["f2"]);
  });
});

describe("Menu", () => {
  const items = (over: { run?: () => void; on?: boolean } = {}): MenuItem[] => [
    { kind: "toggle", label: "Grid", hint: "G", checked: !!over.on, onSelect: () => {} },
    { kind: "separator" },
    { label: "Copy settings", hint: "⌘C", onSelect: over.run ?? (() => {}) },
    { label: "Paste settings", onSelect: () => {} },
  ];
  const more = () => screen.getByRole("button", { name: /^More/ });

  it("opens a menu, runs a clicked item and closes", () => {
    const run = vi.fn();
    render(<Menu items={items({ run })} />);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(more());
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(more()).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("menuitem", { name: /Copy settings/ }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("closes on Escape and on a click outside", () => {
    render(<div><Menu items={items()} /><p>outside</p></div>);
    fireEvent.click(more());
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(more()).toHaveFocus();
    fireEvent.click(more());
    fireEvent.pointerDown(screen.getByText("outside"));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("moves between items with the arrow keys", () => {
    render(<Menu items={items()} />);
    fireEvent.click(more());
    const first = screen.getByRole("menuitemcheckbox", { name: /Grid/ });
    expect(first).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: /Copy settings/ })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowUp" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "End" });
    expect(screen.getByRole("menuitem", { name: /Paste settings/ })).toHaveFocus();
  });

  it("marks a toggle that is on and shows the dot on the button", () => {
    const { container, rerender } = render(<Menu items={items({ on: false })} />);
    expect(container.querySelector(".menu-dot")).toBeNull();
    rerender(<Menu items={items({ on: true })} />);
    expect(container.querySelector(".menu-dot")).not.toBeNull();
    fireEvent.click(more());
    expect(screen.getByRole("menuitemcheckbox", { name: /Grid/ })).toHaveAttribute("aria-checked", "true");
  });
});

describe("Section", () => {
  beforeEach(() => localStorage.clear());

  it("a collapsible section closed by default hides its content until the title is clicked", () => {
    render(<Section title="History" collapsible defaultOpen={false} storageKey="fng.section.test.History"><p>content</p></Section>);
    const title = screen.getByRole("button", { name: "History" });
    expect(title).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("content")).toBeNull();
    fireEvent.click(title);
    expect(screen.getByText("content")).toBeInTheDocument();
    expect(localStorage.getItem("fng.section.test.History")).toBe("open");
  });

  it("restores the open state from localStorage on the next mount", () => {
    localStorage.setItem("fng.section.test.History", "open");
    render(<Section title="History" collapsible defaultOpen={false} storageKey="fng.section.test.History"><p>content</p></Section>);
    expect(screen.getByText("content")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    cleanup();
    render(<Section title="History" collapsible defaultOpen={false} storageKey="fng.section.test.History"><p>content</p></Section>);
    expect(screen.queryByText("content")).toBeNull();
  });
});

describe("Slider drag speed", () => {
  it("starts from the current value and covers about a third of the range per track width", () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    render(<Slider label="Tint" value={10} min={-100} max={100} step={1} neutral={0} onChange={onChange} onCommit={onCommit} />);
    const range = screen.getByRole("slider", { name: "Tint" });
    range.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 10, right: 100, bottom: 10, x: 0, y: 0, toJSON: () => ({}) });
    // Pressing at the far right end does not jump the value there.
    fireEvent.pointerDown(range, { pointerId: 1, button: 0, clientX: 95 });
    expect(onChange).not.toHaveBeenCalled();
    // 20px on a 100px track is 20% of the pointer range, times 0.35: 7% of 200 = 14.
    fireEvent.pointerMove(range, { pointerId: 1, clientX: 115 });
    expect(onChange).toHaveBeenLastCalledWith(24);
    fireEvent.pointerUp(range, { pointerId: 1, clientX: 115 });
    expect(onCommit).toHaveBeenCalledWith(24);
  });
});
