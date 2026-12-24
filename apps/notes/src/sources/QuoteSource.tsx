// A quote's source in the preview: the source line as its words and one chip that opens the place, and, where several quotes
// share a source line, a small button at the end of each that opens the place at that quote.
import type { ComponentChildren } from "preact";
import { sourceOpenLabel, type SourceRef } from "@mini/sdk";
import { Icon } from "@mini/kit";
import { atQuote, openOf, type Cite, type Quote } from "./parse";

export type OpenSource = (source: SourceRef) => void;

/** The preview's sources by the line they are drawn at: the source lines, and the quotes that need a button of their own. */
export interface SourceMarks { lines: ReadonlyMap<number, Cite>; quotes: ReadonlyMap<number, { cite: Cite; quote: Quote }> }

export function sourceMarks(cites: readonly Cite[]): SourceMarks {
  const lines = new Map<number, Cite>(), quotes = new Map<number, { cite: Cite; quote: Quote }>();
  for (const cite of cites) {
    // The address under a page's heading is drawn as the link it is.
    if (cite.form !== "page") lines.set(cite.line, cite);
    if (cite.form === "page" || cite.quotes.length > 1) for (const quote of cite.quotes) quotes.set(quote.from, { cite, quote });
  }
  return { lines, quotes };
}

const press = (open: OpenSource, source: SourceRef) => (e: MouseEvent) => { e.preventDefault(); open(source); };

export function SourceLine({ cite, onOpen, words }: { cite: Cite; onOpen: OpenSource; words: (text: string) => ComponentChildren }) {
  const source = openOf(cite), label = sourceOpenLabel(source);
  const inside = <><Icon name="popout" size={11} /><span>{label}</span></>;
  const about = { class: "md-source", title: source.quote ? `${label}, at this quote` : label, onClick: press(onOpen, source) };
  return (
    <>
      {cite.form === "source" && "— Source: "}{words(cite.words)}{cite.via ? ` · via ${cite.via}` : ""}{" "}
      {/* A page keeps its address on the chip, so it can be copied like any link's. */}
      {source.kind === "page" ? <a href={source.url} target="_blank" rel="noopener noreferrer" {...about}>{inside}</a> : <button type="button" {...about}>{inside}</button>}
    </>
  );
}

export function QuoteOpen({ cite, quote, onOpen }: { cite: Cite; quote: Quote; onOpen: OpenSource }) {
  const source = atQuote(cite, quote), label = `${sourceOpenLabel(source)}, at this quote`;
  return <button type="button" class="md-quote-open" aria-label={label} title={label} onClick={press(onOpen, source)}><Icon name="popout" size={11} /></button>;
}
