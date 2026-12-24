// What a note says about passages of one PDF, for the page itself (the Reader's Labs "Where your notes quote this PDF"): the
// words it quotes from that PDF with their page, and what the person wrote right beside each quote. Pure.
//
// `notes.about.v1` adds this to its rows for one caller only, `readsEchoes`: the Reader acting for the person. Everyone else
// (an agent, another app, the command line) gets the answer they always got, so nobody reads more of a note through "Kept
// about this" than before. Nothing else of the note goes along: no quote from another source, and no other paragraph.
import { plainLine } from "../core";
import { citesOf, type Cite } from "../sources/parse";

export const READER_APP_ID = "dev.mini.reader";

/** One place in the PDF a note is about. No `text`: the page as a whole. No `page`: the note does not say which. */
export interface AboutQuote { text?: string; page?: number; around?: string }

export const ECHO_LIMITS = { /** Characters of a quote and of the words beside it. */ quote: 600, around: 300, /** Quotes of one note, and of a whole answer. */ note: 20, answer: 200 } as const;

/** The Reader itself, by the actor the host stamped, with no agent run behind the call. */
export const readsEchoes = (actor: unknown, task: unknown): boolean => {
  const a = actor as { kind?: unknown; appId?: unknown } | null | undefined;
  return a?.kind === "app" && a.appId === READER_APP_ID && !(typeof task === "string" && task);
};

/** Where a quote stands in the note, down to its source line when that is right under it. */
interface Span { text?: string; page?: number; from: number; to: number }

const QUOTED = /^\s{0,3}>/;
/** A quote that closes with a link of its own is from that page, whatever source line stands below it. */
const OWN_LINK = /^\s{0,3}>\s?\[(?:\\.|[^\\\]])*\]\(https?:\/\/\S+\)\s*$/i;
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/**
 * The paragraph the person wrote that ends (`step` -1) or starts (1) next to line `from`, or "" when something else stands
 * there. `title`: the line that names the note, which its row says already.
 */
function paragraph(lines: readonly string[], from: number, step: 1 | -1, title: number): { words: string; end: number } {
  let i = from;
  while (i >= 0 && i < lines.length && !lines[i]?.trim()) i += step;
  const out: string[] = [];
  for (; i >= 0 && i < lines.length; i += step) {
    const l = lines[i] ?? "";
    if (i === title || !l.trim() || QUOTED.test(l) || /^\s{0,3}(?:#{1,6}\s|!\[|`{3}|~{3})/.test(l)) break;
    out.push(plainLine(l));
  }
  return { words: (step < 0 ? out.reverse() : out).filter(Boolean).join(" "), end: i };
}

/** What `text` quotes from the PDF at `path`, in the order it stands there. */
export function echoesOf(text: string, path: string): AboutQuote[] {
  const cites = citesOf(text).filter((c) => c.place.kind === "document" && c.place.path === path);
  if (!cites.length) return [];
  const lines = text.split("\n"), title = lines.findIndex((l) => l.trim());
  /** Beside a quote or a source line: above it, or under it when the paragraph there does not lead into another quote. */
  const above = (at: number) => paragraph(lines, at - 1, -1, title).words;
  const under = (at: number) => {
    const p = paragraph(lines, at + 1, 1, title);
    let next = p.end;
    while (next < lines.length && !lines[next]?.trim()) next++;
    return { words: p.words, leads: QUOTED.test(lines[next] ?? "") };
  };
  const spans = cites.flatMap((c): Span[] => {
    const page = c.place.kind === "document" ? c.place.page : undefined, own = c.quotes.filter((q) => !OWN_LINK.test(lines[q.to] ?? ""));
    if (!own.length) return c.quotes.length || !page ? [] : [{ page, from: c.line, to: c.line }];
    // The last quote of a run stands right above the source line, so what is under that line is under it.
    return own.map((q) => ({ page, text: q.text, from: q.from, to: q.to === lastBefore(c, lines) ? c.line : q.to }));
  });
  // Some people write their thought over a quote, some under it. The note's first quote says which this one does.
  const first = spans[0], thoughtsUnder = !!first && !above(first.from) && !!under(first.to).words;
  return spans.slice(0, ECHO_LIMITS.note).map(({ page, text: words, from, to }) => {
    const u = under(to), around = thoughtsUnder ? u.words : above(from) || (u.leads ? "" : u.words);
    return { ...(words ? { text: cut(words, ECHO_LIMITS.quote) } : {}), ...(page ? { page } : {}), ...(around ? { around: cut(around, ECHO_LIMITS.around) } : {}) };
  });
}

/** The last line of the quote right above a cite's source line. */
function lastBefore(c: Cite, lines: readonly string[]): number {
  let i = c.line - 1;
  while (i >= 0 && !(lines[i] ?? "").replace(/^\s{0,3}>/, "").trim()) i--;
  return i;
}
