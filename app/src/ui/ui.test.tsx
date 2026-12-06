import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { useState } from "react";
import { NumberField, Slider, Segmented, Filmstrip } from "./index";
import type { Frame, Id } from "../api";
import { useStore, initialState } from "../store";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("NumberField", () => {
  const setup = (props: Partial<Parameters<typeof NumberField>[0]> = {}) => {
    const onCommit = vi.fn();
    render(<NumberField label="Value" value={1} min={0} max={10} step={0.1} decimals={1} onCommit={onCommit} {...props} />);
    return { onCommit, input: screen.getByRole("textbox", { name: "Value" }) as HTMLInputElement };
  };

  it("clamps to max on Enter", () => {
    const { onCommit, input } = setup();
    fireEvent.change(input, { target: { value: "12" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith(10);
  });

  it("keeps the old value for a non-number", () => {
    const { onCommit, input } = setup();
    fireEvent.change(input, { target: { value: "abc" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit).not.toHaveBeenCalled();
    expect(input.value).toBe("1.0");
  });

  it("steps with ArrowUp", () => {
    const { onCommit, input } = setup();
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(onCommit).toHaveBeenCalledWith(1.1);
  });
});

describe("Slider", () => {
  it("double-click commits neutral", () => {
    const onCommit = vi.fn();
    render(<Slider label="Exposure" value={1.5} min={-3} max={3} step={0.05} decimals={2} neutral={0} onChange={() => {}} onCommit={onCommit} />);
    fireEvent.doubleClick(screen.getByRole("slider", { name: "Exposure" }));
    expect(onCommit).toHaveBeenCalledWith(0);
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
    geometry: { corners: [[0, 0], [1, 0], [1, 1], [0, 1]], inset: 0, rotation: 0, flip_h: false, status: "auto", confidence: 1, straighten: 0, flip_v: false },
    adjust: { vividness: 0, exposure: 0, brightness: 0, temperature: 0, tint: 0, black_trim: [0, 0, 0], white_trim: [0, 0, 0] },
    meta: null, exported_at: null,
  });
  const frames = [frame("f1"), frame("f2"), frame("f3")];
  useStore.setState({ ...initialState, roll: { id: "roll-1", kind: "roll", name: "R", film_stock: "", created_at: "", adjust: frames[0].adjust, frames } });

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
