import { describe, it, expect } from "vitest";
import { rollFolderName } from "./rollFolder";

describe("rollFolderName", () => {
  it("matches the library sanitize rule", () => {
    expect(rollFolderName("A/B: C")).toBe("A-B- C");
    expect(rollFolderName("  Slab ")).toBe("Slab");
    expect(rollFolderName("   ")).toBe("Roll");
    expect(rollFolderName('a\\b*c?d"e<f>g|h\ti')).toBe("a-b-c-d-e-f-g-h-i");
  });
});
