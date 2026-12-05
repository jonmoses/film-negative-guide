import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { mockApi, resetMock } from "../api/mock";
import { useStore, initialState } from "../store";
import FrameStep from "./FrameStep";

beforeEach(async () => {
  resetMock();
  const roll = await mockApi.getRoll("roll-1");
  useStore.setState({ ...initialState, screen: "frame", roll, selectedFrameId: "f1" });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("FrameStep", () => {
  it("shows summary and needs-review state", () => {
    render(<FrameStep />);
    expect(screen.getByText("Frame found on 2 of 3")).toBeInTheDocument();
    expect(screen.queryByText(/Could not find this frame reliably/)).not.toBeInTheDocument();
    const thumb = screen.getByRole("button", { name: "_DSF0003.RAF" });
    expect(within(thumb).getByText("Check")).toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: "_DSF0001.RAF" })).queryByText("Check")).not.toBeInTheDocument();
    fireEvent.click(thumb);
    expect(
      screen.getByText("Could not find this frame reliably. Drag the corners to the edges of the picture."),
    ).toBeInTheDocument();
  });

  it("rotates right in steps of 90", async () => {
    const spy = vi.spyOn(mockApi, "setGeometry");
    render(<FrameStep />);
    click("Rotate right");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0][0]).toBe("roll-1");
    expect(spy.mock.calls[0][1]).toBe("f1");
    expect(spy.mock.calls[0][2].rotation).toBe(90);
    expect(spy.mock.calls[0][2].status).toBe("confirmed");
    click("Rotate right");
    click("Rotate right");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(3));
    expect(spy.mock.calls[2][2].rotation).toBe(270);
    click("Rotate right");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(4));
    expect(spy.mock.calls[3][2].rotation).toBe(0);
    expect(useStore.getState().roll?.frames[0].geometry.status).toBe("confirmed");
  });

  it("flips", async () => {
    const spy = vi.spyOn(mockApi, "setGeometry");
    render(<FrameStep />);
    click("Flip");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0][2].flip_h).toBe(true);
  });

  it("moves a corner with the keyboard", async () => {
    const spy = vi.spyOn(mockApi, "setGeometry");
    render(<FrameStep />);
    const handle = screen.getByRole("slider", { name: "Top left corner" });
    handle.focus();
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    const g = spy.mock.calls[0][2];
    expect(g.corners[0][0]).toBeCloseTo(0.102, 10);
    expect(g.corners[0][1]).toBeCloseTo(0.1, 10);
    expect(g.status).toBe("confirmed");
  });

  it("finds the frame again", async () => {
    const back = { corners: [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]], inset: 0.02, rotation: 0, flip_h: false, status: "auto", confidence: 0.5 } as const;
    const spy = vi.spyOn(mockApi, "redetectFrame").mockResolvedValue(structuredClone(back) as never);
    render(<FrameStep />);
    click("Find frame again");
    await waitFor(() => expect(useStore.getState().roll?.frames[0].geometry).toEqual(back));
    expect(spy).toHaveBeenCalledWith("roll-1", "f1");
  });

  it("applies corners to all frames", async () => {
    const spy = vi.spyOn(mockApi, "applyGeometryToRoll");
    render(<FrameStep />);
    click("Use these corners for all frames");
    await waitFor(() => expect(spy).toHaveBeenCalledWith("roll-1", "f1"));
    await waitFor(() => expect(useStore.getState().roll?.frames[2].geometry.status).toBe("auto"));
  });

  it("goes to color", () => {
    render(<FrameStep />);
    click("Next: Color");
    expect(useStore.getState().screen).toBe("color");
  });
});
