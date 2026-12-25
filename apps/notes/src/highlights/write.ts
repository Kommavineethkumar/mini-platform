// How a book's or a page's highlights read in its note: each a quote with its source line, the person's own words under it. Quotes
// from one page of the web with nothing written between them share one line, as everywhere in Notes. Pure: the window makes the
// parts, the worker puts them together with what the note has.
import { MAX_TEXT, provenanceLine } from "../core";
import { TOOLS, type Tool } from "../bring/model";
import { bookLine, placeWords } from "../sources/books";
import { markedKey, oneLine, type Marked, type Work } from "./model";

/** One highlight, ready to write: `quote` or `note` may be empty, never both. */
export interface Unit { mark: string; quote: string; cite: string; note: string }

/** A line that would be read as something else than words of the quote: a source line, the start of a code block. */
const kept = (line: string): string => line.replace(/^(\s*)(?=(?:—|–|--)\s*Source:|`{3}|~{3})/, "$1\\");
const quoted = (text: string): string => text.trim().split(/\r\n?|\n/).map((l) => (l.trim() ? `> ${kept(l.trimEnd())}` : ">")).join("\n").replace(/(?:\n>)+(?=\n>\n)/g, "");

/** What the note begins with. Its first line is its title. */
export function leadOf(w: Pick<Work, "title" | "author">): string {
  const title = oneLine(w.title, 200).replace(/^[#>\s]+/, "") || "Untitled";
  return `# ${title}${w.author ? `\n\nby ${oneLine(w.author)}` : ""}`;
}
export function unitOf(w: Work, m: Marked, tool: Tool): Unit {
  const via = TOOLS[tool], at = placeWords(m);
  const cite = w.url ? provenanceLine({ url: w.url, title: w.title, app: via }) : bookLine({ title: oneLine(w.title), ...(w.author ? { author: oneLine(w.author) } : {}), ...(at ? { at } : {}), via });
  return { mark: markedKey(m), quote: m.text.trim() ? quoted(m.text) : "", cite, note: (m.note ?? "").replace(/\r\n?/g, "\n").trim() };
}

/** Half of what a note may hold: past that it is no highlight. */
export const UNIT_MAX = MAX_TEXT / 2;
export const unitLength = (u: Unit): number => u.quote.length + u.cite.length + u.note.length + 6;

/** The highlights one under the other, in as many pieces as fit: `room` for the first, a whole note's for the others. */
export function written(units: readonly Unit[], room: number, whole: number): string[] {
  const out: string[] = [];
  let text = "", most = room;
  for (const [i, u] of units.entries()) {
    const next = units[i + 1], size = unitLength(u);
    // A note with no room left gets nothing, and what follows starts the next one.
    if ((text || (!out.length && room < whole)) && text.length + size > most) { out.push(text); text = ""; most = whole; }
    // The next one says the same source: it is said once, under both. Never where the next goes in another note.
    const shared = !!u.quote && !u.note && !!next?.quote && next.cite === u.cite && text.length + size + unitLength(next) + 4 <= most;
    text += `${text ? "\n\n" : ""}${[u.quote, shared ? "" : u.quote ? u.cite : "", u.note, u.quote ? "" : u.cite].filter(Boolean).join("\n\n")}`;
  }
  if (text) out.push(text);
  return out;
}
