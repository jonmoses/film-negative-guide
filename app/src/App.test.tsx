import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import { resetMock } from "./api/mock";
import { useStore, initialState } from "./store";
import App from "./App";
import { setPlatform } from "./lib/platform";

beforeEach(() => {
  resetMock();
  localStorage.clear();
  useStore.setState({ ...initialState });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("App", () => {
  it("renders Library, opens a roll and reaches Export", async () => {
    render(<App />);
    fireEvent.click(await screen.findByText("Gold 200 Test"));
    const tabs = await screen.findByRole("navigation", { name: "Steps" });
    fireEvent.click(within(tabs).getByRole("button", { name: "Export" }));
    expect(await screen.findByText(/of 11 selected$/)).toBeInTheDocument();
    expect(useStore.getState().screen).toBe("export");
    const now = screen.getByRole("navigation", { name: "Steps" });
    expect(within(now).getByRole("button", { name: "Export" })).toHaveAttribute("aria-current", "step");
  });

  it("has a window title bar above every screen that drags the window", async () => {
    const { container } = render(<App />);
    await screen.findByText("Gold 200 Test");
    const bar = container.querySelector(".titlebar") as HTMLElement;
    expect(bar).toHaveTextContent("Invertr");
    const mark = bar.querySelector("img") as HTMLImageElement;
    expect(mark).not.toBeNull();
    expect(mark).toHaveAttribute("alt", "");
    expect(bar.firstElementChild).toBe(mark);
    expect(bar).toHaveAttribute("data-tauri-drag-region");
    expect(container.firstElementChild?.firstElementChild).toBe(bar);
  });

  it("on iPad draws no title bar, though its web view reports a Mac", async () => {
    setPlatform("macos");
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)");
    const { container } = render(<App />);
    await screen.findByText("Gold 200 Test");
    expect(container.querySelector(".titlebar")).toBeNull();
    expect(container.firstElementChild?.firstElementChild).toHaveClass("app-screen");
  });

  it("on Windows keeps the native title bar: no drawn bar and no space for traffic lights", async () => {
    setPlatform("windows");
    const { container } = render(<App />);
    await screen.findByText("Gold 200 Test");
    expect(container.querySelector(".titlebar")).toBeNull();
    expect(container.querySelector("[data-tauri-drag-region]")).toBeNull();
    expect(container.firstElementChild?.firstElementChild).toHaveClass("app-screen");
  });

  it("has no white light: no data-light attribute and no White light switch", async () => {
    const { container } = render(<App />);
    fireEvent.click(await screen.findByText("Gold 200 Test"));
    await screen.findByRole("navigation", { name: "Steps" });
    expect(container.querySelector("[data-light]")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByText(/White light/i)).toBeNull();
  });
});
