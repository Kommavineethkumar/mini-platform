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
// The review travels with the board (docs/design/trail.md "The review travels with the board"): the record above is only this
// device's, so a collaborator on another device saw no review row under the frame, could not open the review, and "Make an app from
// this" there carried no review for Creative to follow. Now the frame itself carries the sketch's key, `review: { sketch }` on the
// board (model.ts), which the board syncs to everyone on it: the random key alone, no title, no session, no person, no time.
//
// - The board's key wins. Canvas reads the frame's key first and falls back to this device's record (`reviewHere`, and
//   `sketchReviewIn` with the key on the board), for the review row in Where this frame went, its live count, Open, and the key Make an
//   app from this hands Builder. A record with another key (two people sent the sketch before the board synced) is left behind.
// - Which key the board holds. Unlike the talk, whose first key always stays, a review is sent again on purpose: "Start a session
//   about this" makes a fresh key each time, and the newest review is the one that follows the sketch into the app. So a fresh send
//   puts its key on the frame over any other (`markReviewInRoom` with `replace`); two at once are settled by the board's own room, the
//   same answer for everyone. Opening the review again (Where this frame went) never changes the frame's key: it only puts the key on
//   a frame that carries none yet (a review sent before this, known only to this device's record), so other devices find it too.
// - What stays on this device. The name the review was offered under (`title`) stays in `mini.canvas.sketchreviews.v1`: a device
//   that knows the review only from the board names it "Review of the sketch", the name for a review kept without one. Its state
//   still reads "Sketch sent for review", which is what the board says, never a word from Creative.
// - A copy of the frame does not carry the key (madeIn.ts `withoutMadeIn`), so a copy never opens the original's review.
//
// Pure, but for `sketchReviewIn`, `keepSketchReviewIn` and `markReviewInRoom`, which are handed this device's kv or the board's room.
import { WORK_SKETCH_KEY, type Kv } from "@mini/sdk";
import type { CanvasRoom } from "./collab";
import { isBox, type Doc, type DocOp, type Shape, type ShapeId } from "./model";

export const SKETCH_REVIEWS_KEY = "mini.canvas.sketchreviews.v1";
export const SKETCH_REVIEWS_LIMITS = { entries: 40, board: 200, title: 120 } as const;

/** One sketch sent for review: the board's key (App.tsx `boardKey`), the frame's id, the key it went with, when, and its name. */
export interface SketchReview { board: string; frame: string; sketchKey: string; at: number; title?: string }

/** A frame's id as the board keeps it ("f:1", "ab12:7"); the other per-frame records on this device read it the same way. */
export const FRAME_ID = /^[a-z0-9]{1,16}:\d{1,9}$/;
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
  if (typeof frame !== "string" || !FRAME_ID.test(frame) || typeof sketchKey !== "string" || !WORK_SKETCH_KEY.test(sketchKey)) return null;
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

/**
 * The key of the review `frame` on `board` was sent to: `onBoard`, the key the frame carries on the board (`frameReviewKey`), when it
 * has one, else the key this device last sent it with, read from this device's kv; null when neither or unreadable.
 */
export async function sketchReviewIn(kv: Pick<Kv, "get"> | undefined, board: string | null, frame: string, onBoard: string | null = null): Promise<string | null> {
  if (onBoard && WORK_SKETCH_KEY.test(onBoard)) return onBoard;
  if (!kv || !board) return null;
  try { return sketchReviewFor(readSketchReviews(await kv.get(SKETCH_REVIEWS_KEY)), board, frame); } catch { return null; }
}

/** Keep on this device that `r.frame` went for review with `r.sketchKey`. Quiet when it cannot be kept. */
export async function keepSketchReviewIn(kv: Pick<Kv, "get" | "set"> | undefined, r: SketchReview): Promise<void> {
  if (!kv) return;
  try { await kv.set(SKETCH_REVIEWS_KEY, storedSketchReviews(keepSketchReview(readSketchReviews(await kv.get(SKETCH_REVIEWS_KEY)), r))); } catch { return; /* the next send for review keeps it */ }
  for (const fn of [...kept]) fn();
}

// ------------------------------------------------------------------ the review on the board

/** The sketch's key a frame carries on the board (`review: { sketch }`), read strictly: only a frame's, exactly `{ sketch }`. Else null. */
export function frameReviewKey(s: Shape | undefined): string | null {
  if (!isBox(s) || s.kind !== "frame") return null;
  const r = rec((s as { review?: unknown }).review);
  if (!r || Object.keys(r).length !== 1 || typeof r.sketch !== "string" || !WORK_SKETCH_KEY.test(r.sketch)) return null;
  return r.sketch;
}

/** A frame's review as this device knows it: the sketch's key, and the name it was offered under when this device sent that key. */
export interface ReviewHere { key: string; title?: string }

/**
 * The frame's review: the board's key when the frame carries one (with this device's name for it only when this device sent that
 * very key), else this device's record. Null when neither names a review.
 */
export function reviewHere(mine: SketchReview | null | undefined, onBoard: string | null | undefined): ReviewHere | null {
  const board = onBoard && WORK_SKETCH_KEY.test(onBoard) ? onBoard : null;
  const r = board ? (mine?.sketchKey === board ? mine : null) : mine;
  const key = board ?? mine?.sketchKey;
  if (!key) return null;
  return { key, ...(r?.title ? { title: r.title } : {}) };
}

/**
 * Put the sketch's key on `frame` in the board's `room`, over the frame as stored and merged with whatever else changed there (not a
 * step of Undo, as the made mark and the talk's key are written): only on a live board this person can write to, and only on a frame.
 * `replace` (a fresh send for review) puts it over any key the frame carries, so the newest review follows; without it (opening the
 * review again) only a frame that carries none takes it. True when the frame carries this key now.
 */
export async function markReviewInRoom(
  room: Pick<CanvasRoom, "get" | "batch" | "status" | "readOnly"> | null | undefined, frame: string, key: string, o: { replace?: boolean } = {},
): Promise<boolean> {
  if (!room || !WORK_SKETCH_KEY.test(key)) return false;
  const seen = room.get(frame);
  if (room.status !== "live" || room.readOnly || !seen || seen.pending || !isBox(seen.value) || seen.value.kind !== "frame") return false;
  if (frameReviewKey(seen.value) === key) return true;
  if ("review" in seen.value && !o.replace) return false;
  try {
    await room.batch([{ op: "set", id: frame, value: { ...seen.value, review: { sketch: key } } as Shape, base: seen.value }]);
  } catch {
    return false;
  }
  return true;
}

/** The op that puts the sketch's key on `frame` in `doc`, by the same rule as `markReviewInRoom`, or none. */
export function reviewOps(doc: Doc, frame: ShapeId, key: string, o: { replace?: boolean } = {}): DocOp[] {
  const s = doc.get(frame);
  if (!WORK_SKETCH_KEY.test(key) || !isBox(s) || s.kind !== "frame" || frameReviewKey(s) === key || ("review" in s && !o.replace)) return [];
  return [{ op: "update", id: frame, patch: { review: { sketch: key } } as Partial<Shape> }];
}
