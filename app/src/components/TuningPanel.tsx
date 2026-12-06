import { useEffect, useState } from "react";
import { api } from "../api";
import type { AnalysisView, ClipRule, Tuning } from "../api";
import { useStore } from "../store";

export interface TuningPanelProps {
  view: AnalysisView | null;
  onTuned(): void;
}

const RULES: [ClipRule, string][] = [
  ["offset", "Same offset"],
  ["width_fraction", "Same fraction of width"],
  ["pixel_share", "Same share of pixels"],
];

const ROWS = ["Red", "Green", "Blue"];
const pct = (v: number | undefined) => (v === undefined ? "" : `${(v * 100).toFixed(1)}%`);

export default function TuningPanel({ view, onTuned }: TuningPanelProps) {
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const loadSettings = useStore((s) => s.loadSettings);
  const tuning = settings?.tuning ?? null;
  const [percentile, setPercentile] = useState<string>(tuning ? String(tuning.edge_percentile) : "");

  useEffect(() => {
    if (!settings) void loadSettings();
  }, [settings, loadSettings]);

  useEffect(() => {
    if (tuning) setPercentile(String(tuning.edge_percentile));
  }, [tuning?.edge_percentile]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = async (next: Tuning) => {
    await api.setTuning(next);
    const s = useStore.getState().settings;
    if (s) setSettings({ ...s, tuning: next });
    onTuned();
  };

  const onPercentile = (raw: string) => {
    setPercentile(raw);
    const v = Number(raw);
    if (!tuning || raw.trim() === "" || !Number.isFinite(v) || v < 0.01 || v > 5) return;
    void apply({ ...tuning, edge_percentile: v });
  };

  return (
    <section className="tuning-panel" aria-label="Tuning">
      <h2>Tuning</h2>
      <fieldset>
        <legend>Clip rule</legend>
        {RULES.map(([value, label]) => (
          <label key={value}>
            <input
              type="radio"
              name="clip-rule"
              value={value}
              checked={tuning?.clip_rule === value}
              disabled={!tuning}
              onChange={() => tuning && void apply({ ...tuning, clip_rule: value })}
            />
            {label}
          </label>
        ))}
      </fieldset>
      <label className="tuning-field">
        Edge percentile
        <input
          type="number"
          min={0.01}
          max={5}
          step={0.01}
          value={percentile}
          disabled={!tuning}
          onChange={(e) => onPercentile(e.currentTarget.value)}
        />
      </label>
      <table>
        <thead>
          <tr>
            <th />
            <th>Low edge</th>
            <th>High edge</th>
            <th>Black</th>
            <th>White</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((name, i) => (
            <tr key={name}>
              <th>{name}</th>
              <td>{pct(view?.lo[i])}</td>
              <td>{pct(view?.hi[i])}</td>
              <td>{pct(view?.black[i])}</td>
              <td>{pct(view?.white[i])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
