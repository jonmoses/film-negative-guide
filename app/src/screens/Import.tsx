import { useState } from "react";
import { api } from "../api";
import type { ImportOutcome, ImportTarget, Progress } from "../api";
import { useStore } from "../store";

export default function Import() {
  const goTo = useStore((s) => s.goTo);
  const setRoll = useStore((s) => s.setRoll);
  const selectFrame = useStore((s) => s.selectFrame);
  const [kind, setKind] = useState<"roll" | "loose">("roll");
  const [name, setName] = useState("");
  const [filmStock, setFilmStock] = useState("");
  const [paths, setPaths] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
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
    setProgress(null);
    try {
      const out = await api.importFiles(paths, target, setProgress);
      if (out.skipped.length > 0) {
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

  if (skipped) {
    return (
      <div className="import">
        <p>Skipped {skipped.length} files that are not supported scans.</p>
        <button className="primary" onClick={() => goTo("frame")}>Continue</button>
      </div>
    );
  }

  return (
    <div className="import">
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
        <button onClick={choose} disabled={busy}>Choose files…</button>
        {paths.length > 0 && <span>{paths.length} items selected</span>}
      </div>
      {busy && progress && (
        <div className="progress">
          <progress value={progress.done} max={progress.total} />
          <span>Importing {progress.done} of {progress.total}: {progress.file_name}</span>
        </div>
      )}
      {busy && !progress && <progress />}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button onClick={() => goTo("library")} disabled={busy}>Cancel</button>
        <button className="primary" onClick={run} disabled={!canImport}>Import</button>
      </div>
    </div>
  );
}
