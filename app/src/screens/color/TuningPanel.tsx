import { useEffect, useState } from "react";
import { api } from "../../api";
import type { AnalysisView, ClipRule, Tuning } from "../../api";
import { useStore } from "../../store";
import { Segmented, Slider } from "../../ui";

export interface TuningPanelProps {
  view: AnalysisView | null;
  onTuned(): void;
}

const RULES: { value: ClipRule; label: string }[] = [
  { value: "offset", label: "Same offset" },
  { value: "width_fraction", label: "Same fraction of width" },
  { value: "pixel_share", label: "Same share of pixels" },
];

const ROWS: [string, string][] = [["R", "cr"], ["G", "cg"], ["B", "cb"]];
const pct = (v: number | undefined) => (v === undefined ? "—" : `${(v * 100).toFixed(1)}%`);

/** The engine's tuning (clip rule and edge percentile) and the per-channel edges it produced. */
export default function TuningPanel({ view, onTuned }: TuningPanelProps) {
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const loadSettings = useStore((s) => s.loadSettings);
  const tuning = settings?.tuning ?? null;
  // The percentile while its slider is dragged; it applies on release.
  const [edge, setEdge] = useState<number | null>(null);

  useEffect(() => {
    if (!settings) void loadSettings();
  }, [settings, loadSettings]);

  const apply = async (next: Tuning) => {
    await api.setTuning(next);
    const s = useStore.getState().settings;
    if (s) setSettings({ ...s, tuning: next });
    onTuned();
  };

  return (
    <div className="cv-tuning" role="group" aria-label="Tuning">
        <div className="cv-tuning-rule">
          {tuning ? (
            <Segmented label="Clip rule" options={RULES} value={tuning.clip_rule} onChange={(v) => void apply({ ...tuning, clip_rule: v })} />
          ) : (
            <span className="dim">Loading…</span>
          )}
        </div>
        {tuning && (
          <div className="cv-tuning-field">
            <Slider
              label="Edge percentile"
              value={edge ?? tuning.edge_percentile}
              min={0.01}
              max={5}
              step={0.01}
              decimals={2}
              neutral={0.1}
              onChange={setEdge}
              onCommit={(v) => {
                if (v === tuning.edge_percentile) setEdge(null);
                else void apply({ ...tuning, edge_percentile: v }).finally(() => setEdge(null));
              }}
            />
          </div>
        )}
        <table className="cv-table">
          <thead>
            <tr>
              <th />
              <th>Low</th>
              <th>High</th>
              <th>Black</th>
              <th>White</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map(([name, cls], i) => (
              <tr key={name}>
                <th className={cls}>{name}</th>
                <td>{pct(view?.lo[i])}</td>
                <td>{pct(view?.hi[i])}</td>
                <td>{pct(view?.black[i])}</td>
                <td>{pct(view?.white[i])}</td>
              </tr>
            ))}
          </tbody>
        </table>
    </div>
  );
}
