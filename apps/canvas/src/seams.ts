// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"): tell the shell when a paste or drop lands
// in the Canvas (the board's chat, a comment, a shape's words being edited), by kind only, never the words. The board
// itself takes no paste or drop yet, so only what lands in a field is reported. The shell records it as a seam only when
// another Mini pane copied it or dragged it; a paste from another program is not one.
import { mini, type SeamPlace, type SeamUi } from "@mini/sdk";
import type { ShapeId } from "./model";

export function watchSeams(seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  return seam?.watch?.() ?? (() => {});
}

// ---------------------------------------------------------------- where a copy comes from (round sixteen)
// A copy or drag from the Canvas (the words of a shape being edited, or with the board in focus) names the shape it came
// from and, on a copy board, the board: view params the Canvas takes (`{ board }`, duplicate.ts) and `shape`, the shape's id
// written with a dot for its colon (`abc:12` is `abc.12`), since a seam's place is tokens of letters, digits, `_`, `-` and
// `.` only (`parseSeamPlace`). Nothing about what the shape says. The shell hands it back to this pane alone, on the person's
// press of "Go to where it came from"; the Canvas then selects that shape and brings it into view. It never switches boards
// and never edits one: a place from another board, or a shape deleted since, is only said.

const SHAPE_ID = /^([a-z0-9]{1,16}):(\d{1,9})$/;
const SHAPE_TOKEN = /^([a-z0-9]{1,16})\.(\d{1,9})$/;

/** A shape id as a place token (`abc:12` → `abc.12`), or null for anything that is not a shape id. */
export function shapeToken(id: unknown): string | null {
  const m = typeof id === "string" ? SHAPE_ID.exec(id) : null;
  return m ? `${m[1]}.${m[2]}` : null;
}

/** The shape id a place token stands for (`abc.12` → `abc:12`), or null. */
export function shapeOfToken(token: unknown): ShapeId | null {
  const m = typeof token === "string" ? SHAPE_TOKEN.exec(token) : null;
  return m ? (`${m[1]}:${m[2]}` as ShapeId) : null;
}

/** Where a copy or drag on the Canvas starts: the copy board open here (null for the shared one) and the shape, if any. */
export interface CanvasSpot { board: string | null; shape: ShapeId | null }

/** The place for `at`: `{ shape, board? }`, ids only; null without a shape (the pane itself is all there is to go back to). */
export function canvasPlace(at: CanvasSpot | null | undefined): SeamPlace | null {
  const token = at ? shapeToken(at.shape) : null;
  if (!at || !token) return null;
  return at.board ? { board: at.board, shape: token } : { shape: token };
}

/** Say where a copy or drag from the Canvas comes from (`mini.seam.place`). Returns a function that stops it. */
export function placeSeams(where: () => CanvasSpot | null, seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  return seam?.place?.(() => canvasPlace(where())) ?? (() => {});
}

/**
 * View params handed back by "Go to where it came from", read against the board open here (`board`, null for the shared
 * one): the shape to go to, `"elsewhere"` for a place on another board, or null when these params carry no shape (a plain
 * `{ board }`, `{ chat }` or anything else is left to the Canvas as before).
 */
export function seamShape(params: unknown, board: string | null): ShapeId | "elsewhere" | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const p = params as { shape?: unknown; board?: unknown };
  const shape = shapeOfToken(p.shape);
  if (!shape) return null;
  return (typeof p.board === "string" ? p.board : null) === board ? shape : "elsewhere";
}
