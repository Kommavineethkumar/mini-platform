import { sayDate, SHORT_MONTHS } from "@mini/sdk/days";
import type { Bookmark, BookmarkFolder, BookmarksState } from "./types";
import { hostOf, parseUrl } from "./url";

export const emptyBookmarks = (): BookmarksState => ({ folders: [], items: [] });

// Lookup table for fast ASCII URL path/query/hash safety (matches core/url.ts fastParseHttpUrl).
const BK_URL_SAFE = new Uint8Array(128);
for (let c = 0x21; c <= 0x7e; c++) BK_URL_SAFE[c] = 1;
for (const bad of [34 /* " */, 60 /* < */, 62 /* > */, 92 /* \ */, 94 /* ^ */, 96 /* ` */, 123 /* { */, 124 /* | */, 125 /* } */]) {
  BK_URL_SAFE[bad] = 0;
}
BK_URL_SAFE[39 /* ' */] = 2;

const BK_NATIVE_URL = (globalThis as { URL?: typeof URL }).URL;

/**
 * Zero-object fast path for canonical lowercase ASCII http(s) URLs matching `fastParseHttpUrl`.
 * Returns `null` for any URL needing WHATWG normalization, uppercase hosts, ports, dot-segments, or non-ASCII.
 */
function fastBookmarkUrlKey(raw: string): string | null {
  const len = raw.length;
  if (len < 11 || len > 2048 || (globalThis as { URL?: typeof URL }).URL !== BK_NATIVE_URL) return null;
  let i: number;
  if (raw.charCodeAt(0) === 104 && raw.charCodeAt(1) === 116 && raw.charCodeAt(2) === 116 && raw.charCodeAt(3) === 112) {
    if (raw.charCodeAt(4) === 115 && raw.charCodeAt(5) === 58 && raw.charCodeAt(6) === 47 && raw.charCodeAt(7) === 47) {
      i = 8;
    } else if (raw.charCodeAt(4) === 58 && raw.charCodeAt(5) === 47 && raw.charCodeAt(6) === 47) {
      i = 7;
    } else {
      return null;
    }
  } else {
    return null;
  }

  const hostStart = i;
  let lastDot = -1;
  let prevDot = true;
  while (i < len) {
    const c = raw.charCodeAt(i);
    if (c === 47 || c === 63 || c === 35) break;
    if ((c >= 97 && c <= 122) || (c >= 48 && c <= 57)) {
      prevDot = false;
    } else if (c === 46) {
      if (prevDot) return null;
      lastDot = i;
      prevDot = true;
    } else if (c === 45) {
      if (prevDot) return null;
    } else {
      return null;
    }
    i++;
  }
  const hostEnd = i;
  if (lastDot <= hostStart || prevDot || raw.charCodeAt(hostEnd - 1) === 45) return null;
  const tldLen = hostEnd - lastDot - 1;
  if (tldLen < 2 || tldLen > 24) return null;
  for (let k = lastDot + 1; k < hostEnd; k++) {
    const c = raw.charCodeAt(k);
    if (c < 97 || c > 122) return null;
  }

  let hasPath = false;
  if (i < len && raw.charCodeAt(i) === 47) {
    hasPath = true;
    let prevSlash = true;
    i++;
    while (i < len) {
      const c = raw.charCodeAt(i);
      if (c === 63 || c === 35) break;
      if (c >= 128 || BK_URL_SAFE[c] === 0) return null;
      if (prevSlash && c === 46) return null;
      prevSlash = c === 47;
      i++;
    }
  }
  const pathEnd = i;

  if (i < len && raw.charCodeAt(i) === 63) {
    i++;
    if (i === len || raw.charCodeAt(i) === 35) return null;
    while (i < len) {
      const c = raw.charCodeAt(i);
      if (c === 35) break;
      if (c >= 128 || BK_URL_SAFE[c] !== 1) return null;
      i++;
    }
  }

  let fragEnd = len;
  if (i < len && raw.charCodeAt(i) === 35) {
    const hashStart = i;
    i++;
    while (i < len) {
      const c = raw.charCodeAt(i);
      if (c >= 128 || BK_URL_SAFE[c] === 0) return null;
      i++;
    }
    if (hashStart === len - 1) fragEnd = hashStart;
  }

  const keyStart =
    hostEnd - hostStart >= 4 &&
    raw.charCodeAt(hostStart) === 119 &&
    raw.charCodeAt(hostStart + 1) === 119 &&
    raw.charCodeAt(hostStart + 2) === 119 &&
    raw.charCodeAt(hostStart + 3) === 46
      ? hostStart + 4
      : hostStart;
  const trimSlash = hasPath && raw.charCodeAt(pathEnd - 1) === 47;
  if (!trimSlash) return raw.slice(keyStart, fragEnd);
  if (pathEnd === fragEnd) return raw.slice(keyStart, pathEnd - 1);
  return raw.slice(keyStart, pathEnd - 1) + raw.slice(pathEnd, fragEnd);
}

/** Hosts ignore case; path, query and fragment identify the bookmark's specific destination. */
export function bookmarkUrlKey(url: string): string {
  const fast = fastBookmarkUrlKey(url);
  if (fast !== null) return fast;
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

const TOAST_NAME_MAX = 28;

/** The toast shown once a bookmark is saved, e.g. `Bookmarked “Ferry timetable” in Travel`. */
export function bookmarkedToast(title: string, folderName: string | null): string {
  const name = title.length > TOAST_NAME_MAX ? `${title.slice(0, TOAST_NAME_MAX)}…` : title;
  return folderName ? `Bookmarked “${name}” in ${folderName}` : `Bookmarked “${name}”`;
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

/** The folder with this name, made (as `id`) when there is none: a name that is taken means that folder, whatever its capitals. */
export function folderNamed(s: BookmarksState, id: string, name: string): { state: BookmarksState; folder: string } {
  const n = name.trim().toLowerCase();
  const own = s.folders.find((f) => f.name.trim().toLowerCase() === n);
  return own ? { state: s, folder: own.id } : { state: addFolder(s, id, name), folder: id };
}

export const removeFolder = (s: BookmarksState, id: string): BookmarksState => ({
  folders: s.folders.filter((f) => f.id !== id),
  items: s.items.map((b) => (b.folder === id ? { ...b, folder: null } : b)),
});

/** A deleted folder as it was: the folder, its place among the folders, and the bookmarks that were filed in it. */
export interface FolderReceipt { folder: BookmarkFolder; index: number; ids: readonly string[] }

/**
 * Put a deleted folder back (Undo) at the place it left, with the bookmarks that were in it. A bookmark filed somewhere else since
 * stays there. Nothing changes when another folder has taken the name in the meantime.
 */
export function restoreFolder(s: BookmarksState, r: FolderReceipt): BookmarksState {
  if (s.folders.some((f) => f.id === r.folder.id || f.name.toLowerCase() === r.folder.name.toLowerCase())) return s;
  const at = Math.max(0, Math.min(r.index, s.folders.length));
  const back = new Set(r.ids);
  return {
    folders: [...s.folders.slice(0, at), r.folder, ...s.folders.slice(at)],
    items: s.items.map((b) => (b.folder === null && back.has(b.id) ? { ...b, folder: r.folder.id } : b)),
  };
}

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

/** Whether another bookmark than `id` already has this address. */
export const bookmarkAddressTaken = (s: BookmarksState, id: string, url: string): boolean => {
  const key = bookmarkUrlKey(url);
  const first = indexOfBookmarks(s.items).get(key);
  if (!first) return false;
  if (first.id !== id) return true;
  return s.items.some((x) => x.id !== id && bookmarkUrlKey(x.url) === key);
};

/** A saved bookmark after its sheet: its name (blank keeps the old one), its folder and, when given, its address. The rest of it stays. */
export const editBookmark = (s: BookmarksState, id: string, to: { title: string; folder: string | null; url?: string }): BookmarksState => ({
  ...s, items: s.items.map((x) => (x.id === id ? { ...x, title: to.title || x.title, folder: to.folder, url: to.url ?? x.url } : x)),
});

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

// ---------------------------------------------------------------- "Bookmark all tabs" / "Bookmark this group"

/** The most pages one press saves, so one press cannot grow the stored list without bound. */
export const BOOKMARK_TABS_MAX = 200;
/** The longest folder name (a longer one is cut), and the longest title kept for a page. */
export const FOLDER_NAME_MAX = 80;
const TITLE_MAX = 300;


/** A group's own name, or "Open tabs, 16 Dec 2026" (English month names, in the order used where the person is). */
export function defaultFolderName(groupName: string | undefined, now: Date): string {
  const own = groupName?.trim();
  return own || `Open tabs, ${sayDate(now.getDate(), SHORT_MONTHS[now.getMonth()] ?? "", now.getFullYear())}`;
}

/** A folder name no other folder has (`addFolder` quietly refuses a repeat): the name, or "Name (2)", "Name (3)". Cut to the limit first. */
export function uniqueFolderName(s: BookmarksState, wanted: string): string {
  const base = wanted.trim().slice(0, FOLDER_NAME_MAX).trim() || "Open tabs";
  const taken = new Set(s.folders.map((f) => f.name.trim().toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const name = `${base.slice(0, FOLDER_NAME_MAX - suffix.length).trimEnd()}${suffix}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

export interface TabBookmarkPlan {
  state: BookmarksState;
  /** The new bookmarks' ids, for Remove folder. */
  ids: string[];
  /** Pages saved now. */
  added: number;
  /** Pages that were already bookmarked: left where they are, not moved. */
  alreadyHad: number;
  /** Pages left out for the cap. */
  left: number;
}

/**
 * Save pages into one new folder in a single step. A page that is already bookmarked is skipped (`addBookmark` would move it
 * into the new folder). With nothing to save, no folder is made and `state` is the same object.
 */
export function planTabBookmarks(
  s: BookmarksState,
  pages: ReadonlyArray<{ url: string; title: string }>,
  o: { folderName: string; folderId: string; newId: () => string; at: number; private?: boolean },
): TabBookmarkPlan {
  const existing = indexOfBookmarks(s.items);
  const seen = new Set<string>();
  const fresh: Array<{ url: string; title: string }> = [];
  let alreadyHad = 0;
  for (const p of pages) {
    const key = bookmarkUrlKey(p.url);
    if (seen.has(key)) continue;
    seen.add(key);
    if (existing.has(key)) alreadyHad++;
    else fresh.push(p);
  }
  const take = fresh.slice(0, BOOKMARK_TABS_MAX);
  const left = fresh.length - take.length;
  if (!take.length) return { state: s, ids: [], added: 0, alreadyHad, left };
  const name = uniqueFolderName(s, o.folderName);
  const items: Bookmark[] = take.map((p) => ({
    id: o.newId(), url: p.url, title: p.title.trim().slice(0, TITLE_MAX) || p.url, folder: o.folderId, addedAt: o.at, ...(o.private ? { private: true as const } : {}),
  }));
  return { state: { folders: [...s.folders, { id: o.folderId, name }], items: [...s.items, ...items] }, ids: items.map((b) => b.id), added: items.length, alreadyHad, left };
}

/** "Remove folder": takes back what the press saved. The folder goes only if nothing else has been put in it since. */
export function undoTabBookmarks(s: BookmarksState, saved: { folderId: string; ids: readonly string[] }): BookmarksState {
  const drop = new Set(saved.ids);
  const items = s.items.filter((b) => !drop.has(b.id));
  const keepFolder = items.some((b) => b.folder === saved.folderId);
  const folders = keepFolder ? s.folders : s.folders.filter((f) => f.id !== saved.folderId);
  if (items.length === s.items.length && folders.length === s.folders.length) return s;
  return { folders, items };
}

/** Bookmarks taken out together, each with the place it had, in list order. */
export interface TakenBookmark { item: Bookmark; index: number }

/** Take several bookmarks out at once. The receipt holds the ones that were still there. */
export function takeBookmarks(s: BookmarksState, ids: ReadonlySet<string>): { state: BookmarksState; taken: TakenBookmark[] } {
  const taken = s.items.flatMap((item, index) => (ids.has(item.id) ? [{ item, index }] : []));
  return { state: taken.length ? { ...s, items: s.items.filter((b) => !ids.has(b.id)) } : s, taken };
}

/** Put them back (Undo). First place first, so each lands where it was; one saved again since is left as it is. */
export function putBookmarksBack(s: BookmarksState, taken: readonly TakenBookmark[]): BookmarksState {
  // One pass over the list: thousands can come back at once.
  const ids = new Set(s.items.map((b) => b.id)), urls = new Set(s.items.map((b) => bookmarkUrlKey(b.url)));
  const folders = new Set(s.folders.map((f) => f.id));
  const items: Bookmark[] = [];
  let next = 0;
  for (const { item, index } of taken) {
    const key = bookmarkUrlKey(item.url);
    if (ids.has(item.id) || urls.has(key)) continue;
    ids.add(item.id); urls.add(key);
    while (items.length < index && next < s.items.length) items.push(s.items[next++] as Bookmark);
    items.push({ ...item, folder: item.folder !== null && folders.has(item.folder) ? item.folder : null });
  }
  return items.length ? { ...s, items: [...items, ...s.items.slice(next)] } : s;
}

/** Where bookmarks filed together came from: each one's id and the folder it was in. */
export interface FiledBookmark { id: string; from: string | null }

/** File several bookmarks in one folder (null: Unfiled). Nothing changes when that folder is gone. */
export function fileBookmarks(s: BookmarksState, ids: ReadonlySet<string>, folder: string | null): { state: BookmarksState; filed: FiledBookmark[] } {
  if (folder !== null && !s.folders.some((f) => f.id === folder)) return { state: s, filed: [] };
  const filed = s.items.flatMap((b) => (ids.has(b.id) && b.folder !== folder ? [{ id: b.id, from: b.folder }] : []));
  const moving = new Set(filed.map((f) => f.id));
  return { state: filed.length ? { ...s, items: s.items.map((b) => (moving.has(b.id) ? { ...b, folder } : b)) } : s, filed };
}

/** File them back (Undo). One moved again since stays where it is; a folder deleted since leaves its bookmark Unfiled. */
export function fileBookmarksBack(s: BookmarksState, filed: readonly FiledBookmark[], movedTo: string | null): BookmarksState {
  const from = new Map(filed.map((f) => [f.id, f.from]));
  const known = new Set(s.folders.map((f) => f.id));
  return { ...s, items: s.items.map((b) => {
    const back = from.get(b.id);
    if (back === undefined || b.folder !== movedTo) return b;
    return { ...b, folder: back !== null && known.has(back) ? back : null };
  }) };
}
