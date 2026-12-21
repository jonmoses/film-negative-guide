import { afterEach, describe, expect, it, vi } from "vitest";

const opener = vi.hoisted(() => ({ revealItemInDir: vi.fn(async () => {}), openUrl: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/plugin-opener", () => opener);
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { tauriApi } from "./tauri";

afterEach(() => {
  vi.restoreAllMocks();
  opener.revealItemInDir.mockClear();
  opener.openUrl.mockClear();
});

describe("tauriApi.revealPath", () => {
  it("on a desktop reveals the folder in the file manager", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)");
    await tauriApi.revealPath("/Users/a/Exports");
    expect(opener.revealItemInDir).toHaveBeenCalledWith("/Users/a/Exports");
    expect(opener.openUrl).not.toHaveBeenCalled();
  });

  it("on iPad opens the folder in Files through shareddocuments://", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)");
    await tauriApi.revealPath("/var/mobile/Documents/Roll 1/Exports");
    expect(opener.openUrl).toHaveBeenCalledWith("shareddocuments:///var/mobile/Documents/Roll%201/Exports");
    expect(opener.revealItemInDir).not.toHaveBeenCalled();
  });
});
