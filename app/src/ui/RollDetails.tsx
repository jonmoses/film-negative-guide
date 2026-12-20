import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import type { Id, Roll, RollInfo } from "../api";
import "./roll-details.css";

/** The ISO choices offered; a stored value outside them is offered as well. */
export const ISO_CHOICES = [25, 50, 64, 100, 125, 160, 200, 250, 320, 400, 500, 800, 1600, 3200];

export const emptyRollInfo = (): RollInfo => ({ name: "", film_stock: "", iso: null, shot_on: null, dev_notes: "" });

/** The labels of a roll or roll summary. */
export const rollInfoOf = (r: RollInfo): RollInfo => ({
  name: r.name, film_stock: r.film_stock, iso: r.iso ?? null, shot_on: r.shot_on ?? null, dev_notes: r.dev_notes ?? "",
});

/** "Kodak Portra 400 · ISO 400 · …": the parts that are set, joined; empty parts are left out. */
export function labelLine(r: { film_stock: string; iso: number | null }, ...rest: string[]): string {
  return [r.film_stock.trim(), r.iso ? `ISO ${r.iso}` : "", ...rest].filter((s) => s !== "").join(" · ");
}

/** Film stocks already used in the library, for the Film stock suggestions. */
export function useFilmStocks(): string[] {
  const [stocks, setStocks] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    api.listRolls().then(
      (rolls) => {
        if (!live) return;
        const set = new Set(rolls.filter((r) => r.kind === "roll").map((r) => r.film_stock.trim()).filter((s) => s !== ""));
        setStocks([...set].sort((a, b) => a.localeCompare(b)));
      },
      () => {},
    );
    return () => { live = false; };
  }, []);
  return stocks;
}

export interface RollFieldsProps {
  value: RollInfo;
  onChange: (value: RollInfo) => void;
  stocks: string[];
  autoFocus?: boolean;
}

/** Title, film stock, ISO, date shot and development notes: the Import form and the Roll details dialog. */
export function RollFields({ value, onChange, stocks, autoFocus }: RollFieldsProps) {
  const id = useId();
  const set = (patch: Partial<RollInfo>) => onChange({ ...value, ...patch });
  const isoChoices = value.iso !== null && !ISO_CHOICES.includes(value.iso) ? [...ISO_CHOICES, value.iso].sort((a, b) => a - b) : ISO_CHOICES;
  return (
    <div className="rf">
      <label>
        Title
        <input type="text" required autoFocus={autoFocus} value={value.name} onChange={(e) => set({ name: e.currentTarget.value })} />
      </label>
      <label>
        Film stock
        <input
          type="text"
          list={`${id}-stocks`}
          placeholder="Kodak Gold 200"
          value={value.film_stock}
          onChange={(e) => set({ film_stock: e.currentTarget.value })}
        />
      </label>
      <datalist id={`${id}-stocks`}>
        {stocks.map((s) => <option key={s} value={s} />)}
      </datalist>
      <label>
        ISO
        <select value={value.iso === null ? "" : String(value.iso)} onChange={(e) => set({ iso: e.currentTarget.value === "" ? null : Number(e.currentTarget.value) })}>
          <option value="">—</option>
          {isoChoices.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <label>
        Date shot
        <input type="date" value={value.shot_on ?? ""} onChange={(e) => set({ shot_on: e.currentTarget.value === "" ? null : e.currentTarget.value })} />
      </label>
      <label className="rf-notes">
        Development notes
        <textarea
          rows={4}
          placeholder="Lab, developer, push or pull, anything worth remembering"
          value={value.dev_notes}
          onChange={(e) => set({ dev_notes: e.currentTarget.value })}
        />
      </label>
    </div>
  );
}

export interface RollDetailsProps {
  rollId: Id;
  /** The stored labels the fields start from. */
  initial: RollInfo;
  onCancel: () => void;
  onSaved: (roll: Roll) => void;
}

const FOCUSABLE = "input, select, textarea, button, [href], [tabindex]:not([tabindex='-1'])";

/**
 * The Roll details dialog: a modal over the screen. Focus moves into it and returns
 * on close; Escape or a click on the backdrop cancels; Save is off while Title is empty.
 */
export function RollDetails({ rollId, initial, onCancel, onSaved }: RollDetailsProps) {
  const [value, setValue] = useState<RollInfo>(() => rollInfoOf(initial));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stocks = useFilmStocks();
  const titleId = useId();
  const box = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const before = document.activeElement;
    box.current?.querySelector<HTMLInputElement>("input")?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  const canSave = !saving && value.name.trim() !== "";

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      onSaved(await api.setRollInfo(rollId, value));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // The screen's shortcuts stay quiet while the dialog is open.
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    } else if (e.key === "Tab" && box.current) {
      const all = Array.from(box.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !(el as HTMLButtonElement).disabled);
      if (all.length === 0) return;
      const first = all[0];
      const last = all[all.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  return createPortal(
    <div className="rd-back" onKeyDown={onKeyDown} onPointerDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <form ref={box} className="rd" role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={save}>
        <h2 id={titleId}>Roll details</h2>
        <RollFields value={value} onChange={setValue} stocks={stocks} />
        {error && <p className="rd-error" role="alert">{error}</p>}
        <div className="rd-actions">
          <button type="button" className="tool" onClick={onCancel}>Cancel</button>
          <button type="submit" className="primary" disabled={!canSave}>Save</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
