// The same idea written twice. In a session with many cards nobody reads them all before adding one, so "Hack week" is
// written again, its votes split over two cards, and somebody tidies it up later. The card always goes on the board, as it
// did: nothing is asked and nobody is stopped. The notice under it only says that one like it is there, with a way to see
// it and to take the new one back.
import { oneLine, type Board } from "./model";

/** What two cards share when they say the same: their words, whatever the capitals, the spaces and the mark at the end. */
export const ideaKey = (text: string): string =>
  text.normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ").replace(/[\s.!?…]+$/u, "").trim();

/**
 * The card that says the same as `text`, looked for in `lane` first. In a brainstorm an idea may have moved on to the
 * shortlist, so every lane counts; in the other kinds the same words in another lane say something else (an agenda point
 * and its note).
 */
export function sameIdea(board: Pick<Board, "lanes">, text: string, lane: string, anyLane: boolean): { id: string; lane: string } | null {
  const key = ideaKey(text);
  if (key.length < 2) return null;
  const here = board.lanes.filter((l) => l.lane.id === lane), others = anyLane ? board.lanes.filter((l) => l.lane.id !== lane) : [];
  for (const l of [...here, ...others]) for (const c of l.cards) if (ideaKey(c.card.text) === key) return { id: c.id, lane: l.lane.title };
  return null;
}

export const SHOW_SAME = "Show the card that says the same";
export const sameIdeaText = (text: string, lane: string): string => `“${oneLine(text, 40)}” is already in ${lane}`;
