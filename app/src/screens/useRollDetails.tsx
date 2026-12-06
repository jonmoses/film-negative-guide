import { useState, type ReactNode } from "react";
import { useStore } from "../store";
import { RollDetails, rollInfoOf, type MenuItem } from "../ui";

/**
 * "Roll details…" for a screen's More menu, and the dialog it opens. Nothing is
 * offered for the loose-frames collection. Saving updates the open roll's labels.
 */
export function useRollDetails(): { items: MenuItem[]; dialog: ReactNode } {
  const roll = useStore((s) => s.roll);
  const setRoll = useStore((s) => s.setRoll);
  const [open, setOpen] = useState(false);
  if (!roll || roll.kind !== "roll") return { items: [], dialog: null };
  const items: MenuItem[] = [{ kind: "separator" }, { label: "Roll details…", onSelect: () => setOpen(true) }];
  const dialog = open ? (
    <RollDetails
      rollId={roll.id}
      initial={roll}
      onCancel={() => setOpen(false)}
      onSaved={(saved) => {
        setOpen(false);
        const now = useStore.getState().roll;
        if (now && now.id === saved.id) setRoll({ ...now, ...rollInfoOf(saved) });
      }}
    />
  ) : null;
  return { items, dialog };
}
