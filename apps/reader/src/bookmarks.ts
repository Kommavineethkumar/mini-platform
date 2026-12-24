// The person's own bookmarks in a PDF: pages to come back to, listed over the Contents. A PDF has as many as they like and
// needs no pin. Kept in the Reader's own storage on this device, in one list for each workspace and signed-in person, as
// page numbers under a fingerprint of the file's place or bytes: never its name, its title or its words, so the list says
// nothing of what was read, and no action or widget hands it out. What a row says is read from the open PDF.
import type { OutlineItem } from "./reading/queries";
import type { ReadingModel } from "./reading/model";
import type { PlaceKv } from "./filePlace";

interface Kept { id: string; pages: number[]; at: number }

/** PDFs whose bookmarks are kept, and pages in one; the PDFs marked longest ago go first. */
export const MAX_PDFS = 300;
export const MAX_PAGES = 200;
const TRIES = 5;

export const bookmarksKey = (account: string | undefined): string => `mini.reader.bookmarks.v1:${encodeURIComponent(account ?? "")}`;

const isPage = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 1;
const tidy = (pages: readonly unknown[]) => [...new Set(pages.filter(isPage))].sort((a, b) => a - b).slice(0, MAX_PAGES);

/** A stored list read back defensively: malformed lines are dropped, the newest first. */
export function readBookmarks(raw: unknown): Kept[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((e: Partial<Kept> | null): Kept[] => (e && typeof e.id === "string" && /^[0-9a-f]{32}$/.test(e.id) && Array.isArray(e.pages) && typeof e.at === "number" && Number.isFinite(e.at)
    ? [{ id: e.id, pages: tidy(e.pages), at: e.at }] : []))
    .filter((k) => k.pages.length).sort((a, b) => b.at - a.at).slice(0, MAX_PDFS);
}

/** Where one opened PDF's bookmarks are kept. */
export interface Shelf { kv: PlaceKv; workspace: string; account: string | undefined; id: string }

export async function bookmarksOf({ kv, workspace, account, id }: Shelf): Promise<number[]> {
  return readBookmarks(await kv.get(bookmarksKey(account), workspace)).find((k) => k.id === id)?.pages ?? [];
}

/** Put a page in or take it out, over what is kept now (another view may have changed it), and answer with the PDF's list. */
export async function setBookmark({ kv, workspace, account, id }: Shelf, page: number, on: boolean, now = Date.now()): Promise<number[]> {
  const key = bookmarksKey(account);
  for (let i = 0; i < TRIES; i++) {
    const cur = await kv.get(key, workspace), all = readBookmarks(cur);
    const was = all.find((k) => k.id === id)?.pages ?? [];
    if (was.includes(page) === on) return was;
    if (on && was.length >= MAX_PAGES) throw new Error(`This PDF has ${MAX_PAGES} bookmarks, which is the most it can keep.`);
    const pages = on ? tidy([...was, page]) : was.filter((p) => p !== page), rest = all.filter((k) => k.id !== id);
    const next = pages.length ? [{ id, pages, at: now }, ...rest].slice(0, MAX_PDFS) : rest;
    const swapped = kv.compareExchange ? await kv.compareExchange(key, cur ?? undefined, next, workspace) : undefined;
    if (swapped === undefined) await kv.set(key, next, workspace);
    if (swapped !== false) return pages;
  }
  throw new Error("The bookmarks changed in another window. Try again.");
}

const WORDS = /[\p{L}\p{N}]/u;
const LONGEST = 80;
/** What tells a page apart in the list: the heading that starts on it, else its first words, else nothing (a scan). */
export function bookmarkWords(page: number, outline: readonly OutlineItem[], model: ReadingModel | null): string {
  const text = outline.find((o) => o.page === page)?.title
    ?? model?.pages[page - 1]?.blocks.find((b) => b.text.trim().split(/\s+/).filter((w) => WORDS.test(w)).length > 2)?.text ?? "";
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > LONGEST ? `${line.slice(0, LONGEST).replace(/\s+\S*$/, "")}…` : line;
}
