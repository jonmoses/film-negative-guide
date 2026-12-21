import { afterEach, describe, expect, it, vi } from "vitest";
import { detectPlatform, isIPad, joinPath, keyLabel, revealLabel, setPlatform } from "./platform";

const IPAD_DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

afterEach(() => {
  setPlatform("macos");
  vi.unstubAllGlobals();
});

describe("platform", () => {
  it("reads the platform from the web view's user agent", () => {
    expect(detectPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0")).toBe("windows");
    expect(detectPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)")).toBe("macos");
    expect(detectPlatform("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15")).toBe("linux");
  });

  it("labels shortcuts with ⌘ on macOS and Ctrl on Windows", () => {
    setPlatform("macos");
    expect([keyLabel("mod+C"), keyLabel("shift+mod+T"), keyLabel("shift")]).toEqual(["⌘C", "⌘⇧T", "⇧"]);
    setPlatform("windows");
    expect([keyLabel("mod+C"), keyLabel("shift+mod+T"), keyLabel("shift")]).toEqual(["Ctrl+C", "Ctrl+Shift+T", "Shift"]);
  });

  it("names the file manager and joins paths the platform's way", () => {
    setPlatform("macos");
    expect(revealLabel()).toBe("Show in Finder");
    expect(joinPath("/Users/a/out", "Roll")).toBe("/Users/a/out/Roll");
    expect(joinPath("/", "Roll")).toBe("/Roll");
    setPlatform("windows");
    expect(revealLabel()).toBe("Show in Explorer");
    expect(joinPath("C:\\Users\\Zoë\\out", "Roll")).toBe("C:\\Users\\Zoë\\out\\Roll");
    expect(joinPath("D:\\", "Roll")).toBe("D:\\Roll");
    expect(joinPath("…", "Gold", "Exports", "Web")).toBe("…\\Gold\\Exports\\Web");
  });

  it("tells an iPad from a Mac by touch points", () => {
    vi.stubGlobal("navigator", { userAgent: IPAD_DESKTOP_UA, maxTouchPoints: 5 });
    expect(isIPad()).toBe(true);
    expect(revealLabel()).toBe("Show in Files");
    vi.stubGlobal("navigator", { userAgent: IPAD_DESKTOP_UA, maxTouchPoints: 0 });
    expect(isIPad()).toBe(false);
    expect(revealLabel()).toBe("Show in Finder");
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15", maxTouchPoints: 5 });
    expect(isIPad()).toBe(true);
  });
});
