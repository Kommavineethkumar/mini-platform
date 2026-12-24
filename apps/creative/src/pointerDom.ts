// Everyone's pointers (Labs): reading the board's DOM. Which card, lane or board is under a spot, and where a pointer's
// or a point's target is drawn on this screen now (or on which edge it waits when its lane is out of sight).
import { awayOf, BOARD_TARGET, cardTarget, edgeOf, laneTarget, placeOf, pointIn, type Away, type Box, type Where } from "./pointers";

/** The place under a point on the board, as a target and its box. */
export function placeAt(board: HTMLElement, el: Element | null): { target: string; box: Element } {
  const card = el?.closest<HTMLElement>("[data-card]");
  if (card && board.contains(card) && card.dataset.card) return { target: cardTarget(card.dataset.card), box: card };
  const lane = el?.closest<HTMLElement>("[data-lane]");
  if (lane && board.contains(lane) && lane.dataset.lane) return { target: laneTarget(lane.dataset.lane), box: lane };
  return { target: BOARD_TARGET, box: board };
}

export const boxOf = (el: Element): Box => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; };
export const shown = (el: Element | null): el is HTMLElement => !!el && !(el as HTMLElement).closest("[hidden]") && el.getBoundingClientRect().width > 0;

/** Where a target is drawn now inside the layer, or on which edge of a one-lane board it waits. */
export function resolve(board: HTMLElement, layer: Box, w: Where, laneOf?: (card: string) => string | undefined): { x: number; y: number; edge: "start" | "end" | null } | null {
  const place = placeOf(w.target);
  if (!place) return null;
  const find = (sel: string) => board.querySelector<HTMLElement>(sel);
  let box: HTMLElement | null = null;
  let lane: string | undefined;
  if (place.kind === "card") {
    box = find(`[data-card="${CSS.escape(place.id)}"]`);
    lane = (box?.closest<HTMLElement>("[data-lane]")?.dataset.lane) ?? laneOf?.(place.id);
  } else if (place.kind === "lane") {
    lane = place.id;
    box = find(`[data-lane="${CSS.escape(place.id)}"]`);
  } else box = board;
  if (shown(box)) {
    const p = pointIn(boxOf(box), w);
    return { x: p.x - layer.left, y: p.y - layer.top, edge: null };
  }
  // Out of sight: on a board that shows one lane, wait at the edge on the side that lane is.
  if (!lane) return null;
  const lanes = [...board.querySelectorAll<HTMLElement>("[data-lane]")];
  const here = lanes.find((l) => !l.hidden)?.dataset.lane;
  const side = here ? edgeOf(lanes.map((l) => l.dataset.lane ?? ""), here, lane) : null;
  if (!side) return null;
  const rtl = getComputedStyle(board).direction === "rtl";
  const left = (side === "start") !== rtl;
  return { x: left ? 0 : layer.width, y: Math.min(layer.height - 24, Math.max(8, layer.height * w.y)), edge: side };
}


/** Where a point is drawn on this screen: the spot, the card's frame when the card is in sight, and which way it is
 *  when it is not (scrolled out of its lane's list, or in a lane this screen does not show). */
export interface PointPlace { x: number; y: number; frame: Box | null; away: Away | null; lane: string | null; card: HTMLElement | null }

export function placePoint(board: HTMLElement, layer: Box, w: Where, laneOf?: (card: string) => string | undefined): PointPlace | null {
  const at = resolve(board, layer, w, laneOf);
  const place = placeOf(w.target);
  if (!at || !place) return null;
  const card = place.kind === "card" ? board.querySelector<HTMLElement>(`[data-card="${CSS.escape(place.id)}"]`) : null;
  const lane = card?.closest<HTMLElement>("[data-lane]")?.dataset.lane
    ?? (place.kind === "card" ? laneOf?.(place.id) : place.kind === "lane" ? place.id : undefined) ?? null;
  if (at.edge) return { x: at.x, y: at.y, frame: null, away: at.edge, lane, card };
  // What of the board shows: the card's own scrolling list, the board, and the window.
  const list = card?.parentElement?.closest<HTMLElement>("ul, [data-lane]");
  const clip = list ? list.getBoundingClientRect() : null;
  const view = typeof window === "undefined" ? Number.POSITIVE_INFINITY : window.innerHeight;
  const top = Math.max(clip?.top ?? layer.top, layer.top, 0) - layer.top;
  const bottom = Math.min(clip?.bottom ?? layer.top + layer.height, layer.top + layer.height, view) - layer.top;
  const away = awayOf(at.y, top, bottom, null);
  if (away) return { x: at.x, y: away === "above" ? top : bottom, frame: null, away, lane, card };
  const frame = card && shown(card) ? (() => { const b = boxOf(card); return { left: b.left - layer.left, top: b.top - layer.top, width: b.width, height: b.height }; })() : null;
  return { x: at.x, y: at.y, frame, away: null, lane, card };
}
