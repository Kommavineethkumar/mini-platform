import type { Bookmark, BookmarksState } from "./types";
import { urlKey } from "./url";

export const emptyBookmarks = (): BookmarksState => ({ folders: [], items: [] });

export const findBookmark = (s: BookmarksState, url: string) => s.items.find((b) => urlKey(b.url) === urlKey(url));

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
