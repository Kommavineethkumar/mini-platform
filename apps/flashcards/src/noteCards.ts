// Cards from a note, as "Make flashcards from a note" in Recipes reads them (`flashcards.cards.read.v1`). The marks a note puts in
// front of a line go, and then it is a pasted list like any other (paste.ts). Pure.
import { NAME_MAX, type Pair, tidyName } from "./decks";
import { parseList } from "./paste";

/** Lines that are the note's own furniture: a heading, a rule, a fence. */
const FURNITURE = /^\s*(?:#{1,6}\s.*|(?:[-*_]\s*){3,}|(?:```|~~~).*)$/;
const LEAD = /^\s*(?:>\s*)*(?:(?:[-*+•]|\d{1,4}[.)])\s+)?(?:\[[ xX]\]\s+)?/;

export interface NoteCards { cards: Pair[]; count: number; /** Lines that are no card, or are past the most one press adds. */ left: number }

/** The lines of a note that have a front and a back. `title`: its first line, which names the note and is no card. */
export function cardsFromNote(text: string, title: string, max: number): NoteCards {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const first = lines.findIndex((l) => l.trim());
  if (first >= 0 && title && tidyName((lines[first] ?? "").replace(/^\s*#+\s*/, "")) === tidyName(title)) lines[first] = "";
  const kept = lines.map((l) => (FURNITURE.test(l) ? "" : l.replace(LEAD, "")));
  const { rows, bad, mark } = parseList(kept.join("\n"));
  // A colon or a comma is ordinary punctuation: a page of prose with a few of them is no list of cards.
  const sure = mark === "tab" || mark === "dash" || rows.length >= bad.length;
  // Gaps are never there by chance, so those cards count in any text.
  const cards = rows.filter((r) => sure || r.gap).slice(0, max).map(({ front, back }) => ({ front, back }));
  return { cards, count: cards.length, left: rows.length + bad.length - cards.length };
}

/** A deck name from a note's title: as long as one may be, ending in a whole word. */
export function deckNameFrom(title: string): string {
  const name = tidyName(title);
  if (name.length <= NAME_MAX) return name;
  const cut = name.slice(0, NAME_MAX + 1), space = cut.lastIndexOf(" ");
  return tidyName(space > NAME_MAX / 2 ? cut.slice(0, space) : cut.slice(0, NAME_MAX));
}
