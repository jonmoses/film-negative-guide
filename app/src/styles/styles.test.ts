import { describe, it, expect } from "vitest";
// @ts-expect-error no @types/node in this package
import { readFileSync, readdirSync, statSync } from "node:fs";
// @ts-expect-error no @types/node in this package
import { join, relative } from "node:path";

// The test runs from app/, so app/src is under the working directory.
// @ts-expect-error no @types/node in this package
const SRC: string = join(process.cwd(), "src");

function cssFiles(dir: string): string[] {
  return (readdirSync(dir) as string[]).flatMap((name: string) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return cssFiles(p);
    return name.endsWith(".css") ? [p] : [];
  });
}

const files = cssFiles(SRC).map((p) => ({ name: (relative(SRC, p) as string).split("\\").join("/"), text: readFileSync(p, "utf8") as string }));

describe("styles", () => {
  it("finds the style sheets", () => {
    expect(files.map((f) => f.name)).toEqual(expect.arrayContaining(["styles/base.css", "styles/tokens.css", "screens/library.css"]));
  });

  it("use no italics", () => {
    expect(files.filter((f) => /italic/i.test(f.text)).map((f) => f.name)).toEqual([]);
  });

  it("use no uppercase labels", () => {
    expect(files.filter((f) => /uppercase/i.test(f.text)).map((f) => f.name)).toEqual([]);
  });

  it("use one typeface: no Fraunces, no monospace", () => {
    expect(files.filter((f) => /Fraunces|Plex Mono|monospace|serif;/i.test(f.text.replace(/sans-serif/g, ""))).map((f) => f.name)).toEqual([]);
  });

  it("take the palette from the Invertr icon, with the red turned down", () => {
    const tokens = files.find((f) => f.name === "styles/tokens.css")!.text;
    expect(tokens).toContain("--red: #dc5a40;");
    expect(tokens).toContain("--amber: #ffae4e;");
    expect(tokens).toContain("--ink: #f6e9d6;");
  });
});
