// "Sources in this note", without a view: each page, PDF or file once with what was taken from it, and the source list written at
// the end of the note ("## Sources"). A file is named in the list by its name, never by the folders it is in.
import { codePlace, isCodeSource, sourceKey, type SourceRef } from "@mini/sdk/source";
import type { Edit } from "../insert/rules";
import type { ListedBook } from "./books";
import { atQuote, siteOf, type Cite, type Quote } from "./parse";

/** The panel is offered from two source lines on, and for one web page, which can have a copy kept: one PDF's own line says it all. */
export const offersPanel = (cites: readonly Cite[]): boolean => cites.length > 1 || cites[0]?.place.kind === "page";

export interface ListedSource {
  key: string;
  /** What a press on it opens: the page or PDF, at the first page of it the note cites. */
  open: SourceRef;
  title: string;
  /** Its site, or its file when the title does not say it already. */
  where: string;
  /** The pages of a PDF the note cites, in order. */
  pages: number[];
  /** The lines of a file of code the note keeps, in order: "line 12", "lines 40–52". */
  lines: string[];
  quotes: { quote: Quote; open: SourceRef }[];
  /** The first line that names it. */
  line: number;
}

const fileOf = (path: string): string => path.split(/[\\/]/).pop() || path;

export function listSources(cites: readonly Cite[]): ListedSource[] {
  const by = new Map<string, ListedSource>();
  for (const c of cites) {
    const p = c.place, key = sourceKey(p);
    let s = by.get(key);
    if (!s) { s = { key, open: p, title: "", where: "", pages: [], lines: [], quotes: [], line: c.line }; by.set(key, s); }
    // Several parts of one file are listed under the file.
    if (!isCodeSource(p)) s.title ||= p.title ?? "";
    else { const at = codePlace({ ...p, path: "" }).slice(2); if (!s.lines.includes(at)) s.lines = [...s.lines, at].sort((a, b) => firstNo(a) - firstNo(b)); }
    if (p.kind === "document" && p.page && !s.pages.includes(p.page)) {
      s.pages = [...s.pages, p.page].sort((a, b) => a - b);
      if (s.pages[0] === p.page) s.open = p;
    }
    for (const quote of c.quotes) s.quotes.push({ quote, open: atQuote(c, quote) });
  }
  return [...by.values()].map((s) => {
    const name = s.open.kind === "page" ? siteOf(s.open.url) : "path" in s.open ? fileOf(s.open.path) : "";
    return { ...s, title: s.title || name, where: s.title && s.title !== name ? name : "" };
  });
}

const firstNo = (at: string): number => Number(/\d+/.exec(at)?.[0]);
const several = (all: readonly string[]): string => (all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all[0] ?? "");
/** "page 3", "pages 3, 5 and 9", or nothing. */
export function pagesWords(pages: readonly number[]): string {
  if (!pages.length) return "";
  if (pages.length === 1) return `page ${pages[0]}`;
  return `pages ${pages.slice(0, -1).join(", ")} and ${pages[pages.length - 1]}`;
}

/** The line under a source's title: "attention.pdf · pages 3 and 5 · 2 quotes". */
export function detailOf(s: ListedSource): string {
  const pages = pagesWords(s.pages) || several(s.lines), count = s.quotes.length;
  return [s.where, s.where ? pages : pages.replace(/^[pl]/, (c) => c.toUpperCase()), count ? `${count} ${count === 1 ? "quote" : "quotes"}` : ""].filter(Boolean).join(" · ");
}

/** What a file that is no PDF ends its line with, so that a line of the person's own that is only a file's name is not taken for ours. */
const VIA_FILES = " · via Files";
const label = (s: string): string => s.replace(/\[/g, "(").replace(/\]/g, ")");

/** The sources as a numbered Markdown list. */
export function listMarkdown(sources: readonly ListedSource[], books: readonly ListedBook[] = []): string {
  return [...sources.map((s, i) => {
    if (s.open.kind === "page") {
      const link = `[${label(s.title)}](${s.open.url.replace(/\(/g, "%28").replace(/\)/g, "%29")})`;
      return `${i + 1}. ${link}${s.where ? ` · ${s.where}` : ""}`;
    }
    if (s.open.kind === "file" && !isCodeSource(s.open)) return `${i + 1}. ${[label(s.title), s.where].filter(Boolean).join(" · ")}${VIA_FILES}`;
    return `${i + 1}. ${[label(s.title), s.where].filter(Boolean).join(" · ")}${s.pages.length ? `, ${pagesWords(s.pages)}` : s.lines.length ? `, ${several(s.lines)}` : ""}`;
  }), ...books.map((b, i) => `${sources.length + i + 1}. ${b.name} (book)`)].join("\n");
}

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s+/;
const NUMBER = /^\d{1,9}[.)]\s+/;
/** A bare "thesis.pdf" could be the person's own line, so it is not taken for one. */
const PDF_LINE = / · \S.*\.pdf$|\.pdf, pages? \d[\d, ]*(?: and \d+)?$/i;

/** "prices.ts, lines 12–18 and line 40". */
const CODE_LINE = /\S, lines? \d+(?:–\d+)?(?:, lines? \d+(?:–\d+)?)*(?: and lines? \d+(?:–\d+)?)?$/;

/** Whether a line is one `listMarkdown` writes. Anything else in the section is the person's own, and stays. */
export function written(line: string): boolean {
  if (!NUMBER.test(line)) return false;
  const words = line.replace(NUMBER, "").trim(), link = /^\[(.*)\]\((https?:\/\/\S+)\)(?: · (\S+))?$/i.exec(words);
  if (link) return siteOf(link[2] ?? "") === (link[3] ?? link[1]);
  return PDF_LINE.test(words) || CODE_LINE.test(words) || words.endsWith(VIA_FILES) || words.endsWith(" (book)");
}

export interface Section { /** Where its heading starts, where the heading's line ends, and where the section ends. */ at: number; from: number; to: number; lines: string[] }

/** The note's own list: the last "Sources" heading with nothing but a list under it. A note titled "Sources" is not one. `any`: whatever stands under it. */
export function sectionOf(text: string, name = /^sources$/i, any = false): Section | null {
  let found: Section | null = null, open: Section | null = null, fence: string | null = null, first = true;
  const close = (to: number) => {
    if (open && (any || open.lines.every((l) => !l.trim() || ITEM.test(l) || /^\s{2,}\S/.test(l)))) found = { ...open, to };
    open = null;
  };
  for (let at = 0; at <= text.length; ) {
    let end = text.indexOf("\n", at);
    if (end < 0) end = text.length;
    const line = text.slice(at, end).replace(/\r$/, ""), mark = FENCE.exec(line), head = fence || mark ? null : HEADING.exec(line);
    if (fence) { if (mark?.[1]?.[0] === fence[0] && (mark[1]?.length ?? 0) >= fence.length && !mark[2]?.trim()) fence = null; }
    else if (mark?.[1]) fence = mark[1];
    if (head) {
      close(at);
      if (!first && name.test(head[1] ?? "")) open = { at, from: end, to: end, lines: [] };
    } else (open as Section | null)?.lines.push(line);
    if (line.trim()) first = false;
    at = end + 1;
  }
  close(text.length);
  return found;
}

/** Whether the note has a list Notes wrote. */
export const hasList = (text: string): boolean => !!sectionOf(text)?.lines.some(written);

/**
 * The edit that writes the source list: into the note's "Sources" section, whose own lines are kept under it, or as a new
 * section at the end. Null when the list there already says this.
 */
export function listEdit(text: string, sources: readonly ListedSource[], books: readonly ListedBook[] = []): Edit | null {
  if (!sources.length && !books.length) return null;
  const list = listMarkdown(sources, books), s = sectionOf(text);
  const edit = (from: number, to: number, insert: string): Edit | null =>
    text.slice(from, to) === insert ? null : { from, to, insert, selFrom: from + insert.length, selTo: from + insert.length };
  if (!s) {
    const from = text.trimEnd().length;
    return edit(from, text.length, `${from ? "\n\n" : ""}## Sources\n\n${list}`);
  }
  let n = sources.length + books.length;
  const now = new Set(list.split("\n").map((l) => l.replace(NUMBER, "")));
  const own = s.lines.filter((l) => l.trim() && !written(l) && !now.has(l.replace(NUMBER, "").trim())).map((l) => (NUMBER.test(l) ? l.replace(NUMBER, `${++n}. `) : l));
  const last = s.to >= text.length, body = `\n\n${[list, ...own].join("\n")}`;
  // The empty lines before the next heading, or at the end of the note, are not the list's.
  const to = last ? text.length : s.from + text.slice(s.from, s.to).trimEnd().length;
  return edit(s.from, to, to === s.from && !last ? `${body}\n` : body);
}

/** The heading a reference list stands under (references.ts). */
export const REFERENCES = /^references$/i;

/** Where something added "at the end" goes: before the source list and the reference list that close the note, else its very end. */
export function endBeforeList(text: string): number {
  let head = text;
  for (;;) {
    const s = sectionOf(head), r = sectionOf(head, REFERENCES, true);
    if (s && s.to >= head.length && s.lines.some(written)) head = head.slice(0, s.at);
    else if (r && r.to >= head.length && r.lines.some((l) => ITEM.test(l))) head = head.slice(0, r.at);
    else return head.length;
  }
}
