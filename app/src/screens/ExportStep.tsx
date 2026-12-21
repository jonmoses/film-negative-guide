import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import type { Adjust, ExportEstimate, ExportOutcome, ExportPreset, Frame, Id, Progress, UnlockState } from "../api";
import { useStore } from "../store";
import { Menu, Panel, ProgressBar, Section, Segmented, Slider, Thumb, ToggleButton, ToolButton, Toolbar, TopBar, labelLine, sectionKey, type MenuItem } from "../ui";
import { useRollDetails } from "./useRollDetails";
import { formatBytes, formatEta } from "../lib/format";
import { rollFolderName } from "../lib/rollFolder";
import { isIPad, joinPath, revealLabel } from "../lib/platform";
import "./export.css";

const ESTIMATE_MS = 200;
/** The free version's long edge, as `FREE_LONG_EDGE` in the backend's store.rs. */
const FREE_LONG_EDGE = 1600;
const NOTICE_MS = 4000;
const DEST_KEY = "fng.export.dest";
const ARRANGE_KEY = "fng.export.arrange";
type Arrange = "roll" | "flat";
const ARRANGE: { value: Arrange; label: string }[] = [
  { value: "roll", label: "Roll folder" },
  { value: "flat", label: "This folder" },
];
const load = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const store = (k: string, v: string | null) => {
  try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* storage unavailable */ }
};
const ZERO: Adjust = { vividness: 0, exposure: 0, brightness: 0, temperature: 0, tint: 0, black_trim: [0, 0, 0], white_trim: [0, 0, 0] };

type Fields = Pick<ExportPreset, "format" | "bit_depth" | "quality" | "long_edge" | "naming">;
const fieldsOf = (p: ExportPreset): Fields => ({ format: p.format, bit_depth: p.bit_depth, quality: p.quality, long_edge: p.long_edge, naming: p.naming });
const sameFields = (a: Fields, b: Fields) =>
  a.format === b.format && a.bit_depth === b.bit_depth && a.quality === b.quality && a.long_edge === b.long_edge && a.naming === b.naming;

const isPending = (f: Frame) => f.width === 0;
const isAdjusted = (f: Frame) => JSON.stringify(f.adjust) !== JSON.stringify(ZERO);
const pad2 = (n: number) => String(n).padStart(2, "0");
const formatLabel = (f: Fields) => (f.format === "tiff" ? `TIFF ${f.bit_depth}` : "JPEG");
const presetNote = (p: ExportPreset) =>
  p.format === "tiff" ? `TIFF ${p.bit_depth}` : p.long_edge !== null ? `JPEG ${p.long_edge}` : `JPEG q${p.quality}`;

export default function ExportStep() {
  const roll = useStore((s) => s.roll);
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const goTo = useStore((s) => s.goTo);
  const presets = settings?.export_presets ?? [];
  const details = useRollDetails();

  const [selected, setSelected] = useState<Set<Id>>(() => new Set(roll?.frames.filter((f) => !isPending(f)).map((f) => f.id) ?? []));
  const [presetName, setPresetName] = useState<string | null>(presets[0]?.name ?? null);
  const preset = presets.find((p) => p.name === presetName) ?? presets[0] ?? null;
  const [fields, setFields] = useState<Fields | null>(preset ? fieldsOf(preset) : null);
  const [saving, setSaving] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [destDir, setDestDirState] = useState<string | null>(() => load(DEST_KEY));
  const [arrange, setArrangeState] = useState<Arrange>(() => (load(ARRANGE_KEY) === "flat" ? "flat" : "roll"));
  const setDestDir = (d: string | null) => { setDestDirState(d); store(DEST_KEY, d); };
  const setArrange = (a: Arrange) => { setArrangeState(a); store(ARRANGE_KEY, a); };
  const [progress, setProgress] = useState<Progress | null>(null);
  const [exporting, setExporting] = useState(false);
  const [outcome, setOutcome] = useState<ExportOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [estimate, setEstimate] = useState<ExportEstimate | null>(null);
  const [unlock, setUnlock] = useState<UnlockState | null>(null);
  const [buying, setBuying] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [toPhotos, setToPhotos] = useState(true);
  const ipad = isIPad();

  useEffect(() => {
    let live = true;
    api.getUnlock().then((u) => live && setUnlock(u)).catch(() => {});
    return () => {
      live = false;
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, []);
  const locked = unlock !== null && !unlock.unlocked;

  const ids = roll ? roll.frames.filter((f) => selected.has(f.id) && !isPending(f)).map((f) => f.id) : [];
  const n = ids.length;
  const modified = !!(preset && fields && !sameFields(fields, fieldsOf(preset)));
  const effective: ExportPreset | null = preset && fields ? (modified ? { name: "Custom", builtin: false, ...fields } : preset) : null;
  // The free version writes at most FREE_LONG_EDGE pixels; the sizes shown are the ones it writes.
  const sized: ExportPreset | null = effective && locked
    ? { ...effective, long_edge: Math.min(effective.long_edge ?? FREE_LONG_EDGE, FREE_LONG_EDGE) }
    : effective;

  const estimateKey = JSON.stringify([roll?.id, ids, sized]);
  useEffect(() => {
    if (!roll || !sized || ids.length === 0) {
      setEstimate(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      api.estimateExport(roll.id, ids, sized).then((e) => live && setEstimate(e)).catch(() => live && setEstimate(null));
    }, ESTIMATE_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [estimateKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const perFrame = useMemo(() => new Map((estimate?.frames ?? []).map((f) => [f.frame_id, f])), [estimate]);

  if (!roll) {
    return (
      <div className="xs">
        <TopBar title="Invertr" step="export" onStep={goTo} />
      </div>
    );
  }

  const ready = roll.frames.filter((f) => !isPending(f));
  const choosePreset = (p: ExportPreset) => {
    setPresetName(p.name);
    setFields(fieldsOf(p));
  };
  const update = (patch: Partial<Fields>) => setFields((f) => (f ? { ...f, ...patch } : f));
  const toggle = (id: Id) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const doExport = async () => {
    if (!effective || n === 0) return;
    setExporting(true);
    setOutcome(null);
    setError(null);
    setProgress(null);
    try {
      const out = await api.exportFrames(roll.id, ids, effective, destDir, destDir !== null && arrange === "roll", setProgress);
      setOutcome(out);
      if (ipad && toPhotos && !out.canceled && out.files.length > 0) await api.saveToPhotos(out.files.map((f) => joinPath(out.dest_dir, f)));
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

  const showNotice = (text: string) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice(text);
    noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  };

  const buy = async () => {
    setBuying(true);
    setError(null);
    try {
      setUnlock(await api.purchaseUnlock());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBuying(false);
    }
  };

  const restore = async () => {
    setError(null);
    try {
      const u = await api.restorePurchases();
      setUnlock(u);
      if (!u.unlocked) showNotice("No purchase found for this Apple Account.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const pickFolder = async () => {
    const dir = await api.pickFolder();
    if (dir) setDestDir(dir);
  };

  const finalDir = destDir === null ? null : arrange === "roll" ? joinPath(destDir, rollFolderName(roll.name)) : destDir;
  const short = estimate && estimate.free_bytes !== null && estimate.bytes > estimate.free_bytes;
  const more: MenuItem[] = [
    { label: "Adjusted only", onSelect: () => setSelected(new Set(ready.filter(isAdjusted).map((f) => f.id))) },
    { kind: "separator" },
    { label: "Save as preset…", onSelect: () => setSaving(true), disabled: !fields },
    { label: "Delete preset", onSelect: () => preset && void deletePreset(preset.name), disabled: !preset || preset.builtin },
    ...details.items,
    ...(locked ? [{ kind: "separator" } as MenuItem, { label: "Restore purchase", onSelect: () => void restore() }] : []),
  ];

  return (
    <div className="xs">
      <TopBar
        title={roll.name}
        sub={labelLine(roll) || undefined}
        step="export"
        onStep={goTo}
        right={<button type="button" className="tool quiet" onClick={() => goTo("library")}>Library</button>}
      />
      <Toolbar label="Selection">
        <ToolButton onClick={() => setSelected(new Set(ready.map((f) => f.id)))}>Select all</ToolButton>
        <ToolButton onClick={() => setSelected(new Set())}>None</ToolButton>
        <span className="spacer" />
        <span className="mono dim">{`${n} of ${roll.frames.length} selected`}</span>
        <Menu items={more} />
      </Toolbar>
      <div className="xs-body">
        <div className="xs-grid">
          {roll.frames.map((frame, i) => {
            const pending = isPending(frame);
            const on = !pending && selected.has(frame.id);
            const est = on ? perFrame.get(frame.id) : undefined;
            return (
              <div key={frame.id} className={`ex${on ? " sel" : ""}${pending ? " pending" : ""}`}>
                {pending ? <div className="thm well" aria-hidden="true" /> : <Thumb rollId={roll.id} frameId={frame.id} kind="positive" />}
                <div>
                  <label>
                    <input type="checkbox" aria-label={pad2(i + 1)} checked={on} disabled={pending} onChange={() => toggle(frame.id)} />
                    {pad2(i + 1)}
                  </label>
                  <span className={locked && est ? "xs-cap" : undefined}>{pending ? "Not processed" : est ? `${est.width}×${est.height}` : "—"}</span>
                </div>
                {!pending && fields && (
                  <div>
                    <span>{formatLabel(fields)}</span>
                    <span>{est ? formatBytes(est.bytes) : "—"}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <Panel side="right">
          <Section title="Presets">
            <ul className="pre">
              {presets.map((p) => (
                <li key={p.name} className={preset?.name === p.name ? "on" : undefined}>
                  <label>
                    <input type="radio" name="preset" checked={preset?.name === p.name} onChange={() => choosePreset(p)} />
                    {p.name}
                  </label>
                  <small>{presetNote(p)}</small>
                </li>
              ))}
            </ul>
            {saving && (
              <div className="xs-save">
                <label>
                  Preset name
                  <input type="text" value={saveName} onChange={(e) => setSaveName(e.target.value)} />
                </label>
                <ToolButton onClick={() => void savePreset()} disabled={!saveName.trim()}>Save</ToolButton>
                <ToolButton onClick={() => { setSaving(false); setSaveError(null); }}>Cancel</ToolButton>
                {saveError && <div role="alert" className="warn">{saveError}</div>}
              </div>
            )}
          </Section>
          {fields && (
            <Section title="Settings" aside={modified ? "modified ●" : undefined}>
              <div className="xs-form">
                <label htmlFor="xs-format">Format</label>
                <select id="xs-format" value={fields.format} onChange={(e) => update({ format: e.target.value as Fields["format"] })}>
                  <option value="jpeg">JPEG</option>
                  <option value="tiff">TIFF</option>
                </select>
                {fields.format === "tiff" && (
                  <>
                    <label htmlFor="xs-depth">Bit depth</label>
                    <select id="xs-depth" value={fields.bit_depth} onChange={(e) => update({ bit_depth: Number(e.target.value) as 8 | 16 })}>
                      <option value={8}>8</option>
                      <option value={16}>16</option>
                    </select>
                  </>
                )}
                {fields.format === "jpeg" && (
                  <>
                    <Slider label="Quality" value={fields.quality} min={1} max={100} step={1} neutral={preset?.quality ?? fields.quality}
                      onChange={(v) => update({ quality: v })} onCommit={(v) => update({ quality: v })} />
                  </>
                )}
                <label htmlFor="xs-long">Long edge</label>
                <select id="xs-long" value={fields.long_edge === null ? "full" : "px"}
                  onChange={(e) => update({ long_edge: e.target.value === "full" ? null : (preset?.long_edge ?? 2048) })}>
                  <option value="full">Full size</option>
                  <option value="px">Pixels</option>
                </select>
                {fields.long_edge !== null && (
                  <>
                    <label htmlFor="xs-px">Pixels</label>
                    <input id="xs-px" type="number" min={100} max={20000} value={fields.long_edge}
                      onChange={(e) => update({ long_edge: Number(e.target.value) })} />
                  </>
                )}
                <span className="xs-k">Profile</span>
                <span className="mono">sRGB</span>
                <span className="xs-k">Folder</span>
                <span className="xs-folder">
                  {/* The iPad cannot pick a folder: exports go to <Documents>/Exports/<roll>. */}
                  <span className="mono" title={destDir ?? undefined}>
                    {destDir ?? (ipad ? joinPath("…", "Exports", rollFolderName(roll.name)) : joinPath("…", roll.name, "Exports", effective?.name ?? ""))}
                  </span>
                  {!ipad && <ToolButton onClick={() => void pickFolder()}>Choose…</ToolButton>}
                  {!ipad && destDir !== null && <ToolButton onClick={() => setDestDir(null)}>Default</ToolButton>}
                </span>
                {destDir !== null && (
                  <>
                    <span className="xs-k">Arrange</span>
                    <span className="xs-arrange">
                      <Segmented label="Arrange" options={ARRANGE} value={arrange} onChange={setArrange} />
                      <span className="mono dim" data-testid="xs-final" title={finalDir ?? undefined}>{finalDir}</span>
                    </span>
                  </>
                )}
              </div>
            </Section>
          )}
          {fields && (
            <Section title="File naming" collapsible defaultOpen={false} storageKey={sectionKey("export", "File naming")}>
              <div className="xs-form">
                <label htmlFor="xs-naming">Naming</label>
                <span>
                  <input id="xs-naming" type="text" placeholder="{name}" value={fields.naming} onChange={(e) => update({ naming: e.target.value })} />
                  <small className="dim mono">{"{name} {roll} {frame}"}</small>
                </span>
              </div>
            </Section>
          )}
          <Section title="Output">
            <dl className="kv">
              <dt>Files</dt>
              <dd>{n}</dd>
              <dt>Total size</dt>
              <dd>{estimate ? `≈ ${formatBytes(estimate.bytes)}` : "—"}</dd>
              <dt>Free space</dt>
              <dd>{estimate && estimate.free_bytes !== null ? formatBytes(estimate.free_bytes) : "—"}</dd>
            </dl>
            {short && <div className="warn">Not enough free space</div>}
          </Section>
          <div className="xs-run pan-end">
            {exporting && (
              <>
                <div className="xs-prog mono">
                  <span>{`Writing ${progress?.done ?? 0} of ${progress?.total ?? n}`}</span>
                  <span>{formatEta(progress?.eta_ms ?? null)}</span>
                </div>
                <ProgressBar fraction={progress?.fraction ?? 0} />
                <ToolButton onClick={() => void api.cancelJob("export")}>Cancel</ToolButton>
              </>
            )}
            {!exporting && outcome && (
              <div className="xs-done">
                <span>{outcome.canceled ? `Export canceled after ${outcome.files.length} files` : `Exported ${outcome.files.length} files`}</span>
                <ToolButton onClick={() => void api.revealPath(outcome.dest_dir)}>{revealLabel()}</ToolButton>
              </div>
            )}
            {error && <div role="alert" className="warn">{error}</div>}
            {notice && <div role="status" className="warn">{notice}</div>}
            {ipad && <ToggleButton pressed={toPhotos} onChange={setToPhotos}>Save to Photos</ToggleButton>}
            {locked && unlock && (
              <div className="xs-unlock">
                <span>Free version exports up to 1600 pixels.</span>
                <ToolButton disabled={buying} onClick={() => void buy()}>
                  {unlock.price ? `Unlock full size · ${unlock.price}` : "Unlock full size"}
                </ToolButton>
              </div>
            )}
            <button type="button" className="cta" disabled={n === 0 || exporting} onClick={() => void doExport()}>
              {n === 1 ? "Export 1 frame" : `Export ${n} frames`}
            </button>
          </div>
        </Panel>
      </div>
      {details.dialog}
    </div>
  );
}
