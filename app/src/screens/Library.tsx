import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { RollSummary } from "../api";
import { useStore } from "../store";
import { Menu, ProgressBar, RollDetails, Segmented, Thumb, labelLine, type MenuItem } from "../ui";
import { formatBytes } from "../lib/format";
import { isIPad } from "../lib/platform";
import "./library.css";

type View = "wall" | "list";
type Sort = "newest" | "oldest" | "name";
const VIEW_KEY = "fng.libraryView";

function readView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "wall";
  } catch {
    return "wall";
  }
}

const day = (r: RollSummary) => r.scanned_at.slice(0, 10);
/** The date shot when set, else the date scanned. */
const dateLine = (r: RollSummary) => (r.shot_on ? `Shot ${r.shot_on}` : `Scanned ${day(r)}`);
const framed = (r: RollSummary) => r.frame_count - r.pending - r.needs_review;

function progressLine(r: RollSummary): string {
  let s = `${framed(r)} framed · ${r.adjusted} adjusted · ${r.exported} exported`;
  if (r.needs_review > 0) s += ` · ${r.needs_review} need review`;
  if (r.pending > 0) s += ` · ${r.pending} not processed`;
  return s;
}

function Cover({ r }: { r: RollSummary }) {
  const [a, b, c] = r.cover_frame_ids;
  return (
    <div className="lib-mat">
      {a && <Thumb rollId={r.id} frameId={a} kind="positive" />}
      {(b || c) && (
        <div>
          {b && <Thumb rollId={r.id} frameId={b} kind="positive" />}
          {c && <Thumb rollId={r.id} frameId={c} kind="positive" />}
        </div>
      )}
    </div>
  );
}

export default function Library() {
  const settings = useStore((s) => s.settings);
  const goTo = useStore((s) => s.goTo);
  const openRoll = useStore((s) => s.openRoll);
  const setSettings = useStore((s) => s.setSettings);
  const [all, setAll] = useState<RollSummary[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [view, setViewState] = useState<View>(readView);
  const [sort, setSort] = useState<Sort>("newest");
  const [editing, setEditing] = useState<RollSummary | null>(null);

  const reload = useCallback(() => {
    api.listRolls().then(setAll);
    api.getLibraryProblem().then(setProblem);
  }, []);
  useEffect(reload, [reload]);

  const setView = (v: View) => {
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      // Storage unavailable: keep the value for this session only.
    }
    setViewState(v);
  };

  const ipad = isIPad();
  const change = async () => {
    const path = await api.pickFolder();
    if (path) setPending(path);
  };
  const useFolder = async () => {
    if (!pending) return;
    const next = await api.setLibraryRoot(pending);
    setSettings(next);
    setPending(null);
    reload();
  };
  const open = (r: RollSummary) => openRoll(r.id, r.pending + r.needs_review > 0 ? "frame" : undefined);

  const rolls = useMemo(() => (all ?? []).filter((r) => r.kind === "roll"), [all]);
  const loose = all?.find((r) => r.kind === "loose" && r.frame_count > 0) ?? null;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hit = rolls.filter(
      (r) => !q || [r.name, r.film_stock, day(r), r.dev_notes, r.iso ? `ISO ${r.iso}` : "", r.shot_on ?? ""].some((s) => s.toLowerCase().includes(q)),
    );
    return [...hit].sort((x, y) =>
      sort === "name" ? x.name.localeCompare(y.name) : sort === "oldest" ? x.created_at.localeCompare(y.created_at) : y.created_at.localeCompare(x.created_at),
    );
  }, [rolls, query, sort]);
  const frames = rolls.reduce((n, r) => n + r.frame_count, 0);
  const bytes = rolls.reduce((n, r) => n + r.disk_bytes, 0);
  const sortItem = (value: Sort, label: string): MenuItem => ({ kind: "radio", label, checked: sort === value, onSelect: () => setSort(value) });
  const more: MenuItem[] = [
    sortItem("newest", "Newest first"),
    sortItem("oldest", "Oldest first"),
    sortItem("name", "By name"),
    // The iPad cannot pick a folder: it always uses its default library.
    ...(ipad ? [] : [{ kind: "separator" } as MenuItem, { label: "Change library folder…", onSelect: () => void change() }]),
  ];

  return (
    <div className="library">
      <header className="lib-top">
        <span className="lib-title">Rolls</span>
        <span className="lib-sub">{`${rolls.length} rolls · ${frames} frames · ${formatBytes(bytes)}`}</span>
        <span className="lib-sp" />
        <input className="lib-search" type="search" aria-label="Search" placeholder="Search rolls, stocks, dates" value={query} onChange={(e) => setQuery(e.target.value)} />
        <Segmented label="View" value={view} onChange={setView} options={[{ value: "wall", label: "Wall" }, { value: "list", label: "List" }]} />
        {loose && (
          <button type="button" className="tool" onClick={() => open(loose)}>{`Loose frames · ${loose.frame_count}`}</button>
        )}
        <Menu items={more} />
        <button type="button" className="primary" onClick={() => goTo("import")}>Import scans</button>
      </header>
      {problem && (
        <div className="lib-note">
          <span className="library-problem" role="alert">{problem}</span>
          {!ipad && <button type="button" className="tool" onClick={() => void change()}>Change library folder…</button>}
        </div>
      )}
      {pending && (
        <div className="lib-note confirm">
          <p>
            New imports will go to {pending}. Rolls already imported stay where they are and will not be listed.
            {settings?.library_root && <span className="dim">{` Current folder: ${settings.library_root}`}</span>}
          </p>
          <button type="button" className="primary" onClick={useFolder}>Use this folder</button>
          <button type="button" className="tool" onClick={() => setPending(null)}>Keep current</button>
        </div>
      )}
      <div className="lib-body">
        {all && rolls.length === 0 && (
          <div className="empty">
            <img className="empty-mark" src="/invertr-mark.png" alt="" width={96} height={96} />
            <p>No rolls yet. Import a roll of scans to begin.</p>
          </div>
        )}
        {rolls.length > 0 && view === "wall" && (
          <div className="lib-wall">
            {shown.map((r) => (
              // The card opens the roll on a click anywhere but Details; the title is its keyboard button.
              <div key={r.id} className="lib-card" onClick={() => open(r)}>
                <Cover r={r} />
                <div className="lib-head">
                  <button type="button" className="lib-name" onClick={(e) => { e.stopPropagation(); open(r); }}>{r.name}</button>
                  <button type="button" className="tool quiet lib-details" aria-label={`Details: ${r.name}`} onClick={(e) => { e.stopPropagation(); setEditing(r); }}>Details</button>
                </div>
                <div className="lib-meta">
                  <div>{labelLine(r, `${r.frame_count} frames`)}</div>
                  <div>{progressLine(r)}</div>
                  <div>{`${dateLine(r)} · ${formatBytes(r.disk_bytes)}`}</div>
                </div>
                <ProgressBar fraction={r.frame_count ? (r.adjusted + r.exported) / (2 * r.frame_count) : 0} />
              </div>
            ))}
          </div>
        )}
        {rolls.length > 0 && view === "list" && (
          <table className="lib-table">
            <thead>
              <tr>
                <th>Name</th><th>Stock</th><th>ISO</th><th>Shot</th><th>Frames</th><th>Review</th><th>Adjusted</th><th>Exported</th><th>Scanned</th><th>Size</th><th><span className="vh">Details</span></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} onClick={() => open(r)}>
                  <td><button className="lib-link" onClick={(e) => { e.stopPropagation(); open(r); }}>{r.name}</button></td>
                  <td>{r.film_stock}</td>
                  <td>{r.iso ?? ""}</td>
                  <td>{r.shot_on ?? ""}</td>
                  <td>{r.frame_count}</td>
                  <td>{r.needs_review}</td>
                  <td>{r.adjusted}</td>
                  <td>{r.exported}</td>
                  <td>{day(r)}</td>
                  <td>{formatBytes(r.disk_bytes)}</td>
                  <td className="lib-act">
                    <button type="button" className="tool quiet lib-details" aria-label={`Details: ${r.name}`} onClick={(e) => { e.stopPropagation(); setEditing(r); }}>Details</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {editing && (
        <RollDetails
          rollId={editing.id}
          initial={editing}
          onCancel={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
        />
      )}
    </div>
  );
}
