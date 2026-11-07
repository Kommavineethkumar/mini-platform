import type { Bookmark, BookmarksState } from "./types";
import { urlKey } from "./url";

export const emptyBookmarks = (): BookmarksState => ({ folders: [], items: [] });

export const findBookmark = (s: BookmarksState, url: string) => s.items.find((b) => urlKey(b.url) === urlKey(url));

export function addBookmark(s: BookmarksState, b: { id: string; url: string; title: string; folder?: string | null; at: number }): BookmarksState {
  const existing = findBookmark(s, b.url);
  if (existing) {
    return { ...s, items: s.items.map((x) => (x.id === existing.id ? { ...x, title: b.title || x.title, folder: b.folder === undefined ? x.folder : b.folder } : x)) };
  }
  const item: Bookmark = { id: b.id, url: b.url, title: b.title || b.url, folder: b.folder ?? null, addedAt: b.at };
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
