// The reference list of a note, without a view: each page and PDF it quotes, once, as APA, MLA or Chicago writes it, under
// "References" at its end (docs/design/sources.md, "Citations"). The section is the person's as much as ours: only lines Notes
// wrote are written again, a line the person corrected stays and stands for its source, and everything else in it is left alone.
// What is in the lines comes from the note's own source lines and, for a PDF, from what the Reader knows of it (askReader.ts).
import { citeKey, detailsFromSource, formatCitation, formatReferences, type CiteDetails, type CiteStyle } from "@mini/sdk/cite";
import type { Edit } from "../insert/rules";
import { detailsOfBook, type ListedBook } from "./books";
import { REFERENCES, sectionOf, type ListedSource } from "./list";

/** The styles a list in a note can be in: BibTeX is a file for another program, so it is only copied. */
const PROSE = ["apa", "mla", "chicago"] as const satisfies readonly CiteStyle[];
export const inNote = (style: CiteStyle): boolean => style !== "bibtex";

/** One listed source as a work, and what tells it from the others: its DOI, arXiv id or address, or else the source itself. */
export function workOf(s: ListedSource, known: ReadonlyMap<string, CiteDetails>): { d: CiteDetails; key: string } {
  // `where` is empty when the title only repeats the site or the file's name.
  const line = detailsFromSource(s.where ? { ...s.open, title: s.title } : s.open);
  const more = s.open.kind === "document" ? known.get(s.open.path) : undefined, d: CiteDetails = { ...line, ...more };
  return { d, key: citeKey(d) || s.key };
}

/** The works a note quotes, by what tells them apart. A paper quoted from its page and from its PDF is one work, when both say the same DOI, arXiv id or address. */
export function worksByKey(sources: readonly ListedSource[], known: ReadonlyMap<string, CiteDetails> = new Map()): Map<string, CiteDetails> {
  const by = new Map<string, CiteDetails>();
  for (const s of sources) {
    // An invoice or a letter in the workspace is no work to cite.
    if (s.open.kind === "file") continue;
    const { d, key } = workOf(s, known), was = by.get(key);
    // What a reference is made of comes first from the one that names its authors.
    by.set(key, was ? (was.authors || !d.authors ? { ...d, ...was } : { ...was, ...d }) : d);
  }
  return by;
}
export const worksOf = (sources: readonly ListedSource[], known: ReadonlyMap<string, CiteDetails> = new Map(), books: readonly ListedBook[] = []): CiteDetails[] => [...worksByKey(sources, known).values(), ...books.map(detailsOfBook)];

const lineOf = (reference: string): string => `- ${reference}`;
const fold = (s: string): string => s.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const BULLET = /^[-*+]\s+(?=\S)/;
/** What a line of the list is put in order by. */
export const order = (l: string): string => l.replace(BULLET, "").replace(/^[^\p{L}\p{N}]+/u, "").replace(/^(?:the|an?)\s+/i, "");

/** Whether a line of the person's own is about this work: it has its address, or its title. */
export function names(line: string, d: CiteDetails): boolean {
  const id = d.doi ?? d.arxiv ?? d.url?.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, ""), title = fold(d.title ?? "");
  return (!!id && line.toLowerCase().includes(id.toLowerCase())) || (title.length > 7 && fold(line).includes(title));
}

/** Whether a line is one this would write now in any style, for a list made where `wrote` was not kept (another computer, a teammate). */
export function ours(works: readonly CiteDetails[], wrote: (line: string) => boolean): (line: string) => boolean {
  const now = new Set(works.flatMap((d) => PROSE.map((style) => lineOf(formatCitation(d, style, { as: "markdown" })))));
  return (l) => now.has(l.trim()) || (BULLET.test(l.trim()) && wrote(l.trim()));
}

/** The lines a list in this style has now, for keeping which ones are ours. */
export const referenceLines = (works: readonly CiteDetails[], style: CiteStyle): string[] => formatReferences(works, style, { as: "markdown" }).map(lineOf);

/** Whether the note has a reference list Notes wrote. */
export const hasReferences = (text: string, works: readonly CiteDetails[], wrote: (line: string) => boolean): boolean =>
  !!sectionOf(text, REFERENCES, true)?.lines.some(ours(works, wrote));

/** The edit that writes the list: into the note's "References" section, or as a new one at its end. Null when it says this already. */
export function referencesEdit(text: string, works: readonly CiteDetails[], style: CiteStyle, wrote: (line: string) => boolean): Edit | null {
  if (!works.length || !inNote(style)) return null;
  const edit = (from: number, to: number, insert: string): Edit | null =>
    text.slice(from, to) === insert ? null : { from, to, insert, selFrom: from + insert.length, selTo: from + insert.length };
  const s = sectionOf(text, REFERENCES, true);
  if (!s) {
    const from = text.trimEnd().length;
    return edit(from, text.length, `${from ? "\n\n" : ""}## References\n\n${referenceLines(works, style).join("\n")}`);
  }
  const mine = ours(works, wrote), own = s.lines.filter((l) => !mine(l)), said = own.filter((l) => l.trim());
  const lines = referenceLines(works.filter((d) => !said.some((l) => names(l, d))), style);
  let body: string;
  if (!said.length) body = lines.join("\n");
  else if (said.every((l) => BULLET.test(l))) {
    // Their entries and ours are one list, in one order.
    body = [...lines, ...said].map((l) => ({ l, by: order(l) })).sort((a, b) => a.by.localeCompare(b.by, "en", { sensitivity: "base" })).map((x) => x.l).join("\n");
  } else {
    // Something else stands there too: the list goes where it was, or first, and the rest stays as it is.
    const at = s.lines.findIndex(mine), before = at < 0 ? [] : s.lines.slice(0, at).filter((l) => !mine(l)), after = (at < 0 ? s.lines : s.lines.slice(at)).filter((l) => !mine(l));
    body = [before.join("\n").trim(), lines.join("\n"), after.join("\n").trim()].filter(Boolean).join("\n\n");
  }
  const last = s.to >= text.length, to = last ? text.length : s.from + text.slice(s.from, s.to).trimEnd().length;
  return edit(s.from, to, `\n\n${body}${to === s.from && !last ? "\n" : ""}`);
}
