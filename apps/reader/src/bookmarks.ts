// The person's own bookmarks in a PDF: pages to come back to, listed over the Contents. A PDF has as many as they like and
// needs no pin. Kept in the Reader's own storage on this device, in one list for each workspace and signed-in person, as
// page numbers under a fingerprint of the file's place or bytes: never its name, its title or its words, so the list says
// nothing of what was read, and no action or widget hands it out. What a row says is read from the open PDF.
import { UNREAD } from "./stored";
import type { OutlineItem } from "./reading/queries";
import type { ReadingModel } from "./reading/model";
import type { PlaceKv } from "./filePlace";

interface Kept { id: string; pages: number[]; at: number }

/** PDFs whose bookmarks are kept, and pages in one. One more is refused: nothing the person marked goes by itself. */
export const MAX_PDFS = 2000;
export const MAX_PAGES = 200;
const TRIES = 5;

export const bookmarksKey = (account: string | undefined): string => `mini.reader.bookmarks.v1:${encodeURIComponent(account ?? "")}`;

const isPage = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 1;
const tidy = (pages: readonly unknown[]) => [...new Set(pages.filter(isPage))].sort((a, b) => a - b).slice(0, MAX_PAGES);

const isLine = (e: Partial<Kept> | null): e is Kept => !!e && typeof e.id === "string" && /^[0-9a-f]{32}$/.test(e.id) && Array.isArray(e.pages) && typeof e.at === "number" && Number.isFinite(e.at);
/** A stored list read back defensively: malformed lines are dropped, the newest first. */
export function readBookmarks(raw: unknown): Kept[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isLine).map((e) => ({ id: e.id, pages: tidy(e.pages), at: e.at }))
    .filter((k) => k.pages.length).sort((a, b) => b.at - a.at).slice(0, MAX_PDFS);
}

/** Where one opened PDF's bookmarks are kept. */
export interface Shelf { kv: PlaceKv; workspace: string; account: string | undefined; id: string }

export async function bookmarksOf({ kv, workspace, account, id }: Shelf): Promise<number[]> {
  return readBookmarks(await kv.get(bookmarksKey(account), workspace)).find((k) => k.id === id)?.pages ?? [];
}

/** What one list becomes from what is kept now, over what another view kept meanwhile; null leaves it. */
async function change({ kv, workspace, account }: Omit<Shelf, "id">, fn: (all: readonly Kept[]) => Kept[] | null): Promise<void> {
  const key = bookmarksKey(account);
  for (let i = 0; i < TRIES; i++) {
    const cur = await kv.get(key, workspace), next = fn(readBookmarks(cur));
    if (!next) return;
    // What could not be read is not written over, and a line of it stays with the rest.
    if (cur !== undefined && cur !== null && !Array.isArray(cur)) throw new Error(UNREAD);
    const all: unknown[] = [...next.slice(0, MAX_PDFS), ...(Array.isArray(cur) ? cur : []).filter((e) => e !== null && !isLine(e))];
    const swapped = kv.compareExchange ? await kv.compareExchange(key, cur ?? undefined, all, workspace) : undefined;
    if (swapped === undefined) await kv.set(key, all, workspace);
    if (swapped !== false) return;
  }
  throw new Error("The bookmarks changed in another window. Try again.");
}

/** The same file is at another path now (home/): its bookmarks go there, beside any that are there. Answers how many came, and what takes them back. */
export async function moveBookmarks(shelf: Omit<Shelf, "id">, from: string, to: string, now = Date.now()): Promise<{ count: number; undo(): Promise<void> }> {
  let came: number[] = [], added: number[] = [];
  await change(shelf, (all) => {
    came = all.find((k) => k.id === from)?.pages ?? [];
    const here = all.find((k) => k.id === to)?.pages ?? [], pages = tidy([...here, ...came]);
    // More than one PDF keeps: they stay where they were.
    if (new Set([...here, ...came]).size > MAX_PAGES) came = [];
    added = came.filter((p) => !here.includes(p));
    return came.length ? [{ id: to, pages, at: now }, ...all.filter((k) => k.id !== from && k.id !== to)] : null;
  });
  return { count: came.length, undo: () => change(shelf, (all) => {
    const left = (all.find((k) => k.id === to)?.pages ?? []).filter((p) => !added.includes(p));
    return !came.length ? null : [{ id: from, pages: came, at: now }, ...(left.length ? [{ id: to, pages: left, at: now }] : []), ...all.filter((k) => k.id !== from && k.id !== to)];
  }) };
}

/** Put a page in or take it out, over what is kept now (another view may have changed it), and answer with the PDF's list. */
export async function setBookmark({ kv, workspace, account, id }: Shelf, page: number, on: boolean, now = Date.now()): Promise<number[]> {
  let pages: number[] = [];
  await change({ kv, workspace, account }, (all) => {
    pages = all.find((k) => k.id === id)?.pages ?? [];
    if (pages.includes(page) === on) return null;
    if (on && pages.length >= MAX_PAGES) throw new Error(`This PDF has ${MAX_PAGES} bookmarks, which is the most it can keep.`);
    if (on && !pages.length && all.length >= MAX_PDFS) throw new Error(`Bookmarks are kept in ${MAX_PDFS.toLocaleString("en")} PDFs, which is the most. Remove those of another PDF first.`);
    pages = on ? tidy([...pages, page]) : pages.filter((p) => p !== page);
    const rest = all.filter((k) => k.id !== id);
    return pages.length ? [{ id, pages, at: now }, ...rest] : rest;
  });
  return pages;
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
