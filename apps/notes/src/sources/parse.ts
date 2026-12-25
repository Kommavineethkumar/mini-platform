// A note's source lines read back as places that can be opened (docs/design/sources.md). Pure: no view, no app calls.
//
// Notes keeps a source as readable Markdown only, so this is the one reader of what its own writers and other apps leave in a
// note's text:
//   > — Source: [Title](https://…) · via Browser            (core.ts provenanceLine)
//   > — Source: Title · papers/a.pdf, page 3 · via Reader    (capture/capture.ts docCitation, about/match.ts jotInput)
//   > (a fenced block) / > / > — Source: priceOf · src/prices.ts, lines 12–18 · via Editor      (code/block.ts, a card in the preview)
//   > — Source: Title · https://… · papers/a.pdf, page 3 · via Reader    (a PDF that came from the web: the file is the source)
//   > — Source: Title · Home/Lease.docx · via Files    (any other file of the workspace, as Canvas and the Agent write it)
//   > words / > / > [Title · site](https://…)                (seams.ts quoteBlock: the quote and its link in one block)
//   > — Source: Title, by Author · page 12, location 170-172 · via Kindle    (books.ts: a book, which nothing here opens)
//   ## Title / https://… / > (colour mark) words             (the Browser's highlights from several pages)
// The words a source belongs to are the quotes right above its line. A line that names no place (`Source: Voice`, a chat, a PDF
// picked from the computer) is not a source: it stays the plain text it is. Lines are numbered from 0, as the preview does.
import { isCodeSource, parseSource, type SourceRef } from "@mini/sdk/source";
import { readBook, type BookCite } from "./books";
import { codeReader } from "../core";

/** One quote of a note: the lines it is on, both included, and its words as they were on the page. */
export interface Quote { from: number; to: number; text: string }

export interface Cite {
  /** The line that names the source. */
  line: number;
  /** "source": a `— Source:` line; "link": the link that closes a quote; "page": the address under a page's heading. */
  form: "source" | "link" | "page";
  /** The place alone, without words to look for. */
  place: SourceRef;
  /** The line as words, without Markdown: "Ring buffers", or "Attention · papers/attention.pdf, page 3". */
  words: string;
  /** The app it was sent from, as the line says it ("Browser"). */
  via?: string;
  /** The quotes it is the source of, in the order they stand. */
  quotes: Quote[];
}

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const QUOTED = /^\s{0,3}>\s?(.*)$/;
/** A plain hyphen is not read: "> - Source: x" is a list in a quote. */
const SOURCE_LINE = /^\s*(?:—|–|--)\s*Source:\s*(\S.*?)\s*$/;
const LINK = /^\[((?:\\.|[^\\\]])*)\]\((https?:\/\/\S+)\)$/i;
const WEB = /^https?:\/\/\S+$/i;
const PDF = /^(.*?\S\.pdf)(?:, page (\d{1,6}))?$/i;
/** Lines of a file, "src/prices.ts, line 12" or "…, lines 12–18", with a plain hyphen when it is written by hand. */
const CODE = /^(\S(?:.*\S)?), (?:line (\d{1,8})|lines (\d{1,8})[–-](\d{1,8}))$/;
/** What a file's path has and "The Waste Land" has not: a folder, or a dot and an ending. */
const PATHLIKE = /[\\/]|\.[^.\s]+$/;
/** A file as Files names it: its path, with an ending. */
const FILE = /^(\S.*?\.[A-Za-z0-9]{1,8})$/;
const PAGE_HEAD = /^\s{0,3}##\s+(.+?)\s*#*\s*$/;
/** The colours the Browser marks a highlight with, at the start of its quote (apps/browser/src/core/highlights.ts NOTE_MARKS). */
export const MARK = /^(?:\u{1F7E1}|\u{1F535}|\u{1FA77}|\u{1F7E2})\uFE0F?(?:\s+|$)/u;
/** The number of a passage a reading table's cell points to (readtable/model.ts), under the heading "Passages": the note's own, not words of the page. */
export const PASSAGE = /^\[(\d{1,4})\]\s+(?=\S)/, PASSAGES = /^passages$/i;
const NUMBERED = /^#{1,3}\s+Passages\s*$/im;

/** An address as `provenanceLine` wrote it, with the brackets it had to write as escapes. */
const address = (raw: string): string => raw.replace(/%28/g, "(").replace(/%29/g, ")");

/** What stands after "Source:", as a place and the words to show for it; null when it names no place that can be opened. */
export function readSource(what: string): Pick<Cite, "place" | "words" | "via"> | null {
  const parts = what.trim().split(" · ");
  const last = parts[parts.length - 1] ?? "";
  const via = parts.length > 1 && last.startsWith("via ") ? last.slice(4).trim() : "";
  if (via) parts.pop();
  const words = parts.join(" · ").trim();
  const said = via ? { via } : {};
  const link = LINK.exec(words);
  if (link || /^https?:\/\/\S+$/i.test(words)) {
    const title = (link?.[1] ?? "").trim(), place = pageOf(address(link?.[2] ?? words), title);
    return place && { place, words: title || words, ...said };
  }
  // A PDF opens again in the Reader, and what Files named in Files. A chat may well be called "Read a.pdf".
  if (via === "Agent") return null;
  const named = parts[parts.length - 1]?.trim() ?? "", other = via === "Files" && !PDF.test(named) ? FILE.exec(named)?.[1] : undefined;
  const lines = CODE.exec(named);
  if (lines?.[1] && (via === "Editor" || PATHLIKE.test(lines[1]))) {
    const place = parseSource({ kind: "file", path: lines[1], line: Number(lines[2] ?? lines[3]), ...(lines[4] ? { to: Number(lines[4]) } : {}), title: parts.slice(0, -1).join(" · ").trim() });
    // "lines 5–3" names no lines.
    return isCodeSource(place) && (lines[4] === undefined || place.to === Number(lines[4])) ? { place, words, ...said } : null;
  }
  if (other) {
    const title = parts.slice(0, -1).join(" · ").trim(), place = parseSource({ kind: "file", path: other, title });
    return place && { place, words: [title, other].filter(Boolean).join(" · "), ...said };
  }
  const file = PDF.exec(named);
  const path = file?.[1] ?? "";
  // The address a PDF came from stands between its title and its file. It is for reading, not part of the title.
  const title = parts.slice(0, -1).filter((p, i, all) => i < all.length - 1 || !WEB.test(p.trim())).join(" · ").trim();
  // A file name with no page, folder or title beside it is the title of a PDF picked from the computer, which has no path.
  if (!path || !(file?.[2] || title || parts.length > 1 || /[\\/]/.test(path))) return null;
  const place = parseSource({ kind: "document", path, title, ...(file?.[2] ? { page: Number(file[2]) } : {}) });
  return place && { place, words: [title, file?.[0]].filter(Boolean).join(" · "), ...said };
}

/** A page with its title, unless that only repeats its site (what is written for a page with no title). */
function pageOf(url: string, title: string): SourceRef | null {
  const place = parseSource({ kind: "page", url });
  if (place?.kind !== "page" || title.replace(/^www\./i, "") === siteOf(place.url)) return place;
  return parseSource({ ...place, title });
}

const quoteOf = (from: number, lines: readonly string[]): Quote | null => {
  let a = 0, b = lines.length;
  while (a < b && !lines[a]?.trim()) a++;
  while (b > a && !lines[b - 1]?.trim()) b--;
  const text = lines.slice(a, b).join(" ").replace(/\s+/g, " ").trim();
  return text ? { from: from + a, to: from + b - 1, text } : null;
};

/** A source line that names no place that opens ("Source: My grandmother's diary, page 4", a book): what it says, and the quotes above it. */
export interface Unread { line: number; what: string; quotes: Quote[] }

/** Every source a note names that can be opened, in the order they stand. `unread` hears of the source lines that name no place. */
export const citesOf = (text: string, unread?: (line: Unread) => void): Cite[] => readAll(text, unread).cites;
/** The books a note quotes, each at its place: words that were read where nothing here can open them (books.ts). */
export const booksOf = (text: string): BookCite[] => readAll(text).books;

function readAll(text: string, unread?: (line: Unread) => void): { cites: Cite[]; books: BookCite[] } {
  const books: BookCite[] = [];
  // Most notes name none: nothing more is looked at.
  if (!/^\s{0,3}>/m.test(text)) return { cites: [], books };
  const lines = text.split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));
  const out: Cite[] = [], numbered = NUMBERED.test(text);
  let fence: string | null = null;
  // Quotes with nothing but empty lines since the last other text; the next source line right under them is theirs.
  let run: Quote[] = [];
  // Highlights stand with thoughts and a tag between them and the page they all come from.
  let marked: Quote[] = [];
  let page: Cite | null = null;
  for (let i = 0; i < lines.length; ) {
    const line = lines[i] ?? "", mark = FENCE.exec(line);
    if (fence) {
      if (mark?.[1]?.[0] === fence[0] && (mark[1]?.length ?? 0) >= fence.length && !mark[2]?.trim()) fence = null;
      i++;
      continue;
    }
    if (mark?.[1]) { fence = mark[1]; run = []; i++; continue; }
    if (!QUOTED.test(line)) {
      if (line.trim()) run = [];
      const head = PAGE_HEAD.exec(line), url = lines[i + 1]?.trim() ?? "";
      if (/^\s{0,3}#{1,2}\s/.test(line)) page = null;
      if (head?.[1] && /^https?:\/\/\S+$/i.test(url)) {
        const place = pageOf(url, head[1]);
        if (place) page = { line: i + 1, form: "page", place, words: head[1], quotes: [] };
      }
      i++;
      continue;
    }
    // One block of quoted lines, taken apart at each source line in it.
    const from = i, inner: string[] = [];
    for (let m = QUOTED.exec(lines[i] ?? ""); m; m = QUOTED.exec(lines[++i] ?? "")) inner.push(m[1] ?? "");
    let since = 0, named = false;
    const isCode = codeReader(), fenced = inner.map(isCode);
    inner.forEach((l, k) => {
      const what = fenced[k] ? undefined : SOURCE_LINE.exec(l)?.[1];
      if (what === undefined) return;
      const read = readSource(what), above = quoteOf(from + since, inner.slice(since, k));
      // The marks around kept code are not words of it.
      if (above && read && isCodeSource(read.place)) above.text = inner.slice(since, k).filter((x, n) => !(fenced[since + n] && FENCE.test(x))).join(" ").replace(/\s+/g, " ").trim();
      const near = above ? [above] : run;
      const all = read?.via === "Browser" && marked.length ? [...marked, ...near.filter((q) => !marked.includes(q))] : near;
      if (read) out.push({ line: from + k, form: "source", ...read, quotes: all });
      else {
        const book = readBook(what);
        if (book) books.push({ line: from + k, ...book, quotes: near });
        unread?.({ line: from + k, what, quotes: all });
      }
      run = []; marked = []; page = null; since = k + 1; named = true;
    });
    if (named) continue;
    const end = inner.length - 1 - [...inner].reverse().findIndex((l) => l.trim());
    const link = LINK.exec(inner[end]?.trim() ?? "");
    const above = link && !inner[end - 1]?.trim() ? quoteOf(from, inner.slice(0, end)) : null;
    if (link && above) {
      const words = (link[1] ?? "").replace(/\\(.)/g, "$1").trim(), url = address(link[2] ?? "");
      // "Title · site": the site is in the address already.
      const [, title, site] = /^(.*) · (?:www\.)?(\S+)$/i.exec(words) ?? [];
      const place = pageOf(url, title && site === siteOf(url) ? title : words);
      if (place) { out.push({ line: from + end, form: "link", place, words, quotes: [above] }); run = []; continue; }
    }
    const said = inner.join("\n").trimStart(), colour = MARK.exec(said), taken = colour ?? (numbered ? PASSAGE.exec(said) : null);
    const quote = quoteOf(from, taken ? said.slice(taken[0].length).split("\n") : inner);
    if (!quote) continue;
    // Counted from the block's own lines, whatever was taken off its start.
    const whole = { ...quote, from, to: from + inner.length - 1 };
    if (colour && page) {
      if (!page.quotes.length) out.push(page);
      page.quotes.push(whole);
    } else {
      run.push(whole);
      if (colour) marked.push(whole);
    }
  }
  return { cites: out.sort((a, b) => a.line - b.line), books };
}

/** A page's site: "github.com". */
export const siteOf = (url: string): string => url.replace(/^https?:\/\/(www\.)?/i, "").split(/[/?#]/)[0] ?? "";

/**
 * The place a source is, at the words of one of its quotes. A quote cut with "…" is looked for by the words before it. Code is found
 * by its lines, and its text is not looked for.
 */
export const atQuote = (c: Cite, q: Quote): SourceRef => isCodeSource(c.place) ? c.place : parseSource({ ...c.place, quote: q.text.replace(/\s*…$/, "") }) ?? c.place;

/** What a press on the source line itself opens: at its quote when it has one, the page or PDF page when it has several. */
export const openOf = (c: Cite): SourceRef => (c.quotes.length === 1 && c.quotes[0] ? atQuote(c, c.quotes[0]) : c.place);

/** The source of 0-based line `n`, whether it is the source line or a line of one of its quotes; null for any other line. */
export function sourceAtLine(cites: readonly Cite[], n: number): { cite: Cite; quote?: Quote; open: SourceRef } | null {
  for (const cite of cites) {
    if (cite.line === n) return { cite, open: openOf(cite) };
    const quote = cite.quotes.find((q) => n >= q.from && n <= q.to);
    if (quote) return { cite, quote, open: atQuote(cite, quote) };
  }
  return null;
}
