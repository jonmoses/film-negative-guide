/** The desktop platform the window runs on, read once from the web view's user agent (WebView2 on
 * Windows says "Windows NT", WKWebView on macOS says "Macintosh"); the browser/mock path reads the
 * browser's own. It decides the title bar, shortcut labels, path separators and the reveal wording. */
export type Platform = "macos" | "windows" | "linux";

export function detectPlatform(userAgent: string): Platform {
  if (/Windows/i.test(userAgent)) return "windows";
  if (/Macintosh|Mac OS X|iPhone|iPad/i.test(userAgent)) return "macos";
  return "linux";
}

let current: Platform = detectPlatform(typeof navigator === "undefined" ? "" : navigator.userAgent);

export function platform(): Platform {
  return current;
}

/** Tests switch platforms with this. */
export function setPlatform(p: Platform): void {
  current = p;
}

export const isMac = (): boolean => current === "macos";

/** True on an iPad: its user agent says "iPad", or, in the desktop-class mode iPadOS uses by
 * default, says "Macintosh" while reporting more than one touch point (a Mac reports 0). */
export function isIPad(): boolean {
  const nav = typeof navigator === "undefined" ? undefined : navigator;
  const ua = nav?.userAgent ?? "";
  if (ua.includes("iPad")) return true;
  return ua.includes("Macintosh") && (nav?.maxTouchPoints ?? 0) > 1;
}

/** A shortcut label: "mod+C" is "⌘C" on macOS and "Ctrl+C" elsewhere; "shift+mod+T" is "⌘⇧T" or
 * "Ctrl+Shift+T"; "shift" alone is "⇧" or "Shift". */
export function keyLabel(spec: string): string {
  const parts = spec.split("+");
  const key = parts[parts.length - 1];
  const mods = parts.slice(0, -1);
  if (spec === "shift") return isMac() ? "⇧" : "Shift";
  if (isMac()) {
    return `${mods.includes("mod") ? "⌘" : ""}${mods.includes("shift") ? "⇧" : ""}${key}`;
  }
  return [mods.includes("mod") ? "Ctrl" : null, mods.includes("shift") ? "Shift" : null, key].filter(Boolean).join("+");
}

/** The button that shows a file or folder in the system file manager. */
export function revealLabel(): string {
  if (isIPad()) return "Show in Files";
  if (current === "macos") return "Show in Finder";
  if (current === "windows") return "Show in Explorer";
  return "Show in Folder";
}

export function pathSeparator(): string {
  return current === "windows" ? "\\" : "/";
}

/** `dir` and `name` joined with the platform separator, without doubling one at the end of `dir`. */
export function joinPath(dir: string, ...names: string[]): string {
  const sep = pathSeparator();
  return names.reduce((acc, name) => (/[\\/]$/.test(acc) ? `${acc}${name}` : `${acc}${sep}${name}`), dir);
}
