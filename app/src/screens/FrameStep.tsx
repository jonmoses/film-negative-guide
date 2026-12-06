import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { Frame, Geometry, Id } from "../api";
import { useStore } from "../store";
import {
  Filmstrip, KeyValue, Menu, Panel, ProgressBar, Section, Slider, StatusBar, ToggleButton, ToolButton,
  Toolbar, TopBar, ZoomControls, sectionKey, zoomKeys, type MenuItem,
} from "../ui";
import { labelLine } from "../ui/RollDetails";
import { useRollDetails } from "./useRollDetails";
import { formatEta } from "../lib/format";
import { nudge } from "../lib/geometry";
import { shortcutKey } from "../lib/shortcuts";
import { keyLabel } from "../lib/platform";
import { PROXY_EDGE, percent, type Zoom } from "../lib/zoom";
import CornerEditor from "./frame/CornerEditor";
import "./frame/frame.css";

const SAVE_MS = 300;
const SIZE_MS = 150;
const CORNERS = ["TL", "TR", "BR", "BL"];

const index2 = (i: number) => String(i + 1).padStart(2, "0");
const isPending = (f: Frame) => f.width === 0;
const same = (a: Geometry, b: Geometry) => JSON.stringify(a) === JSON.stringify(b);
const signed = (v: number, decimals: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(decimals)}`;

function statusOf(f: Frame): { label: string; className: string } {
  if (isPending(f)) return { label: "Not processed", className: "dim" };
  if (f.geometry.status === "needs_review") return { label: "Needs review", className: "warn" };
  if (f.geometry.status === "confirmed") return { label: "Confirmed", className: "ok" };
  return { label: "Auto", className: "" };
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

interface PendingSave { rollId: Id; frameId: Id; geometry: Geometry; timer: ReturnType<typeof setTimeout> }

export default function FrameStep() {
  const roll = useStore((s) => s.roll);
  const details = useRollDetails();
  const selectedFrameId = useStore((s) => s.selectedFrameId);
  const selectedIds = useStore((s) => s.selectedIds);
  const selectFrame = useStore((s) => s.selectFrame);
  const setSelectedIds = useStore((s) => s.setSelectedIds);
  const setRoll = useStore((s) => s.setRoll);
  const goTo = useStore((s) => s.goTo);
  const pushHistory = useStore((s) => s.pushHistory);
  const undo = useStore((s) => s.undo);

  const [zoom, setZoom] = useState<Zoom>("fit");
  const [fit, setFit] = useState<number | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [loupe, setLoupe] = useState(true);
  const [thirds, setThirds] = useState(true);
  const [showResult, setShowResult] = useState(false);
  const [corner, setCorner] = useState<number | null>(null);
  const [size, setSize] = useState<[number, number] | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [job, setJob] = useState<{ fraction: number; eta: number | null } | null>(null);
  const [rotating, setRotating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const pending = useRef<PendingSave | null>(null);
  const liveBefore = useRef<Geometry | null>(null);

  const frames = roll?.frames ?? [];
  const index = Math.max(0, frames.findIndex((f) => f.id === selectedFrameId));
  const frame: Frame | null = frames[index] ?? null;
  const frameId = frame?.id ?? null;
  const ready = !!frame && !isPending(frame);
  const geometryKey = frame ? JSON.stringify(frame.geometry) : "";

  // Saves.
  const flush = async () => {
    const p = pending.current;
    if (!p) return;
    clearTimeout(p.timer);
    pending.current = null;
    await api.setGeometry(p.rollId, p.frameId, p.geometry);
  };
  const schedule = (rollId: Id, id: Id, geometry: Geometry) => {
    const p = pending.current;
    if (p && p.frameId !== id) void flush();
    else if (p) clearTimeout(p.timer);
    pending.current = { rollId, frameId: id, geometry, timer: setTimeout(() => void flush(), SAVE_MS) };
  };
  const saveNow = (rollId: Id, id: Id, geometry: Geometry) => {
    const p = pending.current;
    if (p && p.frameId === id) {
      clearTimeout(p.timer);
      pending.current = null;
    } else void flush();
    return api.setGeometry(rollId, id, geometry);
  };

  // A pending save goes out at once when the frame changes or the screen closes.
  useEffect(() => () => void flush(), [frameId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Result size, 150 ms after the last change.
  useEffect(() => {
    if (!roll || !frame || !ready) {
      setSize(null);
      return;
    }
    let alive = true;
    const g = frame.geometry;
    const t = setTimeout(() => {
      api.getFrameSize(roll.id, frame.id, g).then((s) => alive && setSize(s)).catch(() => {});
    }, SIZE_MS);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [roll?.id, frameId, geometryKey, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // Show result: the proxy positive of the saved geometry.
  useEffect(() => {
    if (!showResult || !roll || !frame || !ready) {
      setResultUrl(null);
      return;
    }
    let alive = true;
    let made: string | null = null;
    const [w, h] = size ?? [PROXY_EDGE, Math.round(PROXY_EDGE / 1.5)];
    const k = Math.min(1, PROXY_EDGE / Math.max(w, h));
    const view = {
      source: "proxy" as const, rect: [0, 0, 1, 1] as [number, number, number, number],
      out_width: Math.max(1, Math.round(w * k)), out_height: Math.max(1, Math.round(h * k)),
      mode: "positive" as const, clipping: false,
    };
    flush()
      .then(() => api.renderView(roll.id, frame.id, view))
      .then((blob) => {
        if (!alive) return;
        made = URL.createObjectURL(blob);
        setResultUrl(made);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [showResult, roll?.id, frameId, geometryKey, ready, size?.[0], size?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  // Store updates and history.
  const replaceGeometry = (id: Id, g: Geometry) => {
    const r = useStore.getState().roll;
    if (!r) return;
    setRoll({ ...r, frames: r.frames.map((f) => (f.id === id ? { ...f, geometry: g } : f)) });
  };
  const currentFrame = () => useStore.getState().roll?.frames.find((f) => f.id === frameId) ?? null;

  const commit = (label: string, detail: string, next: Geometry, before: Geometry, now = false) => {
    if (!roll || !frameId || same(next, before)) return;
    replaceGeometry(frameId, next);
    pushHistory({
      label: `Frame ${index2(index)} · ${label}`,
      detail,
      undo: { kind: "geometry", frameId, geometry: before },
      redo: { kind: "geometry", frameId, geometry: next },
    });
    if (now) void saveNow(roll.id, frameId, next);
    else schedule(roll.id, frameId, next);
  };

  const edit = (label: string, change: (g: Geometry) => Partial<Geometry>, detail: (g: Geometry) => string) => {
    const f = currentFrame();
    if (!f || isPending(f)) return;
    const next = { ...f.geometry, ...change(f.geometry) };
    commit(label, detail(next), next, f.geometry);
  };

  /** A live change (slider drag): store and debounced save, no history until `settle`. */
  const live = (change: (g: Geometry) => Partial<Geometry>) => {
    const f = currentFrame();
    if (!roll || !f || isPending(f)) return;
    if (!liveBefore.current) liveBefore.current = f.geometry;
    const next = { ...f.geometry, ...change(f.geometry) };
    replaceGeometry(f.id, next);
    schedule(roll.id, f.id, next);
  };
  const settle = (label: string, change: (g: Geometry) => Partial<Geometry>, detail: (g: Geometry) => string) => {
    const f = currentFrame();
    const before = liveBefore.current ?? f?.geometry;
    liveBefore.current = null;
    if (!f || !before || isPending(f)) return;
    const next = { ...f.geometry, ...change(f.geometry) };
    commit(label, detail(next), next, before);
  };

  const cornerDetail = (g: Geometry, i: number) => {
    if (!frame) return "";
    const [x, y] = g.corners[i];
    return `${Math.round(x * frame.width)}, ${Math.round(y * frame.height)}`;
  };

  const nudgeCorner = (i: number, dx: number, dy: number) => {
    const f = currentFrame();
    if (!f || isPending(f)) return;
    const next = { ...f.geometry, corners: nudge(f.geometry.corners, i, dx, dy, f.width, f.height) };
    commit(`Corner ${CORNERS[i]}`, cornerDetail(next, i), next, f.geometry);
  };

  // A turn by hand is the photographer's: auto-rotate never changes it again.
  const rotate = (delta: number) =>
    edit(
      "Rotate",
      (g) => ({ rotation: ((((g.rotation + delta) % 360) + 360) % 360) as Geometry["rotation"], orientation: "manual" }),
      (g) => `${g.rotation}°`,
    );

  const rotationIsRight = () => edit("Rotation is right", () => ({ orientation: "manual" }), (g) => `${g.rotation}°`);

  const autoRotate = async () => {
    if (!roll || rotating) return;
    await flush();
    setNotice(null);
    setRotating(true);
    try {
      const out = await api.autoRotateRoll(roll.id);
      if (useStore.getState().roll?.id === out.id) setRoll(out);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setRotating(false);
    }
  };

  const go = (id: Id) => {
    setCorner(null);
    selectFrame(id);
    setSelectedIds([id]);
  };

  const step = (delta: number) => {
    const next = frames[index + delta];
    if (next) go(next.id);
  };

  const confirm = () => {
    const f = currentFrame();
    if (!f || isPending(f)) return;
    const next: Geometry = { ...f.geometry, status: "confirmed" };
    if (same(next, f.geometry)) void flush();
    else commit("Confirm", "confirmed", next, f.geometry, true);
    const after = frames[index + 1];
    if (after) go(after.id);
    else goTo("color");
  };

  const redetect = async () => {
    const f = currentFrame();
    if (!roll || !f || isPending(f)) return;
    await flush();
    const g = await api.redetectFrame(roll.id, f.id);
    replaceGeometry(f.id, g);
    if (!same(g, f.geometry)) {
      pushHistory({
        label: `Frame ${index2(index)} · Re-detect`,
        detail: g.confidence.toFixed(2),
        undo: { kind: "geometry", frameId: f.id, geometry: f.geometry },
        redo: { kind: "geometry", frameId: f.id, geometry: g },
      });
    }
  };

  const redetectAll = async () => {
    if (!roll) return;
    await flush();
    for (const f of roll.frames) {
      if (isPending(f)) continue;
      const g = await api.redetectFrame(roll.id, f.id);
      if (useStore.getState().roll?.id !== roll.id) return;
      replaceGeometry(f.id, g);
    }
  };

  const applyToAll = async () => {
    if (!roll || !frame || !ready) return;
    await flush();
    setRoll(await api.applyGeometryToRoll(roll.id, frame.id));
  };

  const doUndo = async () => {
    await flush();
    await undo();
  };

  const resume = async () => {
    if (!roll || job) return;
    await flush();
    setJob({ fraction: 0, eta: null });
    try {
      const out = await api.processPending(roll.id, (p) => setJob({ fraction: p.fraction, eta: p.eta_ms }));
      const now = useStore.getState().roll;
      if (now && now.id === out.roll.id) {
        const fresh = new Map(out.roll.frames.map((f) => [f.id, f]));
        setRoll({ ...now, frames: now.frames.map((f) => (isPending(f) ? fresh.get(f.id) ?? f : f)) });
      }
    } finally {
      setJob(null);
    }
  };

  // Keys.
  const zoomRef = useRef({ zoom, fit });
  zoomRef.current = { zoom, fit };
  const keys: Record<string, () => void> = {
    ...zoomKeys(() => zoomRef.current, setZoom),
    Escape: () => setCorner(null),
    Enter: confirm,
    l: () => setLoupe((v) => !v),
    g: () => setThirds((v) => !v),
    p: () => setShowResult((v) => !v),
    d: () => void redetect(),
  };
  if (corner !== null) {
    keys.Tab = () => setCorner((corner + 1) % 4);
    keys["shift+Tab"] = () => setCorner((corner + 3) % 4);
    const dirs: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    for (const [k, [dx, dy]] of Object.entries(dirs)) {
      keys[k] = () => nudgeCorner(corner, dx, dy);
      keys[`shift+${k}`] = () => nudgeCorner(corner, dx * 10, dy * 10);
    }
  } else {
    keys.ArrowLeft = () => step(-1);
    keys.ArrowRight = () => step(1);
  }
  const keysRef = useRef(keys);
  keysRef.current = keys;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const mod = e.metaKey || e.ctrlKey;
      if (!mod && isEditable(e.target)) return;
      if (e.key === "Enter" && e.target instanceof HTMLButtonElement) return;
      const fn = keysRef.current[shortcutKey(e)];
      if (!fn) return;
      e.preventDefault();
      fn();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!roll) {
    return (
      <div className="fs">
        <TopBar title="Film Negative Guide" step="frame" onStep={goTo} />
      </div>
    );
  }

  const done = frames.filter((f) => !isPending(f));
  const waiting = frames.length - done.length;
  const counts = {
    auto: done.filter((f) => f.geometry.status === "auto").length,
    review: done.filter((f) => f.geometry.status === "needs_review").length,
    confirmed: done.filter((f) => f.geometry.status === "confirmed").length,
  };
  const aspect = frame && frame.width > 0 ? frame.width / frame.height : 1.5;
  const proxyHeight = aspect >= 1 ? PROXY_EDGE / aspect : PROXY_EDGE;
  const g = frame?.geometry;
  const px = g && frame ? g.corners.map(([x, y]) => [Math.round(x * frame.width), Math.round(y * frame.height)]) : [];
  const status = frame ? statusOf(frame) : null;
  const leaving = (s: "frame" | "color" | "export") => {
    void flush();
    goTo(s);
  };
  const more: MenuItem[] = [
    { kind: "toggle", label: "Loupe", hint: "L", checked: loupe, onSelect: () => setLoupe((v) => !v) },
    { kind: "toggle", label: "Thirds", hint: "G", checked: thirds, onSelect: () => setThirds((v) => !v) },
    { kind: "separator" },
    { label: "Re-detect", hint: "D", onSelect: () => void redetect(), disabled: !ready },
    { label: "Re-detect all", onSelect: () => void redetectAll() },
    { label: "Apply to all frames", onSelect: () => void applyToAll(), disabled: !ready },
    { kind: "separator" },
    { label: "Auto-rotate roll", onSelect: () => void autoRotate(), disabled: rotating || !!job || done.length === 0 },
    { label: "Rotation is right", onSelect: rotationIsRight, disabled: !ready || g?.orientation === "manual" },
    ...details.items,
  ];

  return (
    <div className="fs">
      <TopBar
        title={roll.name}
        sub={labelLine(roll, `Frame ${index + 1} of ${frames.length}`)}
        step="frame"
        onStep={leaving}
        right={
          <button type="button" className="tool quiet" onClick={() => { void flush(); goTo("library"); }}>
            Library
          </button>
        }
      />
      <Toolbar label="Frame tools">
        <ZoomControls zoom={zoom} fit={fit ?? 1} onChange={setZoom} disabled={fit === null || !ready || showResult} />
        <ToggleButton pressed={showResult} onChange={setShowResult} hint="P">Show result</ToggleButton>
        {ready && g?.orientation === "unsure" && <span className="fs-chip">Check rotation</span>}
        <span className="spacer" />
        <span className="mono dim">
          {counts.auto} auto · {counts.review} need review · {counts.confirmed} confirmed
        </span>
        <span className="spacer" />
        <ToolButton className="quiet" onClick={() => void doUndo()}>
          <span aria-hidden="true">↶ </span>Undo
        </ToolButton>
        <Menu items={more} />
      </Toolbar>
      <div className="fs-body">
        <Panel side="left">
          <Section title="Frames" aside="conf.">
            <ul className="fl" aria-label="Frame list">
              {frames.map((f, i) => {
                const s = statusOf(f);
                return (
                  <li key={f.id} className={f.id === frameId ? "on" : undefined}>
                    <button type="button" aria-current={f.id === frameId ? "true" : undefined} onClick={() => go(f.id)}>
                      <span className="mono">{index2(i)}</span>
                      <span className={s.className}>{s.label}</span>
                      <span className="mono">{f.geometry.confidence.toFixed(2)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Section>
        </Panel>
        <div className="fs-center">
          {(rotating || notice) && (
            <div className="fs-banner" role="status">
              <span>{rotating ? "Turning frames upright…" : notice}</span>
            </div>
          )}
          {waiting > 0 && (
            <div className="fs-banner" role="status">
              <span>{waiting} scans are not processed yet</span>
              {job ? (
                <>
                  <span className="fs-banner-bar"><ProgressBar fraction={job.fraction} /></span>
                  <span className="mono dim">{formatEta(job.eta)}</span>
                </>
              ) : (
                <ToolButton onClick={() => void resume()}>Resume</ToolButton>
              )}
            </div>
          )}
          <div ref={stageRef} className={zoom === "fit" || showResult ? "fs-stage fit" : "fs-stage"}>
            {frame && !ready && <p className="fs-empty">This scan is not processed yet.</p>}
            {frame && ready && showResult && (
              <div className="fs-result">{resultUrl && <img src={resultUrl} alt={`Result of frame ${index2(index)}`} />}</div>
            )}
            {frame && ready && !showResult && g && (
              <CornerEditor
                scan={() => api.getScanPreview(roll.id, frame.id)}
                scanKey={`${roll.id}/${frame.id}`}
                aspect={aspect}
                geometry={g}
                selected={corner}
                onSelect={setCorner}
                loupe={loupe}
                thirds={thirds}
                zoom={zoom}
                onZoom={setZoom}
                onFit={setFit}
                unit={proxyHeight}
                stageRef={stageRef}
                onChange={(next) => {
                  replaceGeometry(frame.id, next);
                  schedule(roll.id, frame.id, next);
                }}
                onCommit={(next, before) => {
                  const i = next.corners.findIndex((c, k) => c[0] !== before.corners[k][0] || c[1] !== before.corners[k][1]);
                  commit(`Corner ${CORNERS[Math.max(0, i)]}`, cornerDetail(next, Math.max(0, i)), next, before, true);
                }}
              />
            )}
          </div>
        </div>
        <Panel side="right">
          <Section title="Detection" aside={status ? <span className={status.className}>{status.label}</span> : undefined}>
            <KeyValue
              rows={[
                ["Status", status?.label ?? "—"],
                ["Confidence", frame && ready ? frame.geometry.confidence.toFixed(2) : "—"],
              ]}
            />
          </Section>
          <Section title="Corners" aside="px" collapsible defaultOpen={false} storageKey={sectionKey("frame", "Corners")}>
            <p className="fs-hint">Drag a corner, or select one and nudge it with the arrow keys; Tab moves to the next.</p>
            <table className="fs-corners">
              <thead>
                <tr><th /><th>X</th><th>Y</th></tr>
              </thead>
              <tbody>
                {CORNERS.map((name, i) => (
                  <tr key={name} className={corner === i ? "on" : undefined}>
                    <th>
                      <button type="button" aria-pressed={corner === i} onClick={() => setCorner(i)} disabled={!ready}>
                        {name}
                        {corner === i && <span aria-hidden="true"> ●</span>}
                      </button>
                    </th>
                    {([0, 1] as const).map((axis) => (
                      <td key={axis}>
                        {frame && ready ? (
                          px[i][axis]
                        ) : (
                          <span className="dim">—</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
          <Section title="Orientation">
            <div className="fs-btns">
              <ToolButton onClick={() => rotate(-90)} disabled={!ready}>⟲ 90°</ToolButton>
              <ToolButton onClick={() => rotate(90)} disabled={!ready}>⟳ 90°</ToolButton>
              <ToolButton onClick={() => edit("Flip ↔", (x) => ({ flip_h: !x.flip_h }), (x) => (x.flip_h ? "on" : "off"))} disabled={!ready}>
                Flip ↔
              </ToolButton>
              <ToolButton onClick={() => edit("Flip ↕", (x) => ({ flip_v: !x.flip_v }), (x) => (x.flip_v ? "on" : "off"))} disabled={!ready}>
                Flip ↕
              </ToolButton>
            </div>
            {g && ready && (
              <>
                <Slider
                  label="Inset"
                  value={Number((g.inset * 100).toFixed(1))}
                  min={0}
                  max={5}
                  step={0.1}
                  decimals={1}
                  neutral={0}
                  suffix="%"
                  onChange={(v) => live(() => ({ inset: v / 100 }))}
                  onCommit={(v) => settle("Inset", () => ({ inset: v / 100 }), (x) => `${(x.inset * 100).toFixed(1)}%`)}
                />
                <Slider
                  label="Straighten"
                  value={g.straighten}
                  min={-10}
                  max={10}
                  step={0.1}
                  decimals={1}
                  neutral={0}
                  suffix="°"
                  onChange={(v) => live(() => ({ straighten: v }))}
                  onCommit={(v) => settle("Straighten", () => ({ straighten: v }), (x) => `${signed(x.straighten, 1)}°`)}
                />
              </>
            )}
          </Section>
          <Section title="Result">
            <KeyValue
              rows={[
                ["Size", size ? `${size[0]} × ${size[1]} px` : "—"],
                ["Aspect", size ? (size[0] / size[1]).toFixed(2) : "—"],
                ["Megapixels", size ? ((size[0] * size[1]) / 1e6).toFixed(1) : "—"],
              ]}
            />
          </Section>
          <button type="button" className="cta" onClick={confirm} disabled={!ready}>
            Confirm · next frame<span aria-hidden="true"> ↵</span>
          </button>
        </Panel>
      </div>
      <Filmstrip
        frames={frames}
        selectedId={frameId}
        selectedIds={selectedIds.length > 0 ? selectedIds : frameId ? [frameId] : []}
        kind="scan"
        dot={(f) => (!isPending(f) && f.geometry.orientation === "unsure" ? "Check rotation" : null)}
        badge={(f) => {
          const s = statusOf(f);
          if (isPending(f)) return <b className="dim">pending</b>;
          return <b className={s.className || "ok"}>{f.geometry.status === "needs_review" ? "review" : s.label.toLowerCase()}</b>;
        }}
        onSelect={(id, ids) => {
          setCorner(null);
          selectFrame(id);
          setSelectedIds(ids);
        }}
      />
      <StatusBar
        left={[
          `${zoom === "fit" ? `Fit${fit === null ? "" : ` · ${percent(fit)}`}` : percent(zoom)} · ${frame ? `${frame.width} × ${frame.height}` : "—"} px`,
          corner !== null ? `Corner ${CORNERS[corner]} selected` : "No corner selected",
        ]}
        right={["Tab next corner", `arrows 1 px · ${keyLabel("shift")} 10 px`, "Esc clear corner", "↵ confirm"]}
      />
      {details.dialog}
    </div>
  );
}
