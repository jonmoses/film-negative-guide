import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import type { AnalysisView } from "../../api";
import { PointsTable } from "./PointsTable";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const view: AnalysisView = {
  hist: [[], [], []], lo: [0.2, 0.25, 0.3], hi: [0.9, 0.75, 0.7],
  black: [0.3, 0.25, 0.3], white: [0.9, 0.75, 0.7], auto_black: [0.28, 0.25, 0.3], auto_white: [0.9, 0.75, 0.7],
  clip_low: [0.1, 0.2, 0.3], clip_high: [1.8, 1.1, 1.0],
};

const setup = () => {
  const onChange = vi.fn();
  const onCommit = vi.fn();
  render(<PointsTable view={view} blackTrim={[0.02, 0, 0]} whiteTrim={[0, 0, 0]} onChange={onChange} onCommit={onCommit} />);
  return { onChange, onCommit, slider: screen.getByRole("slider", { name: "Red black" }) };
};

describe("PointsTable", () => {
  it("has six point sliders and no typed fields", () => {
    setup();
    for (const c of ["Red", "Green", "Blue"]) for (const p of ["black", "white"]) {
      expect(screen.getByRole("slider", { name: `${c} ${p}` })).toBeInTheDocument();
    }
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByRole("spinbutton")).toHaveLength(0);
    expect(screen.getByLabelText("Red black value")).toHaveTextContent("0.300");
    expect(screen.getByText("trim +.020")).toBeInTheDocument();
    expect(screen.getByText("Clip ▲ 1.8%")).toHaveClass("warn");
  });

  it("moving Red black commits the new point against the shown one", () => {
    const { onChange, onCommit, slider } = setup();
    fireEvent.change(slider, { target: { value: "0.31" } });
    expect(onChange).toHaveBeenLastCalledWith(0, "black", 0.31, 0.3);
    fireEvent.change(slider, { target: { value: "0.32" } });
    fireEvent.keyUp(slider, { key: "ArrowRight" });
    expect(onCommit).toHaveBeenCalledWith(0, "black", 0.32, 0.3);
  });

  it("a second move before the next analysis counts from the released point", () => {
    const { onCommit, slider } = setup();
    fireEvent.change(slider, { target: { value: "0.31" } });
    fireEvent.keyUp(slider, { key: "ArrowRight" });
    expect(screen.getByLabelText("Red black value")).toHaveTextContent("0.310");
    fireEvent.change(slider, { target: { value: "0.311" } });
    fireEvent.keyUp(slider, { key: "ArrowRight" });
    expect(onCommit).toHaveBeenLastCalledWith(0, "black", 0.311, 0.31);
  });

  it("double-click commits the automatic point", () => {
    const { onCommit, slider } = setup();
    fireEvent.doubleClick(slider);
    expect(onCommit).toHaveBeenCalledWith(0, "black", 0.28, 0.3);
  });
});
