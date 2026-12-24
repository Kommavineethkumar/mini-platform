// Several cards chosen at once: Shift, Ctrl or Command and a click, or X on a card, pick cards; the bar under the board
// (PickedBar.tsx) then moves, labels, copies or deletes them in one step, with one Undo. Only on this person's screen.
import type { CardView, LaneView } from "./model";

/** The cards picked, and the one a Shift click counts from. */
export interface Picks { ids: ReadonlySet<string>; from: string | null }
export const NO_PICKS: Picks = { ids: new Set(), from: null };

/** A card pressed on: picked, or let go when it was. */
export function togglePick(p: Picks, id: string): Picks {
  const ids = new Set(p.ids);
  if (!ids.delete(id)) ids.add(id);
  return ids.size === 0 ? NO_PICKS : { ids, from: id };
}

/** Shift on a card: it and every card between it and the last one pressed, when both are in one lane; else that card too. */
export function pickRange(p: Picks, id: string, lanes: readonly LaneView[]): Picks {
  const lane = lanes.find((l) => l.cards.some((c) => c.id === id))?.cards.map((c) => c.id) ?? [];
  const a = p.from === null ? -1 : lane.indexOf(p.from), b = lane.indexOf(id);
  if (a < 0 || b < 0) return { ids: new Set([...p.ids, id]), from: id };
  return { ids: new Set([...p.ids, ...lane.slice(Math.min(a, b), Math.max(a, b) + 1)]), from: p.from };
}

/** Every card of this one's lane, as it is shown, beside what was picked in other lanes. */
export function pickLane(p: Picks, id: string, lanes: readonly LaneView[]): Picks {
  const lane = lanes.find((l) => l.cards.some((c) => c.id === id));
  return lane ? { ids: new Set([...p.ids, ...lane.cards.map((c) => c.id)]), from: id } : p;
}

/** The picked cards that are on the board as it is shown, in its order: one that was deleted, or that a search hides, is left alone. */
export function pickedCards(p: Picks, lanes: readonly LaneView[]): CardView[] {
  return p.ids.size === 0 ? [] : lanes.flatMap((l) => l.cards.filter((c) => p.ids.has(c.id)));
}

/** The words of several cards, one line each, as a list that a note, a message or a lane's add field takes. */
export const pickedText = (cards: readonly CardView[]): string => cards.map((c) => `- ${c.card.text.replace(/\s+/g, " ").trim()}`).join("\n");

/** "1 card", "3 cards". */
export const cardsText = (n: number): string => (n === 1 ? "1 card" : `${n} cards`);
export const pickedSaid = (n: number): string => `${cardsText(n)} selected`;
/** Undo of a step on several cards, when someone has changed some of them, or deleted them, since. */
export const pickedStay = (n: number): string => (n === 1 ? "1 card was changed since, so it stays as it is." : `${n} cards were changed since, so they stay as they are.`);
