import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import { resetMock } from "./api/mock";
import { useStore, initialState } from "./store";
import App from "./App";

beforeEach(() => {
  resetMock();
  localStorage.clear();
  useStore.setState({ ...initialState, whiteLight: true });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("App", () => {
  it("renders Library, opens a roll and reaches Export with the white light", async () => {
    const { container } = render(<App />);
    const root = () => container.firstElementChild as HTMLElement;
    fireEvent.click(await screen.findByText("Gold 200 Test"));
    expect(root()).toHaveAttribute("data-light", "safe");
    const tabs = await screen.findByRole("navigation", { name: "Steps" });
    fireEvent.click(within(tabs).getByRole("button", { name: "Export" }));
    expect(await screen.findByText(/of 11 selected$/)).toBeInTheDocument();
    expect(useStore.getState().screen).toBe("export");
    expect(root()).toHaveAttribute("data-light", "white");
  });

  it("has a window title bar above every screen that drags the window", async () => {
    const { container } = render(<App />);
    await screen.findByText("Gold 200 Test");
    const bar = container.querySelector(".titlebar") as HTMLElement;
    expect(bar).toHaveTextContent("Film Negative Guide");
    expect(bar).toHaveAttribute("data-tauri-drag-region");
    expect(container.firstElementChild?.firstElementChild).toBe(bar);
  });

  it("marks Library safe", async () => {
    const { container } = render(<App />);
    await screen.findByText("Gold 200 Test");
    expect(container.firstElementChild).toHaveAttribute("data-light", "safe");
  });

  it("marks a step safe when the white light is off", async () => {
    useStore.setState({ whiteLight: false });
    const { container } = render(<App />);
    fireEvent.click(await screen.findByText("Gold 200 Test"));
    await screen.findByRole("navigation", { name: "Steps" });
    expect(container.firstElementChild).toHaveAttribute("data-light", "safe");
  });
});
