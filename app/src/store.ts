import { create } from "zustand";
import { api } from "./api";
import type { Adjust, Geometry, Id, Roll, Settings } from "./api";

export type Screen = "library" | "import" | "frame" | "color" | "export";

export type Patch =
  | { kind: "roll_adjust"; adjust: Adjust }
  | { kind: "frame_adjust"; frameId: Id; adjust: Adjust }
  | { kind: "geometry"; frameId: Id; geometry: Geometry };
export interface HistoryEntry { label: string; detail: string; undo: Patch; redo: Patch }

const HISTORY_LIMIT = 100;
/** The Color screen's Tuning section; see `sectionKey` in ui/Panel. */
export const TUNING_KEY = "fng.section.color.Tuning";

function readTuningOpen(): boolean {
  try {
    return localStorage.getItem(TUNING_KEY) === "open";
  } catch {
    return false;
  }
}

export interface StoreState {
  screen: Screen;
  roll: Roll | null;
  selectedFrameId: Id | null;
  settings: Settings | null;
  clipboard: Adjust | null;
  tuningOpen: boolean;
  selectedIds: Id[];
  history: HistoryEntry[];
  cursor: number;
}

export interface StoreActions {
  goTo(screen: Screen): void;
  openRoll(rollId: Id, to?: "frame"): Promise<void>;
  setRoll(roll: Roll): void;
  selectFrame(id: Id | null): void;
  loadSettings(): Promise<void>;
  setSettings(settings: Settings): void;
  setClipboard(adjust: Adjust | null): void;
  toggleTuning(): void;
  setSelectedIds(ids: Id[]): void;
  pushHistory(entry: HistoryEntry): void;
  undo(): Promise<void>;
  redo(): Promise<void>;
  clearHistory(): void;
}

export const initialState: StoreState = {
  screen: "library",
  roll: null,
  selectedFrameId: null,
  settings: null,
  clipboard: null,
  tuningOpen: readTuningOpen(),
  selectedIds: [],
  history: [],
  cursor: 0,
};

const freshHistory = { history: [] as HistoryEntry[], cursor: 0, selectedIds: [] as Id[] };

/** Saves `patch` through the Api. */
async function savePatch(rollId: Id, patch: Patch): Promise<void> {
  switch (patch.kind) {
    case "roll_adjust":
      return api.setRollAdjust(rollId, patch.adjust);
    case "frame_adjust":
      return api.setFrameAdjust(rollId, patch.frameId, patch.adjust);
    case "geometry":
      return api.setGeometry(rollId, patch.frameId, patch.geometry);
  }
}

/** `roll` with `patch` applied. */
function withPatch(roll: Roll, patch: Patch): Roll {
  switch (patch.kind) {
    case "roll_adjust":
      return { ...roll, adjust: patch.adjust };
    case "frame_adjust":
      return { ...roll, frames: roll.frames.map((f) => (f.id === patch.frameId ? { ...f, adjust: patch.adjust } : f)) };
    case "geometry":
      return { ...roll, frames: roll.frames.map((f) => (f.id === patch.frameId ? { ...f, geometry: patch.geometry } : f)) };
  }
}

export const useStore = create<StoreState & StoreActions>()((set, get) => ({
  ...initialState,
  goTo: (screen) => set({ screen }),
  openRoll: async (rollId, to) => {
    const roll = await api.getRoll(rollId);
    set({ roll, selectedFrameId: roll.frames[0]?.id ?? null, screen: to === "frame" ? "frame" : "color", ...freshHistory });
  },
  setRoll: (roll) => set((s) => (s.roll && s.roll.id !== roll.id ? { roll, ...freshHistory } : { roll })),
  selectFrame: (id) => set({ selectedFrameId: id }),
  loadSettings: async () => {
    const settings = await api.getSettings();
    set({ settings });
  },
  setSettings: (settings) => set({ settings }),
  setClipboard: (adjust) => set({ clipboard: adjust }),
  toggleTuning: () =>
    set((s) => {
      const tuningOpen = !s.tuningOpen;
      try {
        localStorage.setItem(TUNING_KEY, tuningOpen ? "open" : "closed");
      } catch {
        // Storage unavailable: keep the state for this session only.
      }
      return { tuningOpen };
    }),
  setSelectedIds: (ids) => set({ selectedIds: ids }),
  pushHistory: (entry) =>
    set((s) => {
      const history = [...s.history.slice(0, s.cursor), entry].slice(-HISTORY_LIMIT);
      return { history, cursor: history.length };
    }),
  undo: async () => {
    const { roll, history, cursor } = get();
    if (!roll || cursor === 0) return;
    const entry = history[cursor - 1];
    await savePatch(roll.id, entry.undo);
    const now = get().roll;
    if (!now || now.id !== roll.id) return;
    set({ roll: withPatch(now, entry.undo), cursor: cursor - 1 });
  },
  redo: async () => {
    const { roll, history, cursor } = get();
    if (!roll || cursor >= history.length) return;
    const entry = history[cursor];
    await savePatch(roll.id, entry.redo);
    const now = get().roll;
    if (!now || now.id !== roll.id) return;
    set({ roll: withPatch(now, entry.redo), cursor: cursor + 1 });
  },
  clearHistory: () => set({ history: [], cursor: 0 }),
}));
