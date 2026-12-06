import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { RollSummary } from "../api";
import { useStore } from "../store";

export default function Library() {
  const settings = useStore((s) => s.settings);
  const goTo = useStore((s) => s.goTo);
  const openRoll = useStore((s) => s.openRoll);
  const setSettings = useStore((s) => s.setSettings);
  const [rolls, setRolls] = useState<RollSummary[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const reload = useCallback(() => {
    api.listRolls().then(setRolls);
    api.getLibraryProblem().then(setProblem);
  }, []);
  useEffect(reload, [reload]);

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

  return (
    <div className="library">
      <header className="topbar">
        <h1>Film Negative Guide</h1>
        <button className="primary" onClick={() => goTo("import")}>Import</button>
      </header>
      <div className="library-body">
        <div className="library-root">
          <span>Library: {settings?.library_root}</span>
          <button onClick={change}>Change…</button>
          {problem && <span className="library-problem" role="alert">{problem}</span>}
        </div>
        {pending && (
          <div className="confirm">
            <p>New imports will go to {pending}. Rolls already imported stay where they are and will not be listed.</p>
            <button className="primary" onClick={useFolder}>Use this folder</button>
            <button onClick={() => setPending(null)}>Keep current</button>
          </div>
        )}
        {rolls && rolls.length === 0 && <p className="empty">No rolls yet. Import a roll of scans to begin.</p>}
        {rolls && rolls.length > 0 && (
          <ul className="roll-list">
            {rolls.map((r) => (
              <li key={r.id}>
                <button className="roll-row" onClick={() => openRoll(r.id)}>
                  <span className="roll-row-name">{r.name}</span>
                  <span>{r.film_stock}</span>
                  <span>{r.frame_count} frames</span>
                  <span>{r.created_at.slice(0, 10)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
