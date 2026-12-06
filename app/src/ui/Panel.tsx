import { useState, type ReactNode } from "react";

export function Panel({ side, children }: { side: "left" | "right"; children?: ReactNode }) {
  return <aside className={side === "left" ? "pan l" : "pan r"}>{children}</aside>;
}

/** The localStorage key that remembers whether a section is open: `fng.section.<screen>.<title>`. */
export const sectionKey = (screen: string, title: string) => `fng.section.${screen}.${title}`;

function readOpen(key: string | undefined, fallback: boolean): boolean {
  if (!key) return fallback;
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "open";
  } catch {
    return fallback;
  }
}

export interface SectionProps {
  title: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
  /** The title becomes a button that shows and hides the content. */
  collapsible?: boolean;
  defaultOpen?: boolean;
  /** Where the open state is remembered (see `sectionKey`). */
  storageKey?: string;
  /** Controlled open state; `onOpenChange` is called on a click. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function Section({ title, aside, children, collapsible = false, defaultOpen = true, storageKey, open, onOpenChange }: SectionProps) {
  const [own, setOwn] = useState(() => readOpen(storageKey, defaultOpen));
  const isOpen = !collapsible || (open ?? own);

  const toggle = () => {
    const next = !isOpen;
    if (storageKey) {
      try {
        localStorage.setItem(storageKey, next ? "open" : "closed");
      } catch {
        // Storage unavailable: keep the state for this session only.
      }
    }
    if (open === undefined) setOwn(next);
    onOpenChange?.(next);
  };

  if (!collapsible) {
    return (
      <section>
        <div className="hd">
          <span>{title}</span>
          {aside !== undefined && <span>{aside}</span>}
        </div>
        {children}
      </section>
    );
  }

  return (
    <section className={isOpen ? "open" : "closed"}>
      <div className="hd">
        <button type="button" className="hd-tog" aria-expanded={isOpen} onClick={toggle}>
          <span>{title}</span>
          <span className="hd-r">
            {aside !== undefined && <span aria-hidden="true">{aside}</span>}
            <span className="chev" aria-hidden="true">›</span>
          </span>
        </button>
      </div>
      {isOpen && children}
    </section>
  );
}

export function KeyValue({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="kv">
      {rows.map(([k, v], i) => (
        <div key={`${k}-${i}`} style={{ display: "contents" }}>
          <dt>{k}</dt>
          <dd title={v}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
