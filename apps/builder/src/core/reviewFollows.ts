// The review follows the sketch into the app (Trail, Labs: Builder `labsTrail`; docs/design/trail.md "The review follows the sketch
// into the app"). A screen drawn on a board can be reviewed in a Creative session before it is built ("Start a session about this")
// and then made into an app here ("Make an app from this"). Canvas gave the review a random key and sends the same key with the
// sketch (`review: { sketchKey }`); Builder keeps it with the sketch it keeps for the new app (core/arrivedSketch.ts) and, once the
// app is built and named, tells Creative once over `work.feedback.creative` (`made`, 1.5): `{ sketchKey, project, name, screen }`.
// Creative then makes that session the app's review session, so its cards come home here as notes and Update keeps it in step.
//
// Pure: reading the key strictly, the args, and the book marked as told.
import { parseWorkSketchKey, type WorkReviewMade, type WorkScreen } from "@mini/sdk";
import type { SketchBook, SketchRecord } from "./arrivedSketch";

/** The sketch's review, as a hand-off from Canvas and the kept record carry it: exactly `{ sketchKey }`. */
export interface SketchReviewRef { sketchKey: string }

/** `review` read strictly: exactly `{ sketchKey }` with a key of 16 letters and digits. Null otherwise; never throws. */
export function readSketchReview(v: unknown): SketchReviewRef | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.length !== 1 || keys[0] !== "sketchKey") return null;
  const sketchKey = parseWorkSketchKey(o.sketchKey);
  return sketchKey ? { sketchKey } : null;
}

/** The app's name as `made` carries it: one line, at most 120 characters. */
const NAME_MAX = 120;
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/**
 * What Builder tells Creative once the app made from a reviewed sketch is built: the sketch's key, the app (project), its name and
 * its screen in page order (left out when it has no parts). Null when there is nothing to tell: no sketch kept, no review with it,
 * already told, or no name yet. Only the app's words: no person.
 */
export function reviewMadeArgs(r: SketchRecord | null, name: string, screen: WorkScreen | null | undefined): WorkReviewMade | null {
  const n = cut(line(name), NAME_MAX);
  if (!r || r.reviewTold || !r.review || !n) return null;
  return { sketchKey: r.review.sketchKey, project: r.project, name: n, ...(screen?.length ? { screen: screen.map((p) => ({ k: p.k, t: p.t })) } : {}) };
}

/** The book with the sketch of `project` marked as told to Creative; the same book when there is none or it already was. */
export function markReviewTold(book: SketchBook, project: string): SketchBook {
  const r = book.find((e) => e.project === project);
  return !r || r.reviewTold ? book : book.map((e) => (e.project === project ? { ...e, reviewTold: true as const } : e));
}
