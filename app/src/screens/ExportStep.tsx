import { useState } from "react";
import { api } from "../api";
import type { ExportOutcome, ExportPreset, Id, Progress } from "../api";
import { useStore } from "../store";
import Stepper from "../components/Stepper";
import BlobImage from "../components/BlobImage";

const DESCRIPTIONS: Record<string, string> = {
  "Highest Quality": "16-bit TIFF at full size, for further editing.",
  "Social Media": "JPEG, 2048 px on the long edge.",
  "Full-Size JPEG": "JPEG at full size, quality 95.",
};

type Fields = Pick<ExportPreset, "format" | "bit_depth" | "quality" | "long_edge">;
const fieldsOf = (p: ExportPreset): Fields => ({ format: p.format, bit_depth: p.bit_depth, quality: p.quality, long_edge: p.long_edge });
const sameFields = (a: Fields, b: Fields) =>
  a.format === b.format && a.bit_depth === b.bit_depth && a.quality === b.quality && a.long_edge === b.long_edge;

export default function ExportStep() {
  const roll = useStore((s) => s.roll);
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const presets = settings?.export_presets ?? [];

  const [selected, setSelected] = useState<Set<Id>>(() => new Set(roll?.frames.map((f) => f.id) ?? []));
  const [presetName, setPresetName] = useState<string | null>(presets[0]?.name ?? null);
  const preset = presets.find((p) => p.name === presetName) ?? presets[0] ?? null;
  const [customOpen, setCustomOpen] = useState(false);
  const [fields, setFields] = useState<Fields | null>(preset ? fieldsOf(preset) : null);
  const [saving, setSaving] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [destDir, setDestDir] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [exporting, setExporting] = useState(false);
  const [outcome, setOutcome] = useState<ExportOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!roll) return null;

  const choosePreset = (p: ExportPreset) => {
    setPresetName(p.name);
    setFields(fieldsOf(p));
  };
  const update = (patch: Partial<Fields>) => setFields((f) => (f ? { ...f, ...patch } : f));

  const effective = (): ExportPreset | null => {
    if (!preset) return null;
    if (fields && !sameFields(fields, fieldsOf(preset))) return { name: "Custom", builtin: false, ...fields };
    return preset;
  };

  const toggle = (id: Id) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const ids = roll.frames.filter((f) => selected.has(f.id)).map((f) => f.id);
  const n = ids.length;

  const doExport = async () => {
    const p = effective();
    if (!p || n === 0) return;
    setExporting(true);
    setOutcome(null);
    setError(null);
    setProgress(null);
    try {
      const out = await api.exportFrames(roll.id, ids, p, destDir, setProgress);
      setOutcome(out);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setExporting(false);
    }
  };

  const savePreset = async () => {
    if (!fields) return;
    setSaveError(null);
    try {
      const s = await api.saveExportPreset({ name: saveName, builtin: false, ...fields });
      setSettings(s);
      setPresetName(saveName);
      setSaving(false);
      setSaveName("");
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    }
  };

  const deletePreset = async (name: string) => {
    const s = await api.deleteExportPreset(name);
    setSettings(s);
    if (presetName === name && s.export_presets[0]) choosePreset(s.export_presets[0]);
  };

  const pickFolder = async () => {
    const dir = await api.pickFolder();
    if (dir) setDestDir(dir);
  };

  return (
    <div className="app">
      <Stepper />
      <div className="export-body">
        <main className="export-main">
          <div className="export-actions">
            <button onClick={() => setSelected(new Set(roll.frames.map((f) => f.id)))}>Select all</button>
            <button onClick={() => setSelected(new Set())}>Select none</button>
          </div>
          <div className="export-grid">
            {roll.frames.map((frame) => (
              <label key={frame.id} className="export-thumb">
                <BlobImage load={() => api.renderPreview(roll.id, frame.id, 320)} deps={[roll.id, frame.id]} alt="" />
                <input type="checkbox" checked={selected.has(frame.id)} onChange={() => toggle(frame.id)} />
                {frame.file_name}
              </label>
            ))}
          </div>
        </main>
        <aside className="side-panel">
          <h2>Preset</h2>
          <ul className="preset-list">
            {presets.map((p) => (
              <li key={p.name}>
                <label>
                  <input type="radio" name="preset" checked={preset?.name === p.name} onChange={() => choosePreset(p)} />
                  {p.name}
                </label>
                {p.builtin ? <div className="hint">{DESCRIPTIONS[p.name]}</div> : <button onClick={() => deletePreset(p.name)}>Delete</button>}
              </li>
            ))}
          </ul>
          <button aria-expanded={customOpen} onClick={() => setCustomOpen((o) => !o)}>Customize</button>
          {customOpen && fields && (
            <div className="customize">
              <label>
                Format
                <select value={fields.format} onChange={(e) => update({ format: e.target.value as Fields["format"] })}>
                  <option value="jpeg">JPEG</option>
                  <option value="tiff">TIFF</option>
                </select>
              </label>
              {fields.format === "jpeg" && (
                <label>
                  Quality
                  <input type="number" min={1} max={100} value={fields.quality} onChange={(e) => update({ quality: Number(e.target.value) })} />
                </label>
              )}
              {fields.format === "tiff" && (
                <label>
                  Bit depth
                  <select value={fields.bit_depth} onChange={(e) => update({ bit_depth: Number(e.target.value) as 8 | 16 })}>
                    <option value={8}>8</option>
                    <option value={16}>16</option>
                  </select>
                </label>
              )}
              <label>
                Resize
                <select
                  value={fields.long_edge === null ? "full" : "long"}
                  onChange={(e) => update({ long_edge: e.target.value === "full" ? null : (preset?.long_edge ?? 2048) })}
                >
                  <option value="full">Full size</option>
                  <option value="long">Long edge</option>
                </select>
              </label>
              {fields.long_edge !== null && (
                <label>
                  Pixels
                  <input type="number" min={100} max={20000} value={fields.long_edge} onChange={(e) => update({ long_edge: Number(e.target.value) })} />
                </label>
              )}
              {saving ? (
                <div>
                  <label>
                    Preset name
                    <input type="text" value={saveName} onChange={(e) => setSaveName(e.target.value)} />
                  </label>
                  <button onClick={savePreset} disabled={!saveName.trim()}>Save</button>
                  <button onClick={() => { setSaving(false); setSaveError(null); }}>Cancel</button>
                  {saveError && <div role="alert">{saveError}</div>}
                </div>
              ) : (
                <button onClick={() => setSaving(true)}>Save as preset…</button>
              )}
            </div>
          )}
          <h2>Destination</h2>
          <div>{destDir ?? "Roll's Exports folder"}</div>
          <button onClick={pickFolder}>Choose folder…</button>
          {destDir !== null && <button onClick={() => setDestDir(null)}>Use default</button>}
          <button className="primary" disabled={n === 0 || exporting} onClick={doExport}>
            {n === 1 ? "Export 1 frame" : `Export ${n} frames`}
          </button>
          {exporting && progress && (
            <div>
              <progress value={progress.done} max={progress.total} />
              <div>{`Exporting ${progress.done} of ${progress.total}: ${progress.file_name}`}</div>
            </div>
          )}
          {outcome && (
            <div>
              <div>{`Exported ${outcome.files.length} files to ${outcome.dest_dir}`}</div>
              <button onClick={() => api.revealPath(outcome.dest_dir)}>Show in Finder</button>
            </div>
          )}
          {error && <div role="alert">{error}</div>}
        </aside>
      </div>
    </div>
  );
}
