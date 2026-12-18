// Arrive where you were sent (Trail, Labs; docs/design/trail.md): what Trail puts on the board (Put on a board from Creative or
// Builder, Builder's Update, the session's new cards brought in) arrives with the kit's moment (ui/kit/src/trailArrive.tsx). The
// shapes already settle in on the board (useDrawLoop `arrive`); around them, a ring in the sender's tint lands, holds and
// breathes out, and "From Builder · Tally" says where they came from, once per arrival. The board is painted, so the ring
// is placed where the shapes are drawn and follows the view as it eases to them, a pan or a zoom.
//
// Leave as one motion (docs/design/trail.md): the other way. Make an app from this, Start a session about this, Talk it over,
// a way back and a Trail chip's Open give the kit's send-off (ui/kit/src/trailLeave.ts) as they go: a selection sent is ringed
// where it is drawn, a way back on the control pressed. A way back carries `from` (the board's name, as Canvas's title shows it),
// and a way back that opens this board with one plays the arrival around what it opens: "From Builder · Tally".
import { readTrailFrom, type TrailApp, type TrailArrival, type TrailArriveRect } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { linkOfParams } from "./links";
import type { Rect } from "./model";
import { boardsHere, COPY_NAME } from "./sessionBoards";

/** What arrived on the board: the moment's words, the top-level shapes it put down or brought back, and whether to say it aloud. */
export interface BoardArrived { arrival: TrailArrival; ids: readonly string[]; announce?: true }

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

/** The board's name as Canvas's title shows it, for the `from` of a way back: a copy's name, or the shared board's. */
export function boardPlace(scope: Pick<CollabScope, "key" | "workspaceId" | "label"> | null | undefined, copy: string | null | undefined): string {
  return copy ? COPY_NAME : scope ? boardsHere(scope).name : "";
}

let backs = 0;
/**
 * A way back that opened this board (`{ go, board? }`) and says where it came from (`from`, read strictly): the arrival around
 * the shapes it opens, said aloud (no notice says it here). Null with the lab off, for a link with no `from` (an older app's way
 * back, a copied link), or for one that is not a link to this Canvas.
 */
export function backArrived(params: unknown, on: boolean): BoardArrived | null {
  if (!on) return null;
  const link = linkOfParams(params);
  const from = link ? readTrailFrom(params, "canvas") : null;
  return link && from ? { arrival: { key: `back:${++backs}`, from: from.app, place: from.place }, ids: [...link.ids], announce: true } : null;
}
