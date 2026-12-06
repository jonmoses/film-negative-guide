import { describe, it, expect } from "vitest";
import { rollFolderName } from "./rollFolder";

describe("rollFolderName", () => {
  it("matches the library sanitize rule", () => {
    expect(rollFolderName("A/B: C")).toBe("A-B- C");
    expect(rollFolderName("  Slab ")).toBe("Slab");
    expect(rollFolderName("   ")).toBe("Roll");
    expect(rollFolderName('a\\b*c?d"e<f>g|h\ti')).toBe("a-b-c-d-e-f-g-h-i");
  });

  it("matches the Windows rules of portable_name", () => {
    expect(rollFolderName("Roll 1. . ")).toBe("Roll 1");
    expect(rollFolderName("..")).toBe("Untitled Roll");
    expect(rollFolderName(".hidden")).toBe(".hidden");
    expect(rollFolderName("CON")).toBe("CON-");
    expect(rollFolderName("nul.txt")).toBe("nul-.txt");
    expect(rollFolderName("Com1")).toBe("Com1-");
    expect(rollFolderName("lpt9 .x")).toBe("lpt9- .x");
    expect(rollFolderName("COM10")).toBe("COM10");
    expect(rollFolderName("Aux Roll")).toBe("Aux Roll");
    expect(Array.from(rollFolderName("é".repeat(150))).length).toBe(100);
    expect(rollFolderName(`${"a".repeat(99)}. x`)).toBe("a".repeat(99));
  });
});
