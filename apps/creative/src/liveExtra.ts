// Creative's share of a live session's presence `live` extras, kept in one place.
//
// `LiveSession.setLive(extra)` replaces the whole of what an app shares beside the session's own signal, so two parts of
// Creative that each call it would wipe one another's keys. Every part of Creative that shares something for the moment
// (a wave, a note on a card, a pointer) sets its own key here instead, and this merges the keys before handing them on.
import type { LiveSession } from "@mini/sdk";

type Extras = Record<string, unknown>;
const held = new WeakMap<LiveSession, Extras>();

/** Share `value` under `key` for as long as it lasts, or take that key down with `null`. Other keys are kept. */
export function setLiveExtra(live: LiveSession, key: string, value: unknown): void {
  const next: Extras = { ...(held.get(live) ?? {}) };
  if (value === null || value === undefined) delete next[key];
  else next[key] = value;
  held.set(live, next);
  live.setLive(Object.keys(next).length ? next : null);
}

/** What this window is sharing under `key` right now, or undefined. */
export function liveExtra(live: LiveSession, key: string): unknown {
  return held.get(live)?.[key];
}
