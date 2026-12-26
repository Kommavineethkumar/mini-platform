// What another app hands over with "Make a flashcard" (`share.text`, docs/CONTRACT.md § 3.8): words selected on a page or in a note.
// They are a stranger's text: cut to size, put into the form, and nothing is added until the person says so. Pure.
import { tidy } from "./decks";
import { parseSource, sourceOfView } from "@mini/sdk/source";
import { pageFrom, type WebPage } from "./page";
import { parseList } from "./paste";
import { keptSource, type SourceRef } from "./source";

/** A text that reads as a list of cards, or the words for the back of one card. */
export type Sent = { list: string } | { back: string; /** Where it was read. */ page?: WebPage; /** The way back to it, at these words, for the card that is made of them. */ from?: SourceRef };

const LIST_MAX = 100_000;
/** More than a card holds, so that the person can choose the part to keep. */
const BACK_MAX = 5000;
/** The front of a card in a list is a word or a short question: longer ones are ordinary sentences with a dash or a colon in them. */
const FRONT_MAX = 80;

/** The last line of a quote that says where it is from, "[How memory is kept, p. 3]", is no part of what is to be learned. */
function withoutCitation(text: string, title: unknown): string {
  const last = /\n\s*\[([^\n]{1,400})\]\s*$/.exec(text), name = tidy(title).replace(/…$/, "");
  return last && name && last[1]?.startsWith(name) ? text.slice(0, last.index).trimEnd() : text;
}

/** Several lines that nearly all have a front and a back. In a quote a comma is only a comma. */
function isList(text: string, quoted: boolean): boolean {
  const { rows, bad, mark } = parseList(text);
  return rows.length > 1 && !(quoted && mark === "comma") && bad.length * 5 <= rows.length && rows.every((r) => r.front.length <= FRONT_MAX);
}

export function readSent(params: Record<string, unknown>): Sent | null {
  const data = (params.data && typeof params.data === "object" ? params.data : {}) as { text?: unknown; title?: unknown; back?: { params?: unknown } | null };
  const words = params.intent === "share.text" ? data.text : undefined;
  if (typeof words !== "string") return null;
  // A quote from a note or a page keeps its marks: they are not part of the card.
  const text = withoutCitation(tidy(words.slice(0, LIST_MAX).replace(/^[^\S\n]*>[^\S\n]?/gm, "")), data.title);
  if (!text) return null;
  if (isList(text, /^\s*>/.test(words))) return { list: text };
  const page = pageFrom(data), at = sourceOfView(params.from, data.back?.params, { title: data.title }) ?? (page && { kind: "page", ...page });
  // Only a note, a page, a PDF or a file is kept with a card (source.ts).
  const from = at && keptSource(parseSource({ ...at, quote: text }));
  return { back: text.slice(0, BACK_MAX), ...(page ? { page } : {}), ...(from ? { from } : {}) };
}
