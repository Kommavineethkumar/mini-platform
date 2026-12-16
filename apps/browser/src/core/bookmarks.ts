import type { Bookmark, BookmarksState } from "./types";
import { hostOf, parseUrl } from "./url";

export const emptyBookmarks = (): BookmarksState => ({ folders: [], items: [] });

/** Hosts ignore case; path, query and fragment identify the bookmark's specific destination. */
export function bookmarkUrlKey(url: string): string {
  const u = parseUrl(url);
  if (!u) return url.toLowerCase();
  const hash = u.href.indexOf("#");
  const fragment = hash >= 0 && hash < u.href.length - 1 ? u.href.slice(hash) : "";
  const lowHost = u.host.toLowerCase();
  const host = lowHost.startsWith("www.") ? lowHost.slice(4) : lowHost;
  const path = u.pathname.endsWith("/") ? u.pathname.slice(0, -1) : u.pathname;
  return host + path + u.search + fragment;
}

const bookmarkIndexCache = new WeakMap<readonly Bookmark[], Map<string, Bookmark>>();

function indexOfBookmarks(items: readonly Bookmark[]): Map<string, Bookmark> {
  let map = bookmarkIndexCache.get(items);
  if (!map) {
    map = new Map<string, Bookmark>();
    for (const b of items) {
      const k = bookmarkUrlKey(b.url);
      if (!map.has(k)) map.set(k, b);
    }
    bookmarkIndexCache.set(items, map);
  }
  return map;
}

export const findBookmark = (s: BookmarksState, url: string) => {
  return indexOfBookmarks(s.items).get(bookmarkUrlKey(url));
};

/**
 * Save a bookmark, or update the one already saved for the address. `private` says it was saved from a private tab: a new
 * bookmark is marked (`Bookmark.private`); an existing one is not changed either way (the mark never comes off by saving).
 */
export function addBookmark(s: BookmarksState, b: { id: string; url: string; title: string; folder?: string | null; at: number; private?: boolean }): BookmarksState {
  const existing = findBookmark(s, b.url);
  if (existing) {
    return { ...s, items: s.items.map((x) => (x.id === existing.id ? { ...x, title: b.title || x.title, folder: b.folder === undefined ? x.folder : b.folder } : x)) };
  }
  const item: Bookmark = { id: b.id, url: b.url, title: b.title || b.url, folder: b.folder ?? null, addedAt: b.at, ...(b.private ? { private: true as const } : {}) };
  return { ...s, items: [...s.items, item] };
}

export const removeBookmark = (s: BookmarksState, id: string): BookmarksState => ({ ...s, items: s.items.filter((b) => b.id !== id) });

/**
 * Put a removed bookmark back (Undo), at the place in the list it left (`index`, clamped). Nothing changes when the page is
 * saved again in the meantime, so Undo never makes a second copy. A folder deleted since files it as Unfiled.
 */
export function restoreBookmark(s: BookmarksState, item: Bookmark, index: number): BookmarksState {
  if (s.items.some((b) => b.id === item.id) || findBookmark(s, item.url)) return s;
  const folder = item.folder !== null && s.folders.some((f) => f.id === item.folder) ? item.folder : null;
  const at = Math.max(0, Math.min(index, s.items.length));
  return { ...s, items: [...s.items.slice(0, at), { ...item, folder }, ...s.items.slice(at)] };
}

export function addFolder(s: BookmarksState, id: string, name: string): BookmarksState {
  const n = name.trim();
  if (!n || s.folders.some((f) => f.name.toLowerCase() === n.toLowerCase())) return s;
  return { ...s, folders: [...s.folders, { id, name: n }] };
}

export const removeFolder = (s: BookmarksState, id: string): BookmarksState => ({
  folders: s.folders.filter((f) => f.id !== id),
  items: s.items.map((b) => (b.folder === id ? { ...b, folder: null } : b)),
});

export const moveBookmark = (s: BookmarksState, id: string, folder: string | null): BookmarksState => ({
  ...s, items: s.items.map((b) => (b.id === id ? { ...b, folder } : b)),
});

/** BRW-17: a bookmark's new name (blank keeps the old one). */
export function renameBookmark(s: BookmarksState, id: string, title: string): BookmarksState {
  const t = title.trim();
  const b = s.items.find((x) => x.id === id);
  if (!t || !b || b.title === t) return s;
  return { ...s, items: s.items.map((x) => (x.id === id ? { ...x, title: t } : x)) };
}

/** BRW-17: a folder's new name; refused (the state unchanged) when blank or another folder already has it. */
export function renameFolder(s: BookmarksState, id: string, name: string): BookmarksState {
  const n = name.trim();
  const f = s.folders.find((x) => x.id === id);
  if (!n || !f || f.name === n || s.folders.some((x) => x.id !== id && x.name.toLowerCase() === n.toLowerCase())) return s;
  return { ...s, folders: s.folders.map((x) => (x.id === id ? { ...x, name: n } : x)) };
}

/** How the Bookmarks page orders its rows. Display only: the stored order never changes. "saved" is the order kept (oldest first). */
export type BookmarkOrder = "saved" | "newest" | "title";

/** A stored order choice, read back; anything unknown is the order kept. */
export const readBookmarkOrder = (raw: unknown): BookmarkOrder => (raw === "newest" || raw === "title" ? raw : "saved");

const titleCollator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/**
 * The bookmarks in the chosen order, ties kept in the order saved. Pure: the input is never changed, and "saved" gives back the
 * same array. A bookmark without a title sorts by its site's host.
 */
export function sortBookmarks<T extends Bookmark>(items: readonly T[], order: BookmarkOrder): readonly T[] {
  if (order === "saved" || items.length < 2) return items;
  const rows = items.map((b, i) => ({ b, i, key: order === "title" ? (b.title.trim() || hostOf(b.url) || b.url) : "" }));
  rows.sort(order === "newest"
    ? (x, y) => (y.b.addedAt - x.b.addedAt) || (x.i - y.i)
    : (x, y) => titleCollator.compare(x.key, y.key) || (x.i - y.i));
  return rows.map((r) => r.b);
}

/** "Open all" opens at most this many bookmarks at once; a bigger folder asks first. */
export const OPEN_ALL_CAP = 20;

/** The addresses saved in one folder, in the order kept, each page once (the same page saved twice opens one tab). */
export function folderUrls(s: BookmarksState, folderId: string): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const b of s.items) {
    if (b.folder !== folderId) continue;
    const key = bookmarkUrlKey(b.url);
    if (seen.has(key)) continue;
    seen.add(key);
    urls.push(b.url);
  }
  return urls;
}
