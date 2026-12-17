// Everyone sees the made mark (Trail, Labs: Canvas `labsTrail`; docs/design/trail.md "The sketch knows its app"). When Canvas keeps
// a frame as the sketch a Builder app was made from (sketchMade.ts), it also writes that fact on the frame itself, in the board:
// `madeIn: { app: "builder", name, at }` (model.ts `validMadeIn`). The board syncs it, so every person on the board sees "Made in
// Builder · <app>" under the frame, not only the device Builder told. Only the app's own name and when: never the project id (that
// stays in this device's Trail book, which is what makes the mark a button here), never who drew the frame or made the app.
//
// - Written as one update op on the frame: on the board open here through its edits (one step of Undo, as Keeping the board in
//   step writes), or, when that board is not open here, once through its room opened with presence off (`markMadeOnce`).
// - A copy of the frame (Duplicate, Pour, bringing shapes back from history, a copy of the whole board) does not carry it
//   (`withoutMadeIn`): the copy is not what the app was made from.
// - Deleting the frame takes the mark with it; taking the field off takes the mark away.
//
// Pure, but for `markMadeOnce`.
import type { MiniCollab } from "@mini/sdk";
import { readRoomOnce } from "./boardRead";
import { CANVAS_ROOM, type CanvasRoom, type Coords } from "./collab";
import { isBox, MADE_IN_NAME_MAX, validMadeIn, validShape, type Doc, type DocOp, type MadeIn, type Shape, type ShapeId } from "./model";

// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();

/** The app's name as a frame's mark keeps it: one line, at most 120 characters (cut with "…"); empty when there are no words. */
export function madeInName(name: unknown): string {
  const s = typeof name === "string" ? line(name) : "";
  return s.length > MADE_IN_NAME_MAX ? `${s.slice(0, MADE_IN_NAME_MAX - 1).trimEnd()}…` : s;
}

/** The made mark a shape carries: only a frame's, and only a well-formed one. */
export function madeInOf(s: Shape | undefined): MadeIn | undefined {
  return isBox(s) && s.kind === "frame" && validMadeIn(s.madeIn) ? s.madeIn : undefined;
}

/** What marks `frame` as made into the Builder app called `name`: one update op, or none when it already says so (or cannot). */
export function madeInOps(doc: Doc, frame: ShapeId, name: string, now: number): DocOp[] {
  const s = doc.get(frame), words = madeInName(name);
  if (!isBox(s) || s.kind !== "frame" || !words) return [];
  if (madeInOf(s)?.name === words) return [];
  const madeIn: MadeIn = { app: "builder", name: words, at: Math.max(0, Math.round(now)) };
  return [{ op: "update", id: frame, patch: { madeIn } }];
}

/** A shape as a copy of it is made: without the made mark, which belongs to the frame the app was made from. */
export function withoutMadeIn<S extends Shape>(s: S): S {
  if (!("madeIn" in s)) return s;
  const { madeIn: _, ...rest } = s as S & { madeIn?: unknown };
  return rest as S;
}

/**
 * Mark `frame` straight in `room`, over the frame as stored, merged with whatever else changed there (not a step of Undo): only on
 * a live board this person can write to. True when the frame says so now.
 */
export async function markInRoom(room: Pick<CanvasRoom, "get" | "batch" | "status" | "readOnly">, frame: ShapeId, name: string, now: number): Promise<boolean> {
  const seen = room.get(frame);
  if (room.status !== "live" || room.readOnly || !seen || seen.pending) return false;
  const op = madeInOps(new Map([[frame, seen.value]]), frame, name, now)[0];
  if (!op) return madeInOf(seen.value)?.name === madeInName(name);
  if (op.op !== "update") return false;
  await room.batch([{ op: "set", id: frame, value: { ...seen.value, ...op.patch } as Shape, base: seen.value }]);
  return true;
}

/**
 * Mark `frame` on the shared board of `scope` when that board is not open here: open its room just for this with presence off (so
 * nobody is shown on the board), write the one field (`markInRoom`) and close it.
 */
export async function markMadeOnce(collab: MiniCollab, scope: string, frame: ShapeId, name: string, now: number): Promise<boolean> {
  const out = await readRoomOnce<Shape, Coords, boolean>(collab, CANVAS_ROOM, validShape, scope, (room) => markInRoom(room, frame, name, now)).catch(() => null);
  return out === true;
}
