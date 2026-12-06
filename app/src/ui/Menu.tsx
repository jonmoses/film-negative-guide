import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

/** A plain item runs its action; a toggle shows a check mark while on; a radio is one of a set. */
export type MenuItem =
  | { kind?: "action"; label: string; hint?: string; disabled?: boolean; onSelect: () => void }
  | { kind: "toggle"; label: string; hint?: string; disabled?: boolean; checked: boolean; onSelect: () => void }
  | { kind: "radio"; label: string; hint?: string; disabled?: boolean; checked: boolean; onSelect: () => void }
  | { kind: "separator" };

export interface MenuProps {
  items: MenuItem[];
  label?: string;
  /** Which edge of the button the popup lines up with. */
  align?: "right" | "left";
}

const ROLES = { action: "menuitem", toggle: "menuitemcheckbox", radio: "menuitemradio" } as const;

/**
 * The "More ⋯" button and its popup. Escape, Tab or a click outside closes it;
 * arrow keys, Home and End move between items. The button carries a red dot
 * while any toggle in the menu is on.
 */
export function Menu({ items, label = "More", align = "right" }: MenuProps) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const anyOn = items.some((i) => i.kind === "toggle" && i.checked);

  const enabled = () => Array.from(list.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);

  useEffect(() => {
    if (!open) return;
    enabled()[0]?.focus();
    const onDown = (e: PointerEvent | MouseEvent) => {
      if (wrap.current && e.target instanceof Node && !wrap.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  const close = (focusButton: boolean) => {
    setOpen(false);
    if (focusButton) button.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = enabled();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    let next: number | null = null;
    if (e.key === "ArrowDown") next = at < 0 ? 0 : (at + 1) % all.length;
    else if (e.key === "ArrowUp") next = at < 0 ? all.length - 1 : (at - 1 + all.length) % all.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = all.length - 1;
    else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    } else if (e.key === "Tab") {
      close(false);
      return;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      // Keep the screen's arrow shortcuts from firing while the menu has focus.
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    all[next]?.focus();
  };

  return (
    <span className="menu-wrap" ref={wrap}>
      <button
        ref={button}
        type="button"
        className="tool menu-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        {label} ⋯{anyOn && <i className="menu-dot" aria-hidden="true" />}
      </button>
      {open && (
        <div ref={list} id={id} className={align === "left" ? "menu left" : "menu"} role="menu" aria-label={label} onKeyDown={onKeyDown}>
          {items.map((item, i) => {
            if (item.kind === "separator") return <hr key={`sep-${i}`} />;
            const kind = item.kind ?? "action";
            const checked = kind === "action" ? undefined : (item as { checked: boolean }).checked;
            return (
              <button
                key={`${item.label}-${i}`}
                type="button"
                role={ROLES[kind]}
                aria-checked={checked}
                disabled={item.disabled}
                tabIndex={-1}
                onClick={() => {
                  close(true);
                  item.onSelect();
                }}
              >
                <span className="chk" aria-hidden="true">{checked ? "✓" : ""}</span>
                <span className="lbl">{item.label}</span>
                {item.hint && <kbd aria-hidden="true">{item.hint}</kbd>}
              </button>
            );
          })}
        </div>
      )}
    </span>
  );
}
