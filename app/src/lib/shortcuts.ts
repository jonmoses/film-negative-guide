import { useEffect, useRef } from "react";

/** "shift+mod+z", "mod+z", "ArrowLeft", "j": shift, then alt, then mod (Cmd or Ctrl), then the key. */
export function shortcutKey(e: KeyboardEvent): string {
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  return `${e.shiftKey ? "shift+" : ""}${e.altKey ? "alt+" : ""}${mod ? "mod+" : ""}${key}`;
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

/** Window key bindings. Events from inputs are ignored except for `mod+` combinations. */
export function useShortcuts(map: Record<string, (e: KeyboardEvent) => void>): void {
  const ref = useRef(map);
  ref.current = map;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod && isEditable(e.target)) return;
      const fn = ref.current[shortcutKey(e)];
      if (!fn) return;
      e.preventDefault();
      fn(e);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
