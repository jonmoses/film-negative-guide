import { mockApi } from "./mock";
import { tauriApi } from "./tauri";
import type { Api } from "./types";

export const api: Api = "__TAURI_INTERNALS__" in window ? tauriApi : mockApi;
export type * from "./types";
