// Trail (Labs, Builder setting `labsTrail`, off by default; docs/design/trail.md). Work remembers every app it passed through.
// A prompt that arrives from Canvas or Creative with the lab on brings the trail it came with (and its sender as the last
// stop); once the person presses Make it, the new app keeps that trail on this device, shows it as a line of chips, and Send
// to… carries it onward. Off, Builder reads no trail, keeps none and sends none.
import { arrivedTrail, readTrailBook, type TrailBackCheck, type TrailEntry, type TrailStop } from "@mini/kit";
import { HANDOFF_KEY, projectParam, readBack, TAKE_LIMITS } from "./handoff";

/** Builder's own Labs switch (manifest setting `labsTrail`, off by default). */
export const LABS_TRAIL = "labsTrail";
export const trailOn = (settings: unknown): boolean =>
  typeof settings === "object" && settings !== null && (settings as Record<string, unknown>)[LABS_TRAIL] === true;

/** Where this device keeps the trail each app made from a hand-off came with, by project id. */
export const TRAIL_BOOK_KEY = "mini.builder.trails.v1";

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/**
 * The way back to a stop, by the rules Builder already uses: one of the person's apps as `{ project }` opens it
 * (`projectParam`), and a Canvas link or a Creative session as a hand-off's own `back` is read.
 */
export const checkBack: TrailBackCheck = (from, v) => {
  if (from === "builder") {
    const project = rec(v) ? projectParam(v) : null;
    return project ? { project } : undefined;
  }
  return readBack(from, v)?.params;
};

/** The trail a "Make an app from this" came with, its sender last; null when the params carry no hand-off. */
export function promptTrail(params: unknown): TrailStop[] | null {
  const p = rec(params);
  return p && HANDOFF_KEY in p ? arrivedTrail(p[HANDOFF_KEY], checkBack, TAKE_LIMITS.title) : null;
}

export const readBook = (stored: unknown): TrailEntry[] => readTrailBook(stored, checkBack);
