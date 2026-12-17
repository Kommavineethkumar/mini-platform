// Trail (Labs, Creative setting `labsTrail`, off by default; docs/design/trail.md). Work remembers every app it passed
// through. A session started from what Canvas or Builder sent keeps, on this device, the trail that came with it and its
// sender as the last stop; the session shows that path under its title, and Put on a board or Make an app from this carries
// it onward. Off, Creative reads no trail, keeps none and sends none.
import { arrivedTrail, readTrailBook, type TrailBackCheck, type TrailEntry, type TrailStop } from "@mini/kit";
import { HANDOFF_KEY, readBack, TAKE_LIMITS } from "./handoff";
import { isKind, LIMITS, SESSION_ID } from "./model";

/** Creative's own Labs switch (manifest setting `labsTrail`, off by default). */
export const TRAIL_SETTING = "labsTrail";
export const trailLab = (settings: unknown): boolean =>
  typeof settings === "object" && settings !== null && (settings as Record<string, unknown>)[TRAIL_SETTING] === true;

/** Where this device keeps the trail each session started from a hand-off came with, by session id. */
export const TRAIL_BOOK_KEY = "mini.creative.trails.v1";

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/**
 * The way back to a stop, by the rules Creative already uses: a session as `parseParams` opens it (an id, a title and a
 * kind), and a Canvas link or a Builder app as a hand-off's own `back` is read (handoff.ts).
 */
export const checkBack: TrailBackCheck = (from, v) => {
  if (from === "creative") {
    const b = rec(v);
    if (!b || typeof b.session !== "string" || !SESSION_ID.test(b.session) || typeof b.title !== "string" || !isKind(b.kind)) return undefined;
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
    const title = b.title.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim().slice(0, LIMITS.title);
    return { session: b.session, title: title || "Session", kind: b.kind };
  }
  return readBack(from, v)?.params;
};

/** The trail a "Start a session about this" came with, its sender last; null when the params carry no hand-off. */
export function sessionTrail(params: unknown): TrailStop[] | null {
  const p = rec(params);
  return p && HANDOFF_KEY in p ? arrivedTrail(p[HANDOFF_KEY], checkBack, TAKE_LIMITS.title) : null;
}

export const readBook = (stored: unknown): TrailEntry[] => readTrailBook(stored, checkBack);
