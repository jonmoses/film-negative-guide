import { create } from "zustand";
import { api } from "./api";
import type { Adjust, Id, Roll, Settings } from "./api";

export type Screen = "library" | "import" | "frame" | "color" | "export";

export interface StoreState {
  screen: Screen;
  roll: Roll | null;
  selectedFrameId: Id | null;
  settings: Settings | null;
  clipboard: Adjust | null;
  tuningOpen: boolean;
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
}

export const initialState: StoreState = {
  screen: "library",
  roll: null,
  selectedFrameId: null,
  settings: null,
  clipboard: null,
  tuningOpen: false,
};

export const useStore = create<StoreState & StoreActions>()((set) => ({
  ...initialState,
  goTo: (screen) => set({ screen }),
  openRoll: async (rollId, to) => {
    const roll = await api.getRoll(rollId);
    set({ roll, selectedFrameId: roll.frames[0]?.id ?? null, screen: to === "frame" ? "frame" : "color" });
  },
  setRoll: (roll) => set({ roll }),
  selectFrame: (id) => set({ selectedFrameId: id }),
  loadSettings: async () => {
    const settings = await api.getSettings();
    set({ settings });
  },
  setSettings: (settings) => set({ settings }),
  setClipboard: (adjust) => set({ clipboard: adjust }),
  toggleTuning: () => set((s) => ({ tuningOpen: !s.tuningOpen })),
}));
