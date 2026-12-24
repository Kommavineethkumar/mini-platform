// How the person likes "Your apps" on Start: its order, and the apps pinned to the top. Kept in Builder's own storage: Mini runs
// an app's page in a sealed frame, where the browser's localStorage is not there to write to.

export type AppsOrder = "recent" | "name";
export interface StartPrefs {
  order: AppsOrder;
  /** Ids of the pinned apps. An app that is gone may still be named here; Undo of a delete then finds its pin again. */
  pins: readonly string[];
}

export const START_PREFS_KEY = "builder:start-prefs";
export const NO_PREFS: StartPrefs = { order: "recent", pins: [] };
/** Pins kept at most; the oldest go first. */
const MAX_PINS = 200;

/** What storage holds, checked; anything that is not a choice reads as none made. */
export function readStartPrefs(raw: unknown): StartPrefs {
  if (!raw || typeof raw !== "object") return NO_PREFS;
  const order: AppsOrder = "order" in raw && raw.order === "name" ? "name" : "recent";
  const pins = "pins" in raw && Array.isArray(raw.pins) ? raw.pins.filter((x): x is string => typeof x === "string") : [];
  return { order, pins: pins.slice(-MAX_PINS) };
}

export const withOrder = (p: StartPrefs, order: AppsOrder): StartPrefs => ({ ...p, order });

/** Pins the app, or takes its pin off. Says which, so the same change can be made again on what another window kept. */
export function withPin(p: StartPrefs, id: string, on: boolean): StartPrefs {
  const rest = p.pins.filter((x) => x !== id);
  return { ...p, pins: on ? [...rest, id].slice(-MAX_PINS) : rest };
}
