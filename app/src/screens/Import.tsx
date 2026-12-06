import { useState } from "react";
import { api } from "../api";
import type { ImportOutcome, ImportTarget, Progress } from "../api";
import { useStore } from "../store";
import { JobProgress } from "./JobProgress";
import "./import.css";

export default function Import() {
  const goTo = useStore((s) => s.goTo);
  const setRoll = useStore((s) => s.setRoll);
  const selectFrame = useStore((s) => s.selectFrame);
  const [kind, setKind] = useState<"roll" | "loose">("roll");
  const [name, setName] = useState("");
  const [filmStock, setFilmStock] = useState("");
  const [paths, setPaths] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<Progress[]>([]);
  const [canceledLeft, setCanceledLeft] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<string[] | null>(null);

  const canImport = !busy && paths.length > 0 && (kind === "loose" || name.trim() !== "");

  const finish = (out: ImportOutcome) => {
    setRoll(out.roll);
    selectFrame(out.new_frame_ids[0] ?? null);
    goTo("frame");
  };

  const choose = async () => setPaths(await api.pickImportPaths());

  const run = async () => {
    const target: ImportTarget = kind === "roll" ? { kind: "roll", name: name.trim(), film_stock: filmStock.trim() } : { kind: "loose" };
    setBusy(true);
    setError(null);
    setEvents([]);
    const doneIds = new Set<string>();
    const onProgress = (p: Progress) => {
      if (p.stage === "done" && p.frame_id) doneIds.add(p.frame_id);
      setEvents((cur) => [...cur, p]);
    };
    try {
      const out = await api.importFiles(paths, target, onProgress);
      if (out.canceled) {
        setRoll(out.roll);
        selectFrame(out.new_frame_ids[0] ?? null);
        setCanceledLeft(out.new_frame_ids.filter((id) => !doneIds.has(id)).length);
      } else if (out.skipped.length > 0) {
        setRoll(out.roll);
        selectFrame(out.new_frame_ids[0] ?? null);
        setSkipped(out.skipped);
      } else {
        finish(out);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (canceledLeft !== null) {
    return (
      <div className="import imp">
        <p>Import canceled. {canceledLeft} scans are not processed yet.</p>
        <div className="actions">
          <button className="primary" onClick={() => goTo("frame")}>Continue</button>
        </div>
      </div>
    );
  }

  if (skipped) {
    return (
      <div className="import imp">
        <p>Skipped {skipped.length} files that are not supported scans.</p>
        <div className="actions">
          <button className="primary" onClick={() => goTo("frame")}>Continue</button>
        </div>
      </div>
    );
  }

  if (busy && events.length > 0) {
    return (
      <JobProgress
        title="Developing"
        sub={`“${name.trim()}” · ${filmStock.trim()}`}
        events={events}
        rollId={[...events].reverse().find((e) => e.roll_id)?.roll_id ?? ""}
        onCancel={() => { void api.cancelJob("import"); }}
      />
    );
  }

  return (
    <div className="import imp">
      <h1>Import</h1>
      <fieldset>
        <label>
          <input type="radio" name="kind" checked={kind === "roll"} onChange={() => setKind("roll")} /> Import as a roll
        </label>
        <label>
          <input type="radio" name="kind" checked={kind === "loose"} onChange={() => setKind("loose")} /> Import as frames
        </label>
      </fieldset>
      {kind === "roll" && (
        <div className="fields">
          <label>
            Roll name
            <input type="text" required value={name} onChange={(e) => setName(e.currentTarget.value)} />
          </label>
          <label>
            Film stock
            <input type="text" placeholder="Kodak Gold 200" value={filmStock} onChange={(e) => setFilmStock(e.currentTarget.value)} />
          </label>
        </div>
      )}
      <div className="choose">
        <button className="tool" onClick={choose} disabled={busy}>Choose files…</button>
        {paths.length > 0 && <span>{paths.length} items selected</span>}
      </div>
      {busy && <progress />}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button className="tool quiet" onClick={() => goTo("library")} disabled={busy}>Cancel</button>
        <button className="primary" onClick={run} disabled={!canImport}>Import</button>
      </div>
    </div>
  );
}
