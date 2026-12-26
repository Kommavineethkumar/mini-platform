// Where a card came from: the note, page or PDF, and the words there that it says (`SourceRef`, docs/design/sources.md). It is kept
// with the person's own copy of the card and goes nowhere else: a deck shared with others sends the two sides of a card and nothing
// more (team.ts), and a file of cards has no column for it. Pure.
import { quoteFinder } from "@mini/sdk/quoteCheck";
import { parseSource, sourceLabel, sourceKey, type SourceRef } from "@mini/sdk/source";
import { tidy, type Pair } from "./decks";

export type { SourceRef };
export { sourceKey };

/** A source as an action was given it: a note, a web page, a PDF or a file. A chat holds nobody's text to learn from. */
export function askedSource(v: unknown): SourceRef | null {
  const s = parseSource(v);
  return s && s.kind !== "chat" ? s : null;
}

/** The place alone, for all cards made from it. */
export function placeOf({ quote: _words, ...s }: SourceRef): SourceRef {
  if (s.kind !== "document") return s;
  const { page: _page, ...pdf } = s;
  return pdf;
}

/** A card's own source: the place, with the words it is from. */
export const sourceOf = (place: SourceRef, quote: string | undefined, page: number | undefined): SourceRef | undefined => parseSource({ ...place, quote, page }) ?? undefined;

/** What stands in storage was checked when it was written, so a deck of thousands of cards is not checked address by address again. */
export function keptSource(v: unknown): SourceRef | undefined {
  const s = (v && typeof v === "object" ? v : {}) as { kind?: unknown; id?: unknown; url?: unknown; path?: unknown };
  const place = s.kind === "note" ? s.id : s.kind === "page" ? s.url : s.kind === "document" || s.kind === "file" ? s.path : undefined;
  return typeof place === "string" && place ? (v as SourceRef) : undefined;
}

/** "the note", "the page", "the PDF": how a source is spoken of in a sentence. */
export const kindWord = (s: SourceRef): string => ({ note: "note", page: "page", document: "PDF", file: "file", chat: "chat", task: "task", event: "event", board: "board", session: "session", app: "app" })[s.kind];
/** Its name for a person. A page or a file without a title still has its address to go by. */
export function sourceTitle(s: SourceRef): string {
  if (s.title) return s.title;
  if (s.kind === "page") return s.url.replace(/^https?:\/\/(www\.)?/i, "").split(/[/?#]/)[0] || "A web page";
  return s.kind === "document" || s.kind === "file" ? s.path.split(/[\\/]/).pop() || s.path : s.kind === "note" ? "A note" : sourceLabel(s);
}

// ------------------------------------------------------------------ does it say so?

const WORD_NUMBERS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
/** The numbers in a text, each written one way: "1,200" is 1200, "3.50" is 3.5. */
function numbersIn(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [said] of text.matchAll(/\d+(?:[,\u00a0\u202f]\d{3}(?!\d))*(?:[.,]\d+)?/g)) {
    const plain = said.replace(/[,\u00a0\u202f](?=\d{3}(?!\d))/g, "").replace(",", ".");
    out.set(String(Number(plain)), said);
  }
  return out;
}

/** A source's text, ready to be asked whether it says something. */
export interface Reads { has: (quote: string) => boolean; lacks: (p: Pair) => string[] }
export function readerOf(text: string): Reads {
  const find = quoteFinder(text), numbers = new Set(numbersIn(text).keys());
  for (const [i, w] of WORD_NUMBERS.entries()) if (new RegExp(`\\b${w}\\b`, "i").test(text)) numbers.add(String(i));
  return {
    has: (quote) => find(quote) !== null,
    // A model that fills a gap from memory most often shows in a date or an amount. Those can be looked for; words can be put another way.
    lacks: ({ back }) => [...numbersIn(back)].filter(([n]) => !numbers.has(n)).map(([, said]) => said).slice(0, 5),
  };
}

/** What a card said when it came from its source, in a few characters: when it says something else now, the person changed it. */
export function saidAs(p: Pair): string {
  const text = `${tidy(p.front)}\n${tidy(p.back)}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${text.length.toString(36)}.${(h >>> 0).toString(36)}`;
}
