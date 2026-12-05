import { api } from "../api";
import type { Frame, Geometry } from "../api";
import { useStore } from "../store";
import Stepper from "../components/Stepper";
import Filmstrip from "../components/Filmstrip";
import Slider from "../components/Slider";
import CornerEditor from "../components/CornerEditor";

export default function FrameStep() {
  const roll = useStore((s) => s.roll);
  const selectedFrameId = useStore((s) => s.selectedFrameId);
  const selectFrame = useStore((s) => s.selectFrame);
  const setRoll = useStore((s) => s.setRoll);
  const goTo = useStore((s) => s.goTo);

  if (!roll) {
    return (
      <div className="app">
        <Stepper />
      </div>
    );
  }

  const frame = roll.frames.find((f) => f.id === selectedFrameId) ?? roll.frames[0];
  const found = roll.frames.filter((f) => f.geometry.status !== "needs_review").length;

  const current = () => {
    const r = useStore.getState().roll;
    return r?.frames.find((f) => f.id === frame?.id) ?? null;
  };

  const replaceGeometry = (g: Geometry) => {
    const r = useStore.getState().roll;
    if (!r || !frame) return;
    setRoll({ ...r, frames: r.frames.map((f) => (f.id === frame.id ? { ...f, geometry: g } : f)) });
  };

  const commit = (g: Geometry) => {
    if (!frame) return;
    const next: Geometry = { ...g, status: "confirmed" };
    replaceGeometry(next);
    void api.setGeometry(roll.id, frame.id, next);
  };

  const edit = (change: (g: Geometry) => Partial<Geometry>) => {
    const f = current();
    if (f) commit({ ...f.geometry, ...change(f.geometry) });
  };

  const rotate = (delta: number) =>
    edit((g) => ({ rotation: (((g.rotation + delta) % 360) + 360) % 360 as Geometry["rotation"] }));

  const findAgain = async () => {
    if (!frame) return;
    replaceGeometry(await api.redetectFrame(roll.id, frame.id));
  };

  const applyToAll = async () => {
    if (!frame) return;
    setRoll(await api.applyGeometryToRoll(roll.id, frame.id));
  };

  return (
    <div className="app">
      <Stepper />
      <main className="main-view">
        {frame && (
          <CornerEditor
            scan={() => api.getScanPreview(roll.id, frame.id)}
            scanKey={`${roll.id}/${frame.id}`}
            aspect={frame.width === 0 ? 1.5 : frame.width / frame.height}
            geometry={frame.geometry}
            onChange={replaceGeometry}
            onCommit={commit}
          />
        )}
      </main>
      <aside className="side-panel">
        <p>Frame found on {found} of {roll.frames.length}</p>
        {frame?.geometry.status === "needs_review" && (
          <p className="warning">Could not find this frame reliably. Drag the corners to the edges of the picture.</p>
        )}
        <p className="help">Drag a corner to correct it. Keystone and rotation are fixed from the four corners.</p>
        <div className="button-row">
          <button onClick={() => rotate(-90)} disabled={!frame}>Rotate left</button>
          <button onClick={() => rotate(90)} disabled={!frame}>Rotate right</button>
          <button onClick={() => edit((g) => ({ flip_h: !g.flip_h }))} disabled={!frame}>Flip</button>
        </div>
        {frame && (
          <>
            <Slider
              label="Inset"
              value={frame.geometry.inset * 100}
              min={0}
              max={5}
              step={0.1}
              onChange={(v) => replaceGeometry({ ...frame.geometry, inset: v / 100 })}
              onCommit={(v) => edit(() => ({ inset: v / 100 }))}
            />
            <p className="help">Trims a sliver inside the edge so no border shows.</p>
          </>
        )}
        <button onClick={findAgain} disabled={!frame}>Find frame again</button>
        <button onClick={applyToAll} disabled={!frame}>Use these corners for all frames</button>
        <button className="primary" onClick={() => goTo("color")}>Next: Color</button>
      </aside>
      <Filmstrip
        roll={roll}
        selectedId={frame?.id ?? null}
        onSelect={selectFrame}
        thumbFor={(f: Frame) => api.getScanPreview(roll.id, f.id)}
        version={0}
        badgeFor={(f) => (f.geometry.status === "needs_review" ? "Check" : null)}
      />
    </div>
  );
}
