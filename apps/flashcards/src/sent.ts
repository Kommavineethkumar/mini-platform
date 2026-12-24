// What another app hands over with "Make a flashcard" (`share.text`, docs/CONTRACT.md § 3.8): words selected on a page or in a note.
// They are a stranger's text: cut to size, put into the form, and nothing is added until the person says so. Pure.
import { tidy } from "./decks";
import { pageFrom, type WebPage } from "./page";
import { parseList } from "./paste";

/** A text that reads as a list of cards, or the words for the back of one card. */
export type Sent = { list: string } | { back: string; /** Where it was read. */ page?: WebPage };

const LIST_MAX = 100_000;
/** More than a card holds, so that the person can choose the part to keep. */
const BACK_MAX = 5000;
/** The front of a card in a list is a word or a short question: longer ones are ordinary sentences with a dash or a colon in them. */
const FRONT_MAX = 80;

/** Several lines that nearly all have a front and a back. */
function isList(text: string): boolean {
  const { rows, bad } = parseList(text);
  return rows.length > 1 && bad.length * 5 <= rows.length && rows.every((r) => r.front.length <= FRONT_MAX);
}

export function readSent(params: Record<string, unknown>): Sent | null {
  const words = params.intent === "share.text" ? (params.data as { text?: unknown } | null | undefined)?.text : undefined;
  if (typeof words !== "string") return null;
  // A quote from a note or a page keeps its marks: they are not part of the card.
  const text = tidy(words.slice(0, LIST_MAX).replace(/^[^\S\n]*>[^\S\n]?/gm, ""));
  if (!text) return null;
  const page = pageFrom(params.data);
  return isList(text) ? { list: text } : { back: text.slice(0, BACK_MAX), ...(page ? { page } : {}) };
}
