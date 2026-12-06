import type { ReactNode } from "react";

export function Panel({ side, children }: { side: "left" | "right"; children?: ReactNode }) {
  return <aside className={side === "left" ? "pan l" : "pan r"}>{children}</aside>;
}

export function Section({ title, aside, children }: { title: ReactNode; aside?: ReactNode; children?: ReactNode }) {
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
