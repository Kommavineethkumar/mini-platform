// Every step has its moment (Trail, Labs: Canvas `labsTrail`; docs/design/trail.md "The story so far"). "How it got here" under a
// made frame told of the review, the app and the talk, but not of the moment the sketch left the board for Builder: nothing kept it,
// and a frame keeps no time of its own (a shape has no created or changed time), so "Drawn on Launch board" could only be a guess.
// What Canvas does know is its own act: "Make an app from this" sent this frame to Builder, and the send went. So, on this device,
// it keeps when.
//
// - Kept per device in `mini.canvas.sketchsent.v1`: `{ v: 1, frames: [{ board, frame, at }] }`, `at` the times this device sent that
//   frame on that board to Builder as a sketch (oldest first, the newest 3), the newest 40 frames, one entry per board and frame.
//   Times and the ids Canvas already files the frame by (the board's key, the frame's id, as the review record keeps them): no
//   words, no app, no person.
// - Written only when the send went (`sendTo` said ok) and only for one frame drawn as a screen (the selection Make an app from this
//   sends as a sketch, with the lab on): the same frame a made mark can later name.
// - Read strictly: another version, an unknown key, or a board, frame or time off the rules drops the entry; an entry with no time
//   left is none. Nothing kept (an older device, the lab off) is today's story: no step.
// - Which send is the app's: a frame can go to Builder more than once, and the made mark names the newest app made from it. The
//   story shows the latest send at or before the mark's own time (`sentBefore`); with no time on the mark, the latest send; when
//   every kept send came after the app was made (sent again since), none, since a later send is not how this app got here.
//
// Pure, but for `readSketchSentIn` and `keepSketchSentIn`, which are handed this device's kv.
import type { Kv } from "@mini/sdk";
import { FRAME_ID } from "./sketchReview";

export const SKETCH_SENT_KEY = "mini.canvas.sketchsent.v1";
export const SKETCH_SENT_LIMITS = { entries: 40, times: 3, board: 200 } as const;

/** One frame sent to Builder as a sketch from this device: the board's key (App.tsx `boardKey`), the frame's id, and when (oldest first). */
export interface SketchSent { board: string; frame: string; at: number[] }

const KEYS = ["board", "frame", "at"];
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const time = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);

/** One entry, read strictly: exactly its own keys, each within the rules, at least one time. */
function readSent(v: unknown): SketchSent | null {
  const o = rec(v);
  if (!o || Object.keys(o).length !== KEYS.length || !KEYS.every((k) => k in o)) return null;
  const { board, frame, at } = o;
  if (typeof board !== "string" || !board || board.length > SKETCH_SENT_LIMITS.board || typeof frame !== "string" || !FRAME_ID.test(frame)) return null;
  if (!Array.isArray(at) || !at.length || at.length > SKETCH_SENT_LIMITS.times * 4) return null;
  const times: number[] = [];
  for (const t of at) { const n = time(t); if (n === null) return null; times.push(n); }
  times.sort((a, b) => a - b);
  return { board, frame, at: times.slice(-SKETCH_SENT_LIMITS.times) };
}

/** The record as stored: well-formed entries only, one per board and frame (the last kept), the newest last. */
export function readSketchSent(stored: unknown): SketchSent[] {
  const o = rec(stored);
  if (o?.v !== 1 || !Array.isArray(o.frames)) return [];
  const by = new Map<string, SketchSent>();
  for (const raw of o.frames.slice(-SKETCH_SENT_LIMITS.entries * 2)) {
    const r = readSent(raw);
    if (!r) continue;
    const k = `${r.board}\u0000${r.frame}`;
    by.delete(k);
    by.set(k, r);
  }
  return [...by.values()].slice(-SKETCH_SENT_LIMITS.entries);
}

/** The record with one more send of `frame` on `board` `at`: that frame becomes the newest, keeping its newest 3 times. A bad one is not kept. */
export function keepSketchSent(list: readonly SketchSent[], board: string, frame: string, at: number): SketchSent[] {
  const was = list.find((e) => e.board === board && e.frame === frame);
  const read = readSent({ board, frame, at: [...(was?.at ?? []), at] });
  if (!read) return [...list];
  return [...list.filter((e) => e.board !== board || e.frame !== frame), read].slice(-SKETCH_SENT_LIMITS.entries);
}

export const storedSketchSent = (list: readonly SketchSent[]) => ({ v: 1 as const, frames: [...list] });

/** The entry for `frame` on `board`, or null: this device never sent it to Builder as a sketch. */
export function sketchSentEntry(list: readonly SketchSent[], board: string | null | undefined, frame: string | null | undefined): SketchSent | null {
  if (!board || !frame) return null;
  return list.find((e) => e.board === board && e.frame === frame) ?? null;
}

/**
 * The send that led to the app the frame's mark names, as best this device can tell: the latest kept send at or before the mark's
 * time `madeAt`; the latest, when the mark has no time; undefined with none kept, or when every kept send came after the app was made.
 */
export function sentBefore(e: SketchSent | null | undefined, madeAt?: number): number | undefined {
  if (!e?.at.length) return undefined;
  const made = time(madeAt);
  const before = made === null ? e.at : e.at.filter((t) => t <= made);
  return before.at(-1);
}

const kept = new Set<() => void>();
/** Called whenever a send is kept on this device, so a made frame's story can date it. */
export function onSketchSentKept(fn: () => void): () => void {
  kept.add(fn);
  return () => { kept.delete(fn); };
}

/** Every frame this device sent to Builder as a sketch; none when there is no kv or it cannot be read. */
export async function readSketchSentIn(kv: Pick<Kv, "get"> | undefined): Promise<SketchSent[]> {
  if (!kv) return [];
  try { return readSketchSent(await kv.get(SKETCH_SENT_KEY)); } catch { return []; }
}

/** Keep on this device that `frame` on `board` went to Builder as a sketch `at`. Quiet when it cannot be kept. */
export async function keepSketchSentIn(kv: Pick<Kv, "get" | "set"> | undefined, s: { board: string; frame: string; at: number }): Promise<void> {
  if (!kv) return;
  try { await kv.set(SKETCH_SENT_KEY, storedSketchSent(keepSketchSent(readSketchSent(await kv.get(SKETCH_SENT_KEY)), s.board, s.frame, s.at))); } catch { return; }
  for (const fn of [...kept]) fn();
}
