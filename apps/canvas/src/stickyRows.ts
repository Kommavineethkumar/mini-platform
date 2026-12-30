// Sticky notes put into a frame from somewhere else (a Builder app, boardInStep.ts; a Creative session, sessionInStep.ts; a note,
// copyBoard.ts) stand in rows, one column or two, as a "Put on a board" lays them out. Pure.
import { between } from "./fractional";
import { quoteStickyHeight } from "./seams";
import { TEXT_SIZE } from "./textLayout";

/** Sticky width, its least height, the gaps: the same as handoff.ts `arrivalOps`. */
export const NOTE_W = 200;
export const NOTE_MIN = 120;
export const GAP = 24;
export const FRAME_GAP = 40;

/** Lays `items` out in rows of `cols` from `y`, after the child at `lastPos`; returns the bottom of the last row, its gap included. `size`: how wide each is, and how tall at least. */
export function layStickies(items: readonly string[], cols: number, y: number, lastPos: string | null, put: (pos: string, x: number, y: number, h: number, text: string) => void, size = { w: NOTE_W, h: NOTE_MIN }): number {
  let pos = lastPos, ry = y;
  for (let r = 0; r * cols < items.length; r++) {
    const row = items.slice(r * cols, r * cols + cols);
    const hs = row.map((t) => quoteStickyHeight(t, size.w, size.h, TEXT_SIZE));
    row.forEach((t, c) => { pos = between(pos, null); put(pos, GAP + c * (size.w + GAP), ry, hs[c] ?? size.h, t); });
    ry += Math.max(...hs) + GAP;
  }
  return ry;
}
