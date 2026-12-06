import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import type { Adjust, AdjustOverride, AnalysisView, Frame, Id, Roll } from "../api";
import { useStore } from "../store";
import Stepper from "../components/Stepper";
import Filmstrip from "../components/Filmstrip";
import Slider from "../components/Slider";
import Histogram from "../components/Histogram";
import TuningPanel from "../components/TuningPanel";
import { latestOnly } from "../lib/latest";

type Scope = "roll" | "frame";
interface Draft { scope: Scope; adjust: Adjust }

const ZERO: Adjust = { vividness: 0, exposure: 0, brightness: 0, temperature: 0, tint: 0, black_trim: [0, 0, 0], white_trim: [0, 0, 0] };

type SliderKey = "vividness" | "brightness" | "temperature" | "tint";

const SLIDERS: { key: SliderKey; label: string; min: number; max: number; step: number; left?: string; right?: string }[] = [
  { key: "vividness", label: "Vividness", min: -10, max: 10, step: 0.1, left: "Soft", right: "Vivid" },
  { key: "brightness", label: "Brightness", min: -100, max: 100, step: 1 },
  { key: "temperature", label: "Temperature", min: -100, max: 100, step: 1, left: "Cool", right: "Warm" },
  { key: "tint", label: "Tint", min: -100, max: 100, step: 1, left: "Green", right: "Magenta" },
];

const typing = () => {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
};

export default function ColorStep() {
  const roll = useStore((s) => s.roll);
  const selectedFrameId = useStore((s) => s.selectedFrameId);
  const selectFrame = useStore((s) => s.selectFrame);
  const setRoll = useStore((s) => s.setRoll);
  const goTo = useStore((s) => s.goTo);
  const clipboard = useStore((s) => s.clipboard);
  const setClipboard = useStore((s) => s.setClipboard);
  const tuningOpen = useStore((s) => s.tuningOpen);
  const toggleTuning = useStore((s) => s.toggleTuning);
  const tuning = useStore((s) => s.settings?.tuning ?? null);

  const [mode, setMode] = useState<Scope>("roll");
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  draftRef.current = draft;
  const [version, setVersion] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const versionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);
  const alive = useRef(true);
  const [view, setView] = useState<AnalysisView | null>(null);

  const renderPreview = useMemo(
    () =>
      latestOnly(
        (rollId: Id, frameId: Id, override?: AdjustOverride) => api.renderPreview(rollId, frameId, 1600, override),
        (blob: Blob) => {
          if (!alive.current) return;
          const next = URL.createObjectURL(blob);
          if (urlRef.current) URL.revokeObjectURL(urlRef.current);
          urlRef.current = next;
          setPreviewUrl(next);
        },
      ),
    [],
  );

  const loadAnalysis = useMemo(
    () =>
      latestOnly(
        (rollId: Id, frameId: Id, override?: AdjustOverride) => api.getAnalysis(rollId, frameId, override),
        (v: AnalysisView) => {
          if (alive.current) setView(v);
        },
      ),
    [],
  );

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
      if (versionTimer.current) clearTimeout(versionTimer.current);
    };
  }, []);

  const frame: Frame | undefined = roll ? roll.frames.find((f) => f.id === selectedFrameId) ?? roll.frames[0] : undefined;
  const scope: Scope = roll?.kind === "roll" ? mode : "frame";

  const override: AdjustOverride | undefined = draft
    ? draft.scope === "roll"
      ? { roll_adjust: draft.adjust }
      : { frame_adjust: draft.adjust }
    : undefined;
  const overrideKey = JSON.stringify(override ?? null);

  useEffect(() => {
    if (!roll || !frame) return;
    renderPreview(roll.id, frame.id, override);
    loadAnalysis(roll.id, frame.id, override);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    roll?.id,
    frame?.id,
    overrideKey,
    JSON.stringify(roll?.adjust ?? null),
    JSON.stringify(frame?.adjust ?? null),
    JSON.stringify(tuning),
    refresh,
  ]);

  // A draft belongs to one frame and one scope.
  useEffect(() => {
    setDraft(null);
  }, [roll?.id, frame?.id, scope]);

  const bumpVersion = useCallback(() => {
    if (versionTimer.current) clearTimeout(versionTimer.current);
    versionTimer.current = setTimeout(() => {
      versionTimer.current = null;
      setVersion((v) => v + 1);
    }, 300);
  }, []);

  const save = async (target: Scope, rollId: Id, frameId: Id | null, adjust: Adjust) => {
    if (target === "roll") await api.setRollAdjust(rollId, adjust);
    else if (frameId) await api.setFrameAdjust(rollId, frameId, adjust);
    const r: Roll | null = useStore.getState().roll;
    if (r && r.id === rollId) {
      setRoll(
        target === "roll"
          ? { ...r, adjust }
          : { ...r, frames: r.frames.map((f) => (f.id === frameId ? { ...f, adjust } : f)) },
      );
    }
    bumpVersion();
  };

  const stored = (target: Scope): Adjust | null => {
    const r = useStore.getState().roll;
    if (!r) return null;
    if (target === "roll") return r.adjust;
    return r.frames.find((f) => f.id === frame?.id)?.adjust ?? null;
  };

  const shown = (target: Scope): Adjust => {
    if (draft && draft.scope === target) return draft.adjust;
    return (target === "roll" ? roll?.adjust : frame?.adjust) ?? ZERO;
  };

  const onChange = (key: SliderKey, v: number) => {
    const base = draftRef.current?.scope === scope ? draftRef.current.adjust : stored(scope);
    if (!base) return;
    const next = { scope, adjust: { ...base, [key]: v } };
    draftRef.current = next;
    setDraft(next);
  };

  const onCommit = async (key: SliderKey, v: number) => {
    if (!roll || !frame) return;
    const base = stored(scope);
    if (!base) return;
    const adjust = { ...base, [key]: v };
    const mine = draftRef.current;
    await save(scope, roll.id, frame.id, adjust);
    if (draftRef.current === mine) {
      draftRef.current = null;
      setDraft(null);
    }
  };

  const reset = (target: Scope) => {
    if (!roll || !frame) return;
    draftRef.current = null;
    setDraft(null);
    void save(target, roll.id, frame.id, { ...ZERO });
  };

  const copy = () => {
    const s = useStore.getState();
    const f = s.roll?.frames.find((x) => x.id === (s.selectedFrameId ?? s.roll?.frames[0]?.id));
    if (f) setClipboard({ ...f.adjust });
  };

  const paste = () => {
    const s = useStore.getState();
    const r = s.roll;
    const id = s.selectedFrameId ?? r?.frames[0]?.id ?? null;
    if (!r || !id || !s.clipboard) return;
    draftRef.current = null;
    setDraft(null);
    void save("frame", r.id, id, { ...s.clipboard });
  };

  const actions = useRef({ copy, paste });
  actions.current = { copy, paste };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && e.shiftKey) {
        const k = e.key.toLowerCase();
        if (k === "c") {
          e.preventDefault();
          actions.current.copy();
        } else if (k === "v") {
          e.preventDefault();
          actions.current.paste();
        } else if (k === "t") {
          e.preventDefault();
          toggleTuning();
        }
        return;
      }
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.metaKey && !e.ctrlKey && !e.altKey && !typing()) {
        const s = useStore.getState();
        const frames = s.roll?.frames ?? [];
        if (frames.length === 0) return;
        const i = Math.max(0, frames.findIndex((f) => f.id === s.selectedFrameId));
        const j = e.key === "ArrowRight" ? Math.min(frames.length - 1, i + 1) : Math.max(0, i - 1);
        if (j !== i || s.selectedFrameId === null) {
          e.preventDefault();
          s.selectFrame(frames[j].id);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleTuning]);

  const onTuned = () => {
    setRefresh((n) => n + 1);
    bumpVersion();
  };

  if (!roll) {
    return (
      <div className="app">
        <Stepper />
      </div>
    );
  }

  const values = shown(scope);
  const sliders = SLIDERS.map((s) => (
    <Slider
      key={`${scope}-${s.key}`}
      label={s.label}
      value={values[s.key]}
      min={s.min}
      max={s.max}
      step={s.step}
      leftHint={s.left}
      rightHint={s.right}
      onChange={(v) => onChange(s.key, v)}
      onCommit={(v) => void onCommit(s.key, v)}
    />
  ));

  const frameButtons = (
    <>
      <button onClick={() => reset("frame")} disabled={!frame}>Reset frame</button>
      <button onClick={copy} disabled={!frame}>Copy adjustments</button>
      <button onClick={paste} disabled={!frame || !clipboard}>Paste adjustments</button>
    </>
  );

  return (
    <div className="app">
      <Stepper />
      <main className="main-view preview">
        {frame && (previewUrl ? <img src={previewUrl} alt={frame.file_name} draggable={false} /> : <div className="blob-placeholder" aria-label={frame.file_name} />)}
      </main>
      <aside className="side-panel">
        {roll.kind === "roll" && (
          <div className="toggle" role="group">
            <button aria-pressed={mode === "roll"} onClick={() => setMode("roll")}>Whole roll</button>
            <button aria-pressed={mode === "frame"} onClick={() => setMode("frame")}>This frame</button>
          </div>
        )}
        {scope === "roll" ? (
          <>
            <h2>Roll adjustments</h2>
            <p className="help">These apply to every frame on the roll. Set them first.</p>
            {sliders}
            <button onClick={() => reset("roll")}>Reset roll</button>
          </>
        ) : (
          <>
            <h2>Frame adjustments</h2>
            {roll.kind === "roll" && <p className="help">Offsets for this frame, added to the roll's settings.</p>}
            {sliders}
            {frameButtons}
          </>
        )}
        <Histogram view={view} showMarkers={tuningOpen} />
        <button className="primary" onClick={() => goTo("export")}>Next: Export</button>
      </aside>
      <Filmstrip
        roll={roll}
        selectedId={frame?.id ?? null}
        onSelect={selectFrame}
        thumbFor={(f: Frame) => api.renderPreview(roll.id, f.id, 160)}
        version={version}
      />
      {tuningOpen && <TuningPanel view={view} onTuned={onTuned} />}
    </div>
  );
}
