// Arrive where you were sent (Trail, Labs; docs/design/trail.md): what Trail puts on the board (Put on a board from Creative or
// Builder, Builder's Update, the session's new cards brought in) arrives with the kit's moment (ui/kit/src/trailArrive.tsx). The
// shapes already settle in on the board (useDrawLoop `arrive`); around them, a ring in the sender's tint lands, holds and
// breathes out, and "From Builder · Tally" says where they came from, once per arrival. The board is painted, so the ring
// is placed where the shapes are drawn and follows the view as it eases to them, a pan or a zoom.
import type { TrailApp, TrailArrival, TrailArriveRect } from "@mini/kit";
import type { Rect } from "./model";

/** What arrived on the board: the moment's words, and the top-level shapes it put down or brought back. */
export interface BoardArrived { arrival: TrailArrival; ids: readonly string[] }

/** The arrival for these shapes, or null when nothing was put down. `key` is one per arrival (a hand-off's id, one per update). */
export function boardArrived(key: string, from: TrailApp, place: string, ids: readonly string[]): BoardArrived | null {
  return ids.length ? { arrival: { key: `board:${key}`, from, place }, ids: [...ids] } : null;
}

/**
 * Where the shapes are drawn now, in the window's pixels: the box around all of them that the board still holds, through the
 * view as it is painted (`v`), from the stage's place in the window. Null when none is on the board.
 */
export function arrivedOnScreen(ids: readonly string[], bounds: (id: string) => Rect | undefined, v: { x: number; y: number; zoom: number }, stage: { left: number; top: number } | null): TrailArriveRect | null {
  if (!stage || !(v.zoom > 0)) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const id of ids) {
    const b = bounds(id);
    if (!b) continue;
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
  }
  if (!(x1 >= x0 && y1 >= y0)) return null;
  return { x: stage.left + (x0 - v.x) * v.zoom, y: stage.top + (y0 - v.y) * v.zoom, w: (x1 - x0) * v.zoom, h: (y1 - y0) * v.zoom };
}
