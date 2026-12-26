// A card whose task is done on the Board (cardTasks.ts) while the card still stands in "To build" or "Building": one quiet line
// over the lanes says how many there are and offers to move them to Done, as one step with one Undo (Session.tsx). Nothing moves
// by itself, and nothing goes back to the Board. Only a kind of session with a lane for what is finished has the line.
import type { Standing } from "./cardTasks";
import { type Board, type CardView, type Kind, type Lane } from "./model";
import { cardsText } from "./picked";

const FINISHED: Partial<Record<Kind, string>> = { build: "done" };

export interface DoneOnBoard { lane: Lane; cards: CardView[] }
/** The cards to offer, in the board's order, and the lane they would go to; null when there are none. `shown`: where each card's task stands. */
export function doneOnBoard(board: Board, kind: Kind, shown: ReadonlyMap<string, { standing: Standing }>): DoneOnBoard | null {
  const lane = board.lanes.find((l) => l.lane.id === FINISHED[kind])?.lane;
  if (!lane || shown.size === 0) return null;
  const done = (id: string) => { const s = shown.get(id)?.standing; return s?.is === "known" && s.state.done; };
  const cards = board.lanes.flatMap((l) => (l.lane.id === lane.id ? [] : l.cards.filter((c) => done(c.id))));
  return cards.length > 0 ? { lane, cards } : null;
}

export const doneOnBoardText = (n: number): string => `${cardsText(n)} ${n === 1 ? "is" : "are"} done on the Board`;
export const moveDoneLabel = ({ lane, cards }: DoneOnBoard): string => `Move ${cards.length === 1 ? "it" : "them"} to ${lane.title}`;
