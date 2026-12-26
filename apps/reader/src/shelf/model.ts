// The reading shelf, the rules (Labs: Projects; the drawing is Shelf.tsx): a project's PDFs as books standing on a shelf. Which
// books there are, in which order, how thick and tall each one is and what is said of it. Pure: no DOM, no host.
//
// Every PDF of the project is a book, whether the Reader still remembers it or not: the ids come from the project, and what the
// library remembers (DocRecord) is laid over them. A PDF on the shelf keeps its page from the first time it stands there (keep.ts).
// One read long before that, or taken off Continue reading, has none, so a PDF without a record may well have been open once: the
// words say no page is saved, never that it was not opened.
import { isFinished } from "../continueWidget";
import type { DocRecord } from "../core";
import { isOpenRow, OPEN_PREFIX } from "../openPdfs";
import { basename, requirePdfPath } from "../policy";
import { readFraction, readPercent } from "../readingProgress";
import { passages } from "./marks";

/** Books shown before "Show all". */
export const SHELF_FIRST = 40;
/** A spine's width, from a PDF of one page to one of a thousand. */
export const SPINE_MIN = 22, SPINE_MAX = 60;
/** A spine's height: about the same for all, never quite. */
export const SPINE_LOW = 104, SPINE_TALL = 126;

export type BookState = "reading" | "read" | "new";
export interface Book {
  path: string;
  title: string;
  state: BookState;
  /** 0 when nothing is remembered of it. */
  page: number;
  pages: number;
  /** The share read, 0..1, for the ribbon. */
  read: number;
  /** The library's own figure, for the bar of its row in the list. */
  progress: number;
  updatedAt: number;
  width: number;
  height: number;
}

/** The PDFs a project's ids name, each once, in the project's order. An id is an open row's or, pinned, the path alone. */
export function shelfPaths(ids: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const id of ids) {
    const path = isOpenRow(id) ? id.slice(OPEN_PREFIX.length) : id;
    try { if (requirePdfPath(path) === path) out.add(path); } catch { /* not a PDF the Reader opens */ }
  }
  return [...out];
}

const count = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 1;

/** A stored record read back for `path`, or null when there is none, it does not read, or it is another PDF's. */
export function recordFor(path: string, raw: unknown): DocRecord | null {
  const r = raw as Partial<DocRecord> | null | undefined;
  if (!r || typeof r !== "object" || r.path !== path || typeof r.title !== "string" || !count(r.page) || !count(r.pages) || r.page > r.pages) return null;
  return { path, title: r.title, page: r.page, pages: r.pages, progress: typeof r.progress === "number" && r.progress >= 0 && r.progress <= 1 ? r.progress : readFraction(r.page, r.pages), updatedAt: Number.isFinite(r.updatedAt) ? (r.updatedAt as number) : 0 };
}

/** Thicker with more pages, by their order of magnitude: 1 page is SPINE_MIN, 1,000 or more SPINE_MAX. */
export const spineWidth = (pages: number): number =>
  Math.round(SPINE_MIN + (SPINE_MAX - SPINE_MIN) * Math.min(1, Math.max(0, Math.log10(Math.max(1, pages)) / 3)));

/** The same height for the same path, always. */
export function spineHeight(path: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < path.length; i++) h = Math.imul(h ^ path.charCodeAt(i), 0x01000193);
  return SPINE_LOW + ((h >>> 0) % (SPINE_TALL - SPINE_LOW + 1));
}

/** The books in the project's order; the finished ones after the rest, in that order too. */
export function booksOf(paths: readonly string[], records: ReadonlyMap<string, DocRecord>): Book[] {
  const books = paths.map((path): Book => {
    const r = records.get(path);
    return {
      path, title: r?.title.trim() || basename(path).replace(/\.pdf$/i, ""),
      state: !r ? "new" : isFinished(r) ? "read" : "reading",
      page: r?.page ?? 0, pages: r?.pages ?? 0, read: r ? readFraction(r.page, r.pages) : 0, progress: r?.progress ?? 0, updatedAt: r?.updatedAt ?? 0,
      width: spineWidth(r?.pages ?? 1), height: spineHeight(path),
    };
  });
  return [...books.filter((b) => b.state !== "read"), ...books.filter((b) => b.state === "read")];
}

/** The one to go on with: read last and not finished. */
export const nextBook = (books: readonly Book[]): Book | undefined =>
  books.reduce<Book | undefined>((best, b) => (b.state === "reading" && (!best || b.updatedAt > best.updatedAt) ? b : best), undefined);

const withMarks = (said: string, marked: number, between: string): string => (marked ? `${said}${between}${passages(marked)}` : said);

/** Where the person is in it, and with Study on how many passages are marked. How long is left is not said: the Reader knows a PDF's words only while it is open. */
export const whereIn = (b: Book, marked = 0): string =>
  withMarks(b.state === "new" ? "No page saved yet" : b.state === "read" ? `Read · ${b.pages} ${b.pages === 1 ? "page" : "pages"}` : `Page ${b.page} of ${b.pages}`, marked, " · ");

/** What a screen reader hears: the title, how far, and the state. */
export const bookName = (b: Book, marked = 0): string =>
  withMarks(b.state === "new" ? `${b.title}, no page saved yet`
    : b.state === "read" ? `${b.title}, read, ${b.pages} ${b.pages === 1 ? "page" : "pages"}`
      : `${b.title}, reading, page ${b.page} of ${b.pages}, ${readPercent(b.page, b.pages)}`, marked, ", ");

/** The line under the shelf while no book is pointed at. */
export const shelfSum = (books: readonly Book[]): string => `${books.filter((b) => b.state === "read").length} of ${books.length} read`;

/** A book as a row of the list the Reader has always had. Without a record it has no pages. */
export const asRow = (b: Book): DocRecord => ({ path: b.path, title: b.title, page: b.page, pages: b.pages, progress: b.progress, updatedAt: b.updatedAt });
