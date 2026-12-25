// The source line of words that were read in a book: a Kindle, a paper copy, a tool that keeps no address (docs/design/sources.md).
//
//   > — Source: Dune, by Frank Herbert · page 12, location 170-172 · via Kindle
//
// There is no place to open, so it is no `SourceRef` and gets no "Open" chip. It is still known for what it is: the quote shows in
// Your sources under its book, and the book is in the note's reference list. It counts as a book only by its form: an author after
// ", by", or a page or location in a part of its own. Pure.
import type { CiteDetails } from "@mini/sdk/cite";
import type { Quote } from "./parse";

export interface Book { title: string; author?: string; /** "page 12, location 170-172". */ at?: string; via?: string }
export interface BookCite extends Book { line: number; quotes: Quote[] }

const plain = (s: string): string => s.replace(/\s+/g, " ").replace(/ · /g, " - ").replace(/\[/g, "(").replace(/\]/g, ")").trim();
const AT = /^(?:pages? [\dA-Za-z]{1,8}(?:-\d{1,6})?)?(?:(?:^|, )location \d{1,9}(?:-\d{1,9})?)?$/;

/** "page 12, location 170-172", or nothing. */
export function placeWords(m: { page?: string; from?: number; to?: number }): string {
  const page = m.page ? `${/-/.test(m.page) ? "pages" : "page"} ${m.page}` : "";
  const place = m.from === undefined ? "" : `location ${m.from}${m.to !== undefined && m.to > m.from ? `-${m.to}` : ""}`;
  return [page, place].filter(Boolean).join(", ");
}
export const bookName = (b: Pick<Book, "title" | "author">): string => `${plain(b.title) || "Untitled"}${b.author ? `, by ${plain(b.author)}` : ""}`;
export const bookLine = (b: Book): string => `> — Source: ${[bookName(b), b.at, b.via ? `via ${b.via}` : ""].filter(Boolean).join(" · ")}`;

/** What stands after "Source:" as a book, or null when it names none. */
export function readBook(what: string): Book | null {
  const parts = what.trim().split(" · "), via = parts.length > 1 && parts.at(-1)?.startsWith("via ") ? parts.pop()?.slice(4).trim() : "";
  // A chat may be called anything, "Dune, by Herbert" too.
  if (via === "Agent") return null;
  const last = parts.at(-1)?.trim() ?? "", at = parts.length > 1 && last && AT.test(last) ? last : "";
  if (at) parts.pop();
  const name = parts.join(" · ").trim(), by = name.lastIndexOf(", by "), author = by > 0 ? name.slice(by + 5).trim() : "";
  const title = author ? name.slice(0, by).trim() : name;
  if (!title || (!author && !at) || /^(?:\[|https?:)/i.test(title)) return null;
  return { title, ...(author ? { author } : {}), ...(at ? { at } : {}), ...(via ? { via } : {}) };
}

export interface ListedBook { key: string; name: string; title: string; author?: string; quotes: Quote[]; line: number }
export const bookKey = (b: Pick<Book, "title" | "author">): string => `book:${bookName(b).toLowerCase()}`;
/** Each book once, with every quote from it. */
export function listBooks(books: readonly BookCite[]): ListedBook[] {
  const by = new Map<string, ListedBook>();
  for (const b of books) {
    const key = bookKey(b), was = by.get(key);
    if (was) was.quotes.push(...b.quotes);
    else by.set(key, { key, name: bookName(b), title: b.title, ...(b.author ? { author: b.author } : {}), quotes: [...b.quotes], line: b.line });
  }
  return [...by.values()];
}
/** What a reference says of a book: its title and its authors, as the line has them. */
export const detailsOfBook = (b: Pick<Book, "title" | "author">): CiteDetails => ({ title: b.title, ...(b.author ? { authors: b.author.split(/, | and /).map((a) => a.trim()).filter(Boolean) } : {}) });
