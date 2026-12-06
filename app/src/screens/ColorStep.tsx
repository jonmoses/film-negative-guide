import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import type { Adjust, AdjustOverride, AnalysisView, Frame, Id, Roll, Triple } from "../api";
import { useStore } from "../store";
import {
  Filmstrip, Histogram, KeyValue, Menu, Panel, Section, Segmented, Slider, StatusBar, ToggleButton, ToolButton, Toolbar, TopBar,
  ZoomControls, sectionKey, zoomKeys, type HistogramMode, type MenuItem,
} from "../ui";
import { labelLine } from "../ui/RollDetails";
import { useRollDetails } from "./useRollDetails";
import { formatBytes, formatShutter } from "../lib/format";
import { latestOnly } from "../lib/latest";
import { shortcutKey } from "../lib/shortcuts";
import { keyLabel } from "../lib/platform";
import { percent } from "../lib/zoom";
import Viewer, { type ViewMode, type Zoom } from "./color/Viewer";
import { CHANNELS, PointsTable, type Point } from "./color/PointsTable";
import TuningPanel from "./color/TuningPanel";
import { levelOf, withLevel } from "./color/levels";
import "./color/color.css";

type Scope = "roll" | "frame";
type SliderKey = "exposure" | "vividness" | "brightness" | "temperature" | "tint";
type Level = "whites" | "blacks";

const SAVE_MS = 300;
const TRIM = 0.2;

const ZERO: Adjust = { vividness: 0, exposure: 0, brightness: 0, temperature: 0, tint: 0, black_trim: [0, 0, 0], white_trim: [0, 0, 0] };

const SCOPE_TABS: { value: Scope; label: string }[] = [
  { value: "frame", label: "This frame" },
  { value: "roll", label: "Whole roll" },
];
const HIST_MODES: { value: HistogramMode; label: string }[] = [
  { value: "rgb", label: "RGB" },
  { value: "r", label: "R" },
  { value: "g", label: "G" },
  { value: "b", label: "B" },
];
interface SliderDef { key: SliderKey; label: string; min: number; max: number; step: number; decimals: number }
const EXPOSURE: SliderDef = { key: "exposure", label: "Exposure", min: -3, max: 3, step: 0.05, decimals: 2 };
const SLIDERS: SliderDef[] = [
  { key: "brightness", label: "Brightness", min: -100, max: 100, step: 1, decimals: 0 },
  { key: "temperature", label: "Temperature", min: -100, max: 100, step: 1, decimals: 0 },
  { key: "tint", label: "Tint", min: -100, max: 100, step: 1, decimals: 0 },
  { key: "vividness", label: "Vividness", min: -10, max: 10, step: 0.1, decimals: 1 },
];
const key = (title: string) => sectionKey("color", title);

const isPending = (f: Frame) => f.width === 0;
const sameAdjust = (a: Adjust, b: Adjust) => JSON.stringify(a) === JSON.stringify(b);
const isDefault = (a: Adjust) => sameAdjust(a, ZERO);
const signed = (v: number, decimals: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(decimals)}`;
const scopeName = (s: Scope) => (s === "roll" ? "Roll" : "Frame");
const pad2 = (n: number) => String(n).padStart(2, "0");

function formatTaken(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function exposureOf(f: Frame): string {
  const m = f.meta;
  if (!m) return "—";
  const parts: string[] = [];
  if (m.shutter_s !== null && m.shutter_s > 0) parts.push(formatShutter(m.shutter_s));
  if (m.aperture !== null) parts.push(`f/${Number(m.aperture.toFixed(1))}`);
  if (m.iso !== null) parts.push(`ISO ${m.iso}`);
  return parts.length ? parts.join(" · ") : "—";
}

function fileOf(f: Frame): string {
  if (!f.meta) return "—";
  const dot = f.file_name.lastIndexOf(".");
  const ext = dot >= 0 ? f.file_name.slice(dot + 1).toUpperCase() : "";
  return `${formatBytes(f.meta.file_bytes)}${ext ? ` ${ext}` : ""}`;
}

function statusOf(f: Frame): { label: string; className: string } {
  if (isPending(f)) return { label: "Not processed", className: "dim" };
  if (f.geometry.status === "needs_review") return { label: "Needs review", className: "warn" };
  if (f.geometry.status === "confirmed") return { label: "Confirmed", className: "ok" };
  return { label: "Auto", className: "ok" };
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

const addTriple = (a: Triple, b: Triple): Triple => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** Whites and Blacks: each is a view of the three white or black trims moved together. */
const LEVELS: { key: Level; label: string; field: "white_trim" | "black_trim" }[] = [
  { key: "whites", label: "Whites", field: "white_trim" },
  { key: "blacks", label: "Blacks", field: "black_trim" },
];

/** `roll` with the adjust of `scope` replaced. */
function withAdjust(roll: Roll, scope: Scope, frameId: Id | null, adjust: Adjust): Roll {
  if (scope === "roll") return { ...roll, adjust };
  return { ...roll, frames: roll.frames.map((f) => (f.id === frameId ? { ...f, adjust } : f)) };
}

interface Draft { scope: Scope; frameId: Id; adjust: Adjust }
interface PendingSave { scope: Scope; rollId: Id; frameId: Id; adjust: Adjust; timer: ReturnType<typeof setTimeout> }

export default function ColorStep() {
  const roll = useStore((s) => s.roll);
  const details = useRollDetails();
  const selectedFrameId = useStore((s) => s.selectedFrameId);
  const selectedIds = useStore((s) => s.selectedIds);
  const selectFrame = useStore((s) => s.selectFrame);
  const setSelectedIds = useStore((s) => s.setSelectedIds);
  const setRoll = useStore((s) => s.setRoll);
  const goTo = useStore((s) => s.goTo);
  const clipboard = useStore((s) => s.clipboard);
  const setClipboard = useStore((s) => s.setClipboard);
  const tuningOpen = useStore((s) => s.tuningOpen);
  const toggleTuning = useStore((s) => s.toggleTuning);
  const settings = useStore((s) => s.settings);
  const loadSettings = useStore((s) => s.loadSettings);
  const history = useStore((s) => s.history);
  const cursor = useStore((s) => s.cursor);
  const pushHistory = useStore((s) => s.pushHistory);

  // Each visit to the Color screen starts on This frame.
  const [mode, setMode] = useState<Scope>("frame");
  const [zoom, setZoom] = useState<Zoom>("fit");
  const [fit, setFit] = useState<number | null>(null);
  // Full quality: off each time the Color screen opens, kept while moving between frames.
  const [full, setFull] = useState(false);
  const [view, setView] = useState<ViewMode>("positive");
  const [holdNegative, setHoldNegative] = useState(false);
  const [clipping, setClipping] = useState(false);
  const [grid, setGrid] = useState(false);
  const [readout, setReadout] = useState(false);
  const [histMode, setHistMode] = useState<HistogramMode>("rgb");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [version, setVersion] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [size, setSize] = useState<[number, number] | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisView | null>(null);
  const [renderMs, setRenderMs] = useState<number | null>(null);

  const draftRef = useRef<Draft | null>(null);
  const pending = useRef<PendingSave | null>(null);
  const liveBefore = useRef<Draft | null>(null);
  const alive = useRef(true);

  const frames = roll?.frames ?? [];
  const index = Math.max(0, frames.findIndex((f) => f.id === selectedFrameId));
  const frame: Frame | null = frames[index] ?? null;
  const frameId = frame?.id ?? null;
  const ready = !!frame && !isPending(frame);
  const scope: Scope = roll?.kind === "roll" ? mode : "frame";

  useEffect(() => {
    alive.current = true;
    if (!useStore.getState().settings) void loadSettings();
    return () => {
      alive.current = false;
    };
  }, [loadSettings]);

  const putDraft = (d: Draft | null) => {
    draftRef.current = d;
    setDraft(d);
  };

  // Saves: one pending save at a time, 300 ms after the last change.
  const flush = async () => {
    const p = pending.current;
    if (!p) return;
    clearTimeout(p.timer);
    pending.current = null;
    if (p.scope === "roll") await api.setRollAdjust(p.rollId, p.adjust);
    else await api.setFrameAdjust(p.rollId, p.frameId, p.adjust);
    if (!alive.current) return;
    const d = draftRef.current;
    if (d && d.adjust === p.adjust) putDraft(null);
    setVersion((v) => v + 1);
  };
  const schedule = (s: Scope, rollId: Id, id: Id, adjust: Adjust) => {
    const p = pending.current;
    if (p && (p.scope !== s || p.frameId !== id || p.rollId !== rollId)) void flush();
    else if (p) clearTimeout(p.timer);
    pending.current = { scope: s, rollId, frameId: id, adjust, timer: setTimeout(() => void flush(), SAVE_MS) };
  };

  // A pending save goes out at once when the frame or scope changes or the screen closes.
  useEffect(() => () => void flush(), [frameId, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    liveBefore.current = null;
  }, [frameId, scope]);

  const storedAdjust = (s: Scope, id: Id | null = frameId): Adjust | null => {
    const r = useStore.getState().roll;
    if (!r) return null;
    if (s === "roll") return r.adjust;
    return r.frames.find((f) => f.id === id)?.adjust ?? null;
  };

  /** A live change (slider drag): store, preview override and debounced save; history on `commit`. */
  const preview = (s: Scope, adjust: Adjust) => {
    const r = useStore.getState().roll;
    const before = storedAdjust(s);
    if (!r || !frameId || !before) return;
    if (!liveBefore.current) liveBefore.current = { scope: s, frameId, adjust: before };
    setRoll(withAdjust(r, s, frameId, adjust));
    putDraft({ scope: s, frameId, adjust });
    schedule(s, r.id, frameId, adjust);
  };

  const commit = (s: Scope, id: Id, label: string, detail: string, next: Adjust) => {
    const r = useStore.getState().roll;
    const lb = liveBefore.current;
    liveBefore.current = null;
    const current = storedAdjust(s, id);
    if (!r || !current) return;
    const before = lb && lb.scope === s && lb.frameId === id ? lb.adjust : current;
    if (!sameAdjust(current, next)) setRoll(withAdjust(r, s, id, next));
    putDraft({ scope: s, frameId: id, adjust: next });
    schedule(s, r.id, id, next);
    if (sameAdjust(before, next)) return;
    pushHistory({
      label: `${scopeName(s)} · ${label}`,
      detail,
      undo: s === "roll" ? { kind: "roll_adjust", adjust: before } : { kind: "frame_adjust", frameId: id, adjust: before },
      redo: s === "roll" ? { kind: "roll_adjust", adjust: next } : { kind: "frame_adjust", frameId: id, adjust: next },
    });
  };

  const sliderChange = (key: SliderKey, v: number) => {
    const a = storedAdjust(scope);
    if (a && a[key] !== v) preview(scope, { ...a, [key]: v });
  };
  const sliderCommit = (key: SliderKey, label: string, decimals: number, v: number) => {
    const a = storedAdjust(scope);
    if (!a || !frameId) return;
    commit(scope, frameId, label, signed(v, decimals), { ...a, [key]: v });
  };

  /** The adjust with one point moved: the trim moves by `value - shown`, clamped to ±0.2. */
  const withPoint = (base: Adjust, channel: number, point: Point, value: number, shown: number): Adjust => {
    const field = point === "black" ? "black_trim" : "white_trim";
    const trim = [...base[field]] as Triple;
    trim[channel] = Number(Math.min(TRIM, Math.max(-TRIM, trim[channel] + value - shown)).toFixed(3));
    return { ...base, [field]: trim };
  };
  /** The adjust a point drag started from (before any live preview of it). */
  const pointBase = (): Adjust | null => {
    const lb = liveBefore.current;
    if (lb && lb.scope === scope && lb.frameId === frameId) return lb.adjust;
    return storedAdjust(scope);
  };
  const pointChange = (channel: number, point: Point, value: number, shown: number) => {
    const a = pointBase();
    if (a) preview(scope, withPoint(a, channel, point, value, shown));
  };
  const pointCommit = (channel: number, point: Point, value: number, shown: number) => {
    const a = pointBase();
    if (!a || !frameId) return;
    const next = withPoint(a, channel, point, value, shown);
    const field = point === "black" ? "black_trim" : "white_trim";
    commit(scope, frameId, `${CHANNELS[channel]} ${point} pt`, signed(next[field][channel], 3), next);
  };

  const levelChange = (field: "white_trim" | "black_trim", v: number) => {
    const a = pointBase();
    if (a) preview(scope, { ...a, [field]: withLevel(a[field], v) });
  };
  const levelCommit = (field: "white_trim" | "black_trim", label: string, v: number) => {
    const a = pointBase();
    if (!a || !frameId) return;
    const next = { ...a, [field]: withLevel(a[field], v) };
    commit(scope, frameId, label, signed(levelOf(next[field]), 0), next);
  };

  const autoPoints = () => {
    const a = storedAdjust(scope);
    if (!a || !frameId) return;
    commit(scope, frameId, "Auto points", "", { ...a, black_trim: [0, 0, 0], white_trim: [0, 0, 0] });
  };

  const reset = () => {
    if (!frameId) return;
    commit(scope, frameId, "Reset", "", { ...ZERO });
  };

  const copy = () => {
    const a = storedAdjust(scope);
    if (a) setClipboard({ ...a, black_trim: [...a.black_trim] as Triple, white_trim: [...a.white_trim] as Triple });
  };

  const paste = () => {
    const c = useStore.getState().clipboard;
    if (!c || !frameId) return;
    commit(scope, frameId, "Paste", "", { ...c });
  };

  const others = frameId ? selectedIds.filter((id) => id !== frameId && frames.some((f) => f.id === id)) : [];
  const syncToSelected = async () => {
    const r = useStore.getState().roll;
    const a = storedAdjust("frame");
    if (!r || !a || others.length === 0) return;
    await flush();
    for (const id of others) await api.setFrameAdjust(r.id, id, a);
    const now = useStore.getState().roll;
    if (now && now.id === r.id) {
      setRoll({ ...now, frames: now.frames.map((f) => (others.includes(f.id) ? { ...f, adjust: a } : f)) });
    }
    setVersion((v) => v + 1);
  };

  const travel = async (to: number) => {
    await flush();
    putDraft(null);
    const s = useStore.getState();
    while (useStore.getState().cursor > to) {
      const c = useStore.getState().cursor;
      await s.undo();
      if (useStore.getState().cursor === c) break;
    }
    while (useStore.getState().cursor < to) {
      const c = useStore.getState().cursor;
      await s.redo();
      if (useStore.getState().cursor === c) break;
    }
    if (alive.current) setVersion((v) => v + 1);
  };
  const undo = () => travel(useStore.getState().cursor - 1);
  const redo = () => travel(useStore.getState().cursor + 1);

  const go = (id: Id) => {
    selectFrame(id);
    setSelectedIds([id]);
  };
  const step = (delta: number) => {
    const next = frames[index + delta];
    if (next) go(next.id);
  };

  // Frame size for the viewer and the status bar.
  const geometryKey = frame ? JSON.stringify(frame.geometry) : "";
  useEffect(() => {
    if (!roll || !frame || !ready) {
      setSize(null);
      return;
    }
    let live = true;
    api.getFrameSize(roll.id, frame.id, frame.geometry).then((s) => live && setSize(s)).catch(() => {});
    return () => {
      live = false;
    };
  }, [roll?.id, frameId, geometryKey, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const override: AdjustOverride | undefined =
    draft && draft.frameId === frameId
      ? draft.scope === "roll"
        ? { roll_adjust: draft.adjust }
        : { frame_adjust: draft.adjust }
      : undefined;
  const overrideKey = JSON.stringify(override ?? null);

  const loadAnalysis = useMemo(
    () =>
      latestOnly(
        (rollId: Id, id: Id, o?: AdjustOverride) => api.getAnalysis(rollId, id, o),
        (v: AnalysisView) => {
          if (alive.current) setAnalysis(v);
        },
      ),
    [],
  );
  useEffect(() => {
    if (!roll || !frame || !ready) {
      setAnalysis(null);
      return;
    }
    loadAnalysis(roll.id, frame.id, override);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roll?.id, frameId, ready, overrideKey, JSON.stringify(roll?.adjust ?? null), JSON.stringify(frame?.adjust ?? null), JSON.stringify(settings?.tuning ?? null), refresh]);

  // Keys.
  const zoomRef = useRef({ zoom, fit });
  zoomRef.current = { zoom, fit };
  const keys: Record<string, () => void> = {
    ArrowLeft: () => step(-1),
    ArrowRight: () => step(1),
    "\\": () => setHoldNegative(true),
    ...zoomKeys(() => zoomRef.current, setZoom),
    q: () => setFull((v) => !v),
    j: () => setClipping((v) => !v),
    g: () => setGrid((v) => !v),
    i: () => setReadout((v) => !v),
    n: () => setView((v) => (v === "negative" ? "positive" : "negative")),
    "mod+z": () => void undo(),
    "shift+mod+z": () => void redo(),
    "mod+c": copy,
    "mod+v": paste,
    "shift+mod+t": toggleTuning,
  };
  const keysRef = useRef(keys);
  keysRef.current = keys;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const k = shortcutKey(e);
      if (isEditable(e.target) && k !== "shift+mod+t") return;
      const fn = keysRef.current[k];
      if (!fn) return;
      e.preventDefault();
      fn();
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key === "\\") setHoldNegative(false);
    };
    const onBlur = () => setHoldNegative(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  if (!roll) {
    return (
      <div className="cs">
        <TopBar title="Film Negative Guide" step="color" onStep={goTo} />
      </div>
    );
  }

  const leaving = (s: "frame" | "color" | "export" | "library") => {
    void flush();
    goTo(s);
  };

  const rollAdjust = roll.adjust;
  const frameAdjust = frame?.adjust ?? ZERO;
  const values = scope === "roll" ? rollAdjust : frameAdjust;
  const blackTrim = addTriple(rollAdjust.black_trim, frameAdjust.black_trim);
  const whiteTrim = addTriple(rollAdjust.white_trim, frameAdjust.white_trim);
  const status = frame ? statusOf(frame) : null;
  const g = frame?.geometry;
  const tuning = settings?.tuning;
  const zoomLabel = zoom === "fit" ? `Fit${fit === null ? "" : ` · ${percent(fit)}`}` : percent(zoom);

  const renderSlider = (s: SliderDef) => (
    <Slider
      key={`${scope}-${frameId}-${s.key}`}
      label={s.label}
      value={values[s.key]}
      min={s.min}
      max={s.max}
      step={s.step}
      decimals={s.decimals}
      neutral={0}
      signed={s.key === "exposure"}
      note={`${signed(rollAdjust[s.key], s.decimals)} roll  ${signed(frameAdjust[s.key], s.decimals)} frame`}
      onChange={(v) => sliderChange(s.key, v)}
      onCommit={(v) => sliderCommit(s.key, s.label, s.decimals, v)}
    />
  );

  const more: MenuItem[] = [
    { kind: "toggle", label: "Clipping overlay", hint: "J", checked: clipping, onSelect: () => setClipping((v) => !v) },
    { kind: "toggle", label: "Grid", hint: "G", checked: grid, onSelect: () => setGrid((v) => !v) },
    { kind: "toggle", label: "Pixel readout", hint: "I", checked: readout, onSelect: () => setReadout((v) => !v) },
    { kind: "toggle", label: "Show negative", hint: "N", checked: view === "negative", onSelect: () => setView((v) => (v === "negative" ? "positive" : "negative")) },
    { kind: "separator" },
    { label: "Copy settings", hint: keyLabel("mod+C"), onSelect: copy, disabled: !frame },
    { label: "Paste settings", hint: keyLabel("mod+V"), onSelect: paste, disabled: !frame || !clipboard },
    { label: "Sync to selected frames", onSelect: () => void syncToSelected(), disabled: others.length === 0 },
    { kind: "separator" },
    { label: "Auto points", onSelect: autoPoints, disabled: !frame },
    { label: scope === "roll" ? "Reset roll" : "Reset frame", onSelect: reset, disabled: !frame },
    ...details.items,
  ];

  return (
    <div className="cs" data-scope={scope}>
      <TopBar
        title={roll.name}
        sub={labelLine(roll, `Frame ${index + 1} of ${frames.length}`)}
        step="color"
        onStep={leaving}
        right={
          <button type="button" className="tool quiet" onClick={() => leaving("library")}>
            Library
          </button>
        }
      />
      <Toolbar label="Color tools">
        <ZoomControls zoom={zoom} fit={fit ?? 1} onChange={setZoom} disabled={fit === null || !ready} />
        <ToggleButton pressed={full} onChange={setFull} hint="Q">Full quality</ToggleButton>
        <ToggleButton pressed={view === "split"} onChange={(on) => setView(on ? "split" : "positive")}>Before / After</ToggleButton>
        <span className="spacer" />
        <span className="mono dim cs-file">{frame?.file_name ?? ""}</span>
        <span className="spacer" />
        <ToolButton className="quiet" onClick={() => void undo()} disabled={cursor === 0}>
          <span aria-hidden="true">↶ </span>Undo
        </ToolButton>
        <ToolButton className="quiet" onClick={() => void redo()} disabled={cursor >= history.length}>
          <span aria-hidden="true">↷ </span>Redo
        </ToolButton>
        <Menu items={more} />
      </Toolbar>
      <div className="cs-body">
        <div className="cs-center">
          {frame && ready ? (
            <Viewer
              rollId={roll.id}
              frameId={frame.id}
              override={override}
              version={JSON.stringify([roll.adjust, frame.adjust, settings?.tuning ?? null, refresh])}
              zoom={zoom}
              onZoom={setZoom}
              onFit={setFit}
              full={full}
              onLoadFull={() => setFull(true)}
              mode={holdNegative ? "negative" : view}
              clipping={clipping}
              grid={grid}
              readout={readout}
              frameSize={size}
              onRenderMs={setRenderMs}
            />
          ) : (
            <div className="cv-stage">
              <p className="cs-empty">{frame ? "This scan is not processed yet." : "No frames."}</p>
            </div>
          )}
        </div>
        <Panel side="right">
          {roll.kind === "roll" && (
            <>
              <div className="cs-scope" role="tablist" aria-label="Adjust">
                {SCOPE_TABS.map((t) => (
                  <button
                    key={t.value}
                    type="button"
                    role="tab"
                    aria-selected={scope === t.value}
                    tabIndex={scope === t.value ? 0 : -1}
                    onClick={() => setMode(t.value)}
                    onKeyDown={(e) => {
                      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                      e.preventDefault();
                      e.stopPropagation();
                      const next = scope === "roll" ? "frame" : "roll";
                      setMode(next);
                      const tabs = e.currentTarget.parentElement?.querySelectorAll<HTMLElement>("[role=tab]");
                      tabs?.[next === "frame" ? 0 : 1]?.focus();
                    }}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              {scope === "roll" && (
                <p className="cs-banner">{`Changes apply to all ${frames.length} ${frames.length === 1 ? "frame" : "frames"}`}</p>
              )}
            </>
          )}
          <section className="cs-hist">
            <Histogram view={analysis} mode={histMode} />
            <div className="cs-hist-modes">
              <Segmented label="Histogram channels" options={HIST_MODES} value={histMode} onChange={setHistMode} />
            </div>
          </section>
          <Section title="Adjust">
            {renderSlider(EXPOSURE)}
            {LEVELS.map((l) => (
              <Slider
                key={`${scope}-${frameId}-${l.key}`}
                label={l.label}
                value={levelOf(values[l.field])}
                min={-100}
                max={100}
                step={1}
                neutral={0}
                signed
                note={`${signed(levelOf(rollAdjust[l.field]), 0)} roll  ${signed(levelOf(frameAdjust[l.field]), 0)} frame`}
                onChange={(v) => levelChange(l.field, v)}
                onCommit={(v) => levelCommit(l.field, l.label, v)}
              />
            ))}
            <hr className="cs-sep" />
            {SLIDERS.map(renderSlider)}
          </Section>
          <Section title="Black and white points" collapsible defaultOpen={false} storageKey={key("Black and white points")}>
            <PointsTable view={analysis} blackTrim={blackTrim} whiteTrim={whiteTrim} onChange={pointChange} onCommit={pointCommit} />
            <p className="cs-note">{`Drag a point; double-click returns it to auto. ${scope === "roll" ? "Amber" : "Red"} is your trim on top of auto.`}</p>
          </Section>
          <Section
            title="Scan details"
            aside={status ? <span className={status.className}>{status.label}</span> : undefined}
            collapsible
            defaultOpen={false}
            storageKey={key("Scan details")}
          >
            <KeyValue
              rows={[
                ["Camera", frame?.meta?.camera || "—"],
                ["Lens", frame?.meta?.lens || "—"],
                ["Exposure", frame ? exposureOf(frame) : "—"],
                ["Scanned", formatTaken(frame?.meta?.taken_at)],
                ["Sensor", frame && ready ? `${frame.width} × ${frame.height}` : "—"],
                ["Frame", size ? `${size[0]} × ${size[1]}` : "—"],
                ["File", frame ? fileOf(frame) : "—"],
                ["Edges", status?.label ?? "—"],
                ["Confidence", g && ready ? g.confidence.toFixed(2) : "—"],
                ["Rotation", g && ready ? `${g.rotation}°` : "—"],
                ["Inset", g && ready ? `${(g.inset * 100).toFixed(1)}%` : "—"],
                ["Straighten", g && ready ? `${signed(g.straighten, 1)}°` : "—"],
              ]}
            />
          </Section>
          <Section
            title="History"
            aside={history.length === 1 ? "1 step" : `${history.length} steps`}
            collapsible
            defaultOpen={false}
            storageKey={key("History")}
          >
            <ul className="hl" aria-label="History">
              {history.map((h, i) => (
                <li key={i} className={i === cursor - 1 ? "on" : i >= cursor ? "undone" : undefined}>
                  <button type="button" aria-current={i === cursor - 1 ? "true" : undefined} onClick={() => void travel(i + 1)}>
                    <span>{h.label}</span>
                    <span className="mono">{h.detail}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Tuning" aside={keyLabel("shift+mod+T")} collapsible open={tuningOpen} onOpenChange={toggleTuning}>
            <TuningPanel view={analysis} onTuned={() => { setRefresh((n) => n + 1); setVersion((v) => v + 1); }} />
          </Section>
          <button type="button" className="tool pan-end" onClick={() => leaving("export")}>Next: Export</button>
        </Panel>
      </div>
      <Filmstrip
        frames={frames}
        selectedId={frameId}
        selectedIds={selectedIds.length > 0 ? selectedIds : frameId ? [frameId] : []}
        kind="positive"
        version={`${version}`}
        badge={(f) => (isDefault(f.adjust) ? null : <b className="dot">● adj</b>)}
        onSelect={(id, ids) => {
          selectFrame(id);
          setSelectedIds(ids);
        }}
      />
      <StatusBar
        left={[
          `${zoomLabel} · ${size ? `${size[0]} × ${size[1]}` : "—"} px`,
          "sRGB · 16-bit",
          `Clip rule: ${tuning?.clip_rule ?? "—"}`,
          `Edge percentile ${tuning ? tuning.edge_percentile.toFixed(2) : "—"}`,
          `Render ${renderMs ?? "—"} ms`,
          full ? "Preview: full quality" : "Preview: fast",
        ]}
        right={["← → frame", "\\ before/after", "Z zoom", "Q full quality", `${keyLabel("shift")} drag = fine`, "double-click = reset"]}
      />
      {details.dialog}
    </div>
  );
}

