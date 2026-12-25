// What a person highlighted somewhere else (Kindle, Readwise, Instapaper, Hypothesis), before it is a note: each book or page once,
// with its highlights in the order they stand in it. The readers (kindle.ts, tables.ts, hypothesis.ts) give rows; `worksOf` puts
// them together. Pure. docs/design/bring-and-keep.md, "What a person read".
import { sourceUrl } from "@mini/sdk/source";
import { markOf, type Tool } from "../bring/model";

export const oneLine = (s: string, max = 400): string => s.replace(/\s+/g, " ").trim().slice(0, max);

/** One highlight, or a note of the person's own with no words beside it. */
export interface Marked {
  text: string;
  /** What the person wrote on it. */
  note?: string;
  /** "12", "xii" or "12-13", as the book numbers its pages. */
  page?: string;
  /** Kindle's own count, for books with no page numbers. */
  from?: number;
  to?: number;
  /** When it was made (ms). */
  at?: number;
}
/** One highlight as a file gives it, with the book or page it is in. */
export interface Row extends Marked { title: string; author?: string; url?: string }
/** One book or page. */
export interface Work { title: string; author?: string; url?: string; marks: Marked[] }

/** Why something is left out, in words that go on from "1 entry" and from "3 entries". */
export const REASONS = {
  bookmark: ["is a bookmark with no words", "are bookmarks with no words"],
  limit: ["has no words, as the book allows no more to be copied", "have no words, as their books allow no more to be copied"],
  empty: ["has no words", "have no words"],
  broken: ["can’t be read", "can’t be read"],
  long: ["is longer than a note can be", "are longer than a note can be"],
  reply: ["is an answer to another note", "are answers to other notes"],
} as const;
export interface Left { line?: number; text: string; reason: keyof typeof REASONS }
export interface Read {
  tool: Tool;
  rows: Row[];
  left: Left[];
  /** Earlier versions of a highlight that was changed later, and rows that say the same twice. */
  again: number;
}

/** Letters and figures alone: how two spellings of one title are told to be the same. */
export const fold = (s: string): string => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** One book or page, the same whichever tool names it: "Herbert, Frank" and "Frank Herbert" are one author. */
export function workKey(w: Pick<Work, "title" | "author" | "url">): string {
  const site = w.url?.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
  return markOf(site ? `page:${site}` : `book:${fold(w.title)}|${fold(w.author ?? "").split(" ").sort().join(" ")}`);
}
/** The same highlight again, however its spaces and quote marks are written. One whose note changed is a new one. */
export const markedKey = (m: Marked): string => markOf(`${fold(m.text) || m.text.trim()}\n${m.note ? fold(m.note) || m.note.trim() : ""}`);

/** "Harari, Yuval Noah; Perl, Haim" as it is said: "Yuval Noah Harari and Haim Perl". */
export function authorName(raw: string): string {
  const names = raw.split(";").map((n) => { const [family = "", given = "", ...more] = n.split(",").map((x) => oneLine(x)); return given && !more.length ? `${given} ${family}` : oneLine(n); }).filter(Boolean);
  return names.length < 2 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** "12" from "12-13", for the order in the book. A page in Roman figures stands before the first. */
const pageAt = (m: Marked): number => { const n = Number.parseInt(m.page ?? "", 10); return Number.isFinite(n) ? n : m.page ? 0 : Number.POSITIVE_INFINITY; };

/** The rows by book or page, in the order they were met; within one, by place, and as they came where there is none. The same words twice are one. */
export function worksOf(rows: readonly Row[]): { works: Work[]; again: number } {
  const by = new Map<string, { work: Work; seen: Map<string, Marked> }>();
  let again = 0;
  for (const r of rows) {
    const title = oneLine(r.title, 300) || "Untitled", author = r.author ? oneLine(r.author, 300) : "", url = r.url ? sourceUrl(r.url) : "";
    const work = { title, ...(author ? { author } : {}), ...(url ? { url } : {}) }, key = workKey(work);
    let one = by.get(key);
    if (!one) { one = { work: { ...work, marks: [] }, seen: new Map() }; by.set(key, one); }
    const { title: _t, author: _a, url: _u, ...mark } = r, id = markedKey(mark);
    if (one.seen.has(id)) { again++; continue; }
    one.seen.set(id, mark);
    one.work.marks.push(mark);
  }
  const place = (m: Marked): [number, number] => [m.from ?? Number.POSITIVE_INFINITY, pageAt(m)];
  for (const { work } of by.values()) {
    const order = new Map(work.marks.map((m, i) => [m, i])), located = work.marks.every((m) => m.from !== undefined);
    // By page where not every one has Kindle's count: the two counts cannot be compared.
    work.marks.sort((a, b) => { const [al, ap] = place(a), [bl, bp] = place(b), d = located ? al - bl : ap - bp; return (Number.isNaN(d) ? 0 : d) || (order.get(a) ?? 0) - (order.get(b) ?? 0); });
  }
  return { works: [...by.values()].map((x) => x.work).filter((w) => w.marks.length), again };
}

export const highlightsWord = (n: number): string => `${n.toLocaleString("en")} ${n === 1 ? "highlight" : "highlights"}`;
