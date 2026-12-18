// The review follows the sketch into the app (Trail, Labs: Canvas `labsTrail`; docs/design/trail.md "The review follows the sketch
// into the app"). A frame drawn as a screen can go to Creative first ("Start a session about this": a review of the sketch) and to
// Builder later ("Make an app from this"). Canvas never learns which session Creative started, so it gives each sketch it sends for
// review a fresh random key (`sketchKey`, 16 letters and digits) and keeps, on this device, which frame on which board it gave
// that key to. When the same frame later goes to Builder, the hand-off carries `review: { sketchKey }`; Builder passes it on to
// Creative once the app is made, and Creative makes that session the app's review session.
//
// - The key is random: it says nothing about the board, the frame or anyone. It names one send, and only Creative can tell
//   which session it started from it.
// - Kept per device in `mini.canvas.sketchreviews.v1`: `{ v: 1, reviews: [{ board, frame, sketchKey, at }] }`, the newest 40,
//   one per frame and board (sending the frame for review again replaces the key: the newest session is the one that follows).
//   Read strictly: another version, an unknown key, or a board, frame, key or time off the rules drops the entry.
// - Lab off: no key is made or sent, nothing is kept, and Make an app from this carries no `review`.
// - Where this frame went (FrameWhereMark.tsx): an entry may also keep `title`, the name the review was offered under (the frame's
//   name as sent, one line of at most 120), so the panel can name the review. Entries without it read as before.
//
// Pure, but for `sketchReviewIn` and `keepSketchReviewIn`, which are handed this device's kv.
import { WORK_SKETCH_KEY, type Kv } from "@mini/sdk";

export const SKETCH_REVIEWS_KEY = "mini.canvas.sketchreviews.v1";
export const SKETCH_REVIEWS_LIMITS = { entries: 40, board: 200, title: 120 } as const;

/** One sketch sent for review: the board's key (App.tsx `boardKey`), the frame's id, the key it went with, when, and its name. */
export interface SketchReview { board: string; frame: string; sketchKey: string; at: number; title?: string }

/** A frame's id as the board keeps it ("f:1", "ab12:7"). */
const FRAME = /^[a-z0-9]{1,16}:\d{1,9}$/;
const KEYS = ["board", "frame", "sketchKey", "at"];
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const oneLine = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= SKETCH_REVIEWS_LIMITS.title && v.trim() === v && !/[\u0000-\u001f\u007f\u2028\u2029]/.test(v);
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** A fresh key: 16 random letters and digits (lower case), from the platform's random source when there is one. */
export function newSketchKey(random?: () => number): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  if (!random && typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    for (const b of bytes) out += chars[b % chars.length];
    return out;
  }
  const r = random ?? Math.random;
  for (let i = 0; i < 16; i++) out += chars[Math.floor(r() * chars.length) % chars.length];
  return out;
}

/** One entry, read strictly: exactly its own keys, each within the rules. */
function readReview(v: unknown): SketchReview | null {
  const o = rec(v);
  if (!o || !KEYS.every((k) => k in o) || !Object.keys(o).every((k) => KEYS.includes(k) || k === "title")) return null;
  const { board, frame, sketchKey, at, title } = o;
  if (title !== undefined && !oneLine(title)) return null;
  if (typeof board !== "string" || !board || board.length > SKETCH_REVIEWS_LIMITS.board) return null;
  if (typeof frame !== "string" || !FRAME.test(frame) || typeof sketchKey !== "string" || !WORK_SKETCH_KEY.test(sketchKey)) return null;
  if (typeof at !== "number" || !Number.isFinite(at) || at < 0) return null;
  return { board, frame, sketchKey, at: Math.round(at), ...(title !== undefined ? { title } : {}) };
}

/** The record as stored: well-formed entries only, one per board and frame (the last kept), the newest last. */
export function readSketchReviews(stored: unknown): SketchReview[] {
  const o = rec(stored);
  if (o?.v !== 1 || !Array.isArray(o.reviews)) return [];
  const by = new Map<string, SketchReview>();
  for (const raw of o.reviews.slice(-SKETCH_REVIEWS_LIMITS.entries * 2)) {
    const r = readReview(raw);
    if (!r) continue;
    const k = `${r.board}\u0000${r.frame}`;
    by.delete(k);
    by.set(k, r);
  }
  return [...by.values()].slice(-SKETCH_REVIEWS_LIMITS.entries);
}

/** A name kept with a review: one line, spaces folded, at most 120 characters; undefined when there are no words. */
export function reviewTitle(v: string | undefined): string | undefined {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  const t = (v ?? "").replace(/[\s\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim();
  return t ? (t.length > SKETCH_REVIEWS_LIMITS.title ? t.slice(0, SKETCH_REVIEWS_LIMITS.title).trimEnd() : t) : undefined;
}

/** The record with `r` kept as the newest, replacing any for the same board and frame. A bad entry is not kept. */
export function keepSketchReview(list: readonly SketchReview[], r: SketchReview): SketchReview[] {
  const { title, ...rest } = r;
  const name = reviewTitle(title);
  const read = readReview(name ? { ...rest, title: name } : rest);
  if (!read) return [...list];
  return [...list.filter((e) => e.board !== read.board || e.frame !== read.frame), read].slice(-SKETCH_REVIEWS_LIMITS.entries);
}

export const storedSketchReviews = (list: readonly SketchReview[]) => ({ v: 1 as const, reviews: [...list] });

/** The key the frame was last sent for review with on this board, or null. */
export function sketchReviewFor(list: readonly SketchReview[], board: string | null | undefined, frame: string | null | undefined): string | null {
  if (!board || !frame) return null;
  return sketchReviewEntry(list, board, frame)?.sketchKey ?? null;
}

/** The entry for `frame` on `board`, or null: the frame was not sent for review from this device. */
export function sketchReviewEntry(list: readonly SketchReview[], board: string | null | undefined, frame: string | null | undefined): SketchReview | null {
  if (!board || !frame) return null;
  return list.find((e) => e.board === board && e.frame === frame) ?? null;
}

const kept = new Set<() => void>();
/** Called whenever a sketch sent for review is kept on this device, so Where this frame went can list it. */
export function onSketchReviewKept(fn: () => void): () => void {
  kept.add(fn);
  return () => { kept.delete(fn); };
}

/** Every sketch sent for review from this device; none when there is no kv or it cannot be read. */
export async function readSketchReviewsIn(kv: Pick<Kv, "get"> | undefined): Promise<SketchReview[]> {
  if (!kv) return [];
  try { return readSketchReviews(await kv.get(SKETCH_REVIEWS_KEY)); } catch { return []; }
}

/** The key `frame` on `board` was last sent for review with, read from this device's kv; null when none or unreadable. */
export async function sketchReviewIn(kv: Pick<Kv, "get"> | undefined, board: string | null, frame: string): Promise<string | null> {
  if (!kv || !board) return null;
  try { return sketchReviewFor(readSketchReviews(await kv.get(SKETCH_REVIEWS_KEY)), board, frame); } catch { return null; }
}

/** Keep on this device that `r.frame` went for review with `r.sketchKey`. Quiet when it cannot be kept. */
export async function keepSketchReviewIn(kv: Pick<Kv, "get" | "set"> | undefined, r: SketchReview): Promise<void> {
  if (!kv) return;
  try { await kv.set(SKETCH_REVIEWS_KEY, storedSketchReviews(keepSketchReview(readSketchReviews(await kv.get(SKETCH_REVIEWS_KEY)), r))); } catch { return; /* the next send for review keeps it */ }
  for (const fn of [...kept]) fn();
}
