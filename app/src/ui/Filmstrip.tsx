import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { Frame, Id } from "../api";
import { useStore } from "../store";
import { Thumb } from "./Thumb";

export interface FilmstripProps {
  frames: Frame[];
  selectedId: Id | null;
  selectedIds: Id[];
  kind: "positive" | "scan";
  badge?: (frame: Frame) => ReactNode;
  /** A small amber dot on the thumbnail, with this label, when it returns one. */
  dot?: (frame: Frame) => string | null;
  /** `id` is the frame now shown; `ids` the new multi-selection (always includes `id`). */
  onSelect: (id: Id, ids: Id[]) => void;
  /** Bumps every thumbnail's version, e.g. after an edit. */
  version?: number | string;
}

const index2 = (i: number) => String(i + 1).padStart(2, "0");

/**
 * Click selects; Cmd-click toggles membership in `selectedIds`; Shift-click
 * selects the range from the current frame; Left/Right move the selection.
 */
export function Filmstrip({ frames, selectedId, selectedIds, kind, badge, dot, onSelect, version }: FilmstripProps) {
  const rollId = useStore((s) => s.roll?.id ?? "");
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = list.current?.querySelector<HTMLElement>(".th.on");
    el?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selectedId]);

  const click = (frame: Frame, e: MouseEvent) => {
    const id = frame.id;
    if (e.metaKey || e.ctrlKey) {
      if (selectedIds.includes(id)) {
        const rest = selectedIds.filter((x) => x !== id);
        if (rest.length === 0) return onSelect(id, [id]);
        return onSelect(id === selectedId ? rest[rest.length - 1] : selectedId ?? rest[0], rest);
      }
      return onSelect(id, [...selectedIds, id]);
    }
    if (e.shiftKey && selectedId) {
      const a = frames.findIndex((f) => f.id === selectedId);
      const b = frames.findIndex((f) => f.id === id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        return onSelect(id, frames.slice(lo, hi + 1).map((f) => f.id));
      }
    }
    onSelect(id, [id]);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const i = frames.findIndex((f) => f.id === selectedId);
    const j = i < 0 ? 0 : i + (e.key === "ArrowRight" ? 1 : -1);
    if (j < 0 || j >= frames.length || j === i) return;
    onSelect(frames[j].id, [frames[j].id]);
  };

  return (
    <div
      ref={list}
      className="strip"
      role="listbox"
      aria-label="Frames"
      aria-multiselectable="true"
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      {frames.map((f, i) => {
        const on = f.id === selectedId;
        const multi = !on && selectedIds.includes(f.id);
        const mark = dot?.(f) ?? null;
        return (
          <div
            key={f.id}
            role="option"
            aria-label={`Frame ${index2(i)}`}
            aria-selected={on || multi}
            className={on ? "th on" : multi ? "th multi" : "th"}
            onClick={(e) => click(f, e)}
          >
            <div className="pic">
              <Thumb rollId={rollId} frameId={f.id} kind={kind} version={version} />
            </div>
            {mark && <i className="th-dot" role="img" aria-label={mark} title={mark} />}
            <span>
              <em>{index2(i)}</em>
              {badge?.(f)}
            </span>
          </div>
        );
      })}
    </div>
  );
}
