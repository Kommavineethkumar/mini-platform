// The order people give a lane's cards by hand: dragging a card within its lane, or Alt+Up and Alt+Down on it.
//
// Cards go by when they were written. A card that was moved by hand has a place of its own on that same line of time,
// between the two cards it was put between, so a card written later still goes to the foot of the lane. Places are kept
// in the room's arrangement, one key for each moved card, and not on the card: a copy of Creative that does not know
// them reads every card as before and shows the lanes in the order they were written.
import type { Board, CardView, LaneView } from "./model";

const PREFIX = "place:";
export const placeKey = (card: string): string => PREFIX + card;
/** Cards moved by hand, with their places. */
export type Places = ReadonlyMap<string, number>;
export const NO_PLACES: Places = new Map();

/** The places in a room's arrangement, read strictly; `was` itself while nothing about them changed. */
export function placesOf(arrangement: Readonly<Record<string, unknown>> | undefined, was: Places = NO_PLACES): Places {
  const out = new Map<string, number>();
  for (const [key, v] of Object.entries(arrangement ?? {})) {
    if (key.startsWith(PREFIX) && typeof v === "number" && Number.isFinite(v)) out.set(key.slice(PREFIX.length), v);
  }
  return out.size === was.size && [...out].every(([id, v]) => was.get(id) === v) ? was : out;
}

/** Where a card stands on the line its lane goes by. */
export const placeIn = (c: Pick<CardView, "card" | "place">): number => c.place ?? c.card.at;
/** The order of a lane: by place, then by id, so every screen agrees. */
export const byPlace = (a: CardView, b: CardView): number => placeIn(a) - placeIn(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The board with the cards people moved by hand in their places. `byVotes`: votes first, as the board was read. */
export function arranged(board: Board, places: Places, byVotes = false): Board {
  if (places.size === 0) return board;
  const lanes = board.lanes.map((l): LaneView => {
    if (!l.cards.some((c) => places.has(c.id))) return l;
    const cards = l.cards.map((c) => { const place = places.get(c.id); return place === undefined ? c : { ...c, place }; });
    return { lane: l.lane, cards: cards.sort((a, b) => (byVotes ? b.votes - a.votes : 0) || byPlace(a, b)) };
  });
  return { ...board, lanes };
}

/** How far apart cards are put when a lane has to be laid out afresh, or a card goes before the first or after the last. */
export const PLACE_STEP = 1000;

/**
 * The places that put `cards`, in this order, at `index` among `others` (the lane's cards in order, without them): new ones
 * between its neighbours, or, where no number is left between them, new ones for the whole lane, none later than its last card.
 */
export function placesAt(others: readonly CardView[], cards: readonly string[], index: number): Record<string, number> {
  const before = others[index - 1], after = others[index], n = cards.length;
  if (n === 0 || (!before && !after)) return {};
  const put = (at: (i: number) => number) => Object.fromEntries(cards.map((id, i) => [id, at(i)]));
  if (!before && after) return put((i) => placeIn(after) - (n - i) * PLACE_STEP);
  if (before && !after) return put((i) => placeIn(before) + 1 + i);
  const a = placeIn(before as CardView), b = placeIn(after as CardView), at = cards.map((_, i) => a + ((b - a) * (i + 1)) / (n + 1));
  if ([a, ...at, b].every((v, i, all) => i === 0 || v > (all[i - 1] as number))) return put((i) => at[i] as number);
  const ids = [...others.slice(0, index).map((c) => c.id), ...cards, ...others.slice(index).map((c) => c.id)];
  const last = placeIn(others[others.length - 1] as CardView);
  return Object.fromEntries(ids.map((id, i) => [id, last - (ids.length - 1 - i) * PLACE_STEP]));
}
/** The same for one card. */
export const placeAt = (others: readonly CardView[], card: string, index: number): Record<string, number> => placesAt(others, [card], index);

/** Which gap of a lane's list the pointer is over: how many of the cards drawn there have their middle above it. */
export function gapAt(list: Element, y: number): number {
  let n = 0;
  for (const el of list.children) {
    if (!el.classList.contains("card")) continue;
    const r = el.getBoundingClientRect();
    if (r.top + r.height / 2 < y) n++;
  }
  return n;
}
