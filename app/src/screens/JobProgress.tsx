import { useState } from "react";
import type { Id, Progress } from "../api";
import { KeyValue, ProgressRing, Thumb } from "../ui";
import { useCountdown } from "../lib/countdown";
import { formatClock, formatStage } from "../lib/format";
import "./import.css";

export interface JobProgressProps {
  title: string;
  sub: string;
  events: Progress[];
  rollId: Id;
  onCancel: () => void;
}

const ROWS = 8;

/** The "Developing" view: ring with the latest finished frame, countdown, stats and the file table. */
export function JobProgress({ title, sub, events, rollId, onCancel }: JobProgressProps) {
  const [canceling, setCanceling] = useState(false);
  const latest = events.length > 0 ? events[events.length - 1] : null;
  const shown = useCountdown(latest?.eta_ms ?? null);

  let lastDone: Progress | null = null;
  let auto = 0;
  let review = 0;
  const files = new Map<string, Progress>();
  for (const ev of events) {
    files.set(ev.file_name, ev);
    if (ev.stage === "done") {
      lastDone = ev;
      if (ev.status === "needs_review") review++;
      else if (ev.status !== null) auto++;
    }
  }

  const done = latest?.done ?? 0;
  const total = latest?.total ?? 0;
  const elapsed = latest?.elapsed_ms ?? 0;
  const speed = done > 0 ? `${(elapsed / 1000 / done).toFixed(1)} s / frame` : "–";

  const rows = [...files.values()];
  const curKey = latest ? latest.file_name : null;
  const cur = Math.max(0, rows.findIndex((r) => r.file_name === curKey));
  const from = Math.max(0, Math.min(cur - Math.floor(ROWS / 2), rows.length - ROWS));
  const visible = rows.slice(from, from + ROWS);

  let big: string;
  let unit = "";
  if (shown === null) big = "Estimating…";
  else if (shown >= 90_000) { big = String(Math.round(shown / 60_000)); unit = "minutes left"; }
  else { big = String(Math.round(shown / 1000)); unit = "seconds left"; }

  const cancel = () => {
    if (canceling) return;
    setCanceling(true);
    onCancel();
  };

  return (
    <div className="job">
      <div className="job-top">
        <span className="job-title">{title}</span>
        <span className="job-sub">{sub}</span>
        <span className="spacer" />
        <button className="tool" onClick={cancel}>{canceling ? "Canceling…" : "Cancel"}</button>
      </div>
      <div className="job-body">
        <div>
          <ProgressRing fraction={latest?.fraction ?? 0} size={200}>
            {lastDone?.frame_id && rollId && (
              <div className="job-cur" key={lastDone.frame_id}>
                <Thumb rollId={rollId} frameId={lastDone.frame_id} kind="positive" />
              </div>
            )}
          </ProgressRing>
          <div className="job-kv">
            <KeyValue rows={[
              ["Elapsed", formatClock(elapsed)],
              ["Speed", speed],
              ["Edges found", `${auto} auto · ${review} review`],
            ]} />
          </div>
        </div>
        <div className="job-main">
          <div className={shown === null ? "job-big est" : "job-big"}>{big}{unit && <small>{unit}</small>}</div>
          <div className="job-count">Frame {done} of {total}</div>
          <div className="job-files">
            {visible.map((r) => {
              const key = r.file_name;
              const cls = key === curKey ? "now" : r.stage === "done" || r.stage === "failed" ? "" : "q";
              const stageCls = r.stage === "done" ? "ok" : r.stage === "failed" ? "warn" : undefined;
              return (
                <div key={key} className={cls}>
                  <span>{r.file_name}</span>
                  <span className={stageCls}>{formatStage(r.stage)}</span>
                  <span>{r.frame_ms !== null ? `${(r.frame_ms / 1000).toFixed(1)}` : ""}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
