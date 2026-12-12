// Bookmark import: the Netscape bookmark HTML that Safari, Chrome, Arc, Edge and Firefox all export.
//   <DT><H3 ...>Folder</H3>
//   <DL><p>
//     <DT><A HREF="https://..." ADD_DATE="1700000000">Title</A>
//   </DL><p>
// Pure: a small tag scanner, no DOM, so it runs anywhere and never executes or loads anything from the file.
import { addFolder, bookmarkUrlKey } from "./bookmarks";
import type { BookmarksState } from "./types";
import { hostOf, parseUrl } from "./url";

export interface ImportedBookmark {
  url: string; title: string; folder: string | null; addedAt?: number;
  /** Every folder it sits in in the file, outermost first, browser containers ("Bookmarks bar") included: what the preview shows. */
  path?: string[];
}
export interface BookmarkImport {
  /** Bookmarks to add, in file order, already de-duplicated and capped. */
  items: ImportedBookmark[];
  /** Folder names the items use, in first-seen order. */
  folders: string[];
  /** Links in the file, before anything was dropped. */
  found: number;
  skipped: { unsafe: number; duplicate: number; overCap: number };
  /** False when the file has no bookmark links at all (probably not a bookmarks export). */
  recognized: boolean;
}

export const IMPORT_MAX = 1000;
const MAX_INPUT = 8 * 1024 * 1024;
const MAX_TITLE = 300;
const MAX_FOLDER = 80;

/**
 * Folders that are a browser's own containers rather than ones the person made ("Bookmarks bar", "Other bookmarks").
 * Their contents keep the next folder down as their folder, or stay unfiled.
 */
const CONTAINERS = new Set([
  "bookmarks", "bookmarks bar", "bookmarks toolbar", "bookmarksbar", "bookmarks menu", "other bookmarks", "mobile bookmarks",
  "favorites", "favourites", "favorites bar", "favourites bar", "unsorted bookmarks", "imported", "menu",
]);
const CONTAINER_ATTRS = ["personal_toolbar_folder", "unfiled_bookmarks_folder"];
/** What the preview calls a folder the file gives no name. */
export const UNTITLED = "Untitled folder";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (k.startsWith("#x")) { const n = parseInt(k.slice(2), 16); return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ""; }
    if (k.startsWith("#")) { const n = parseInt(k.slice(1), 10); return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ""; }
    return ENTITIES[k] ?? m;
  });
}

const clean = (s: string, max: number) => decodeEntities(s.replace(/<[^>]*>/g, "")).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

function attrs(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([a-z_:][a-z0-9_:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) out[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  return out;
}

/** An http(s) address from a bookmark's HREF, normalised, or null for anything else (javascript:, data:, file:, place:, ...). */
export function safeBookmarkUrl(raw: string): string | null {
  // Browsers drop tabs and newlines anywhere in an address: drop them before deciding the scheme ("java\tscript:").
  const s = decodeEntities(raw).replace(/[\t\n\r]/g, "").trim();
  if (/[\x00-\x1f\x7f\s]/.test(s)) return null;
  if (!/^https?:\/\//i.test(s)) return null;
  const u = parseUrl(s);
  if (!u || (u.protocol !== "http:" && u.protocol !== "https:") || !u.host) return null;
  return u.href;
}

type Frame = { name: string; container: boolean } | null;

/** Read a bookmarks export. `existing` URLs are skipped (as duplicates); at most `max` bookmarks are returned. */
export function parseBookmarkHtml(html: string, opts: { existing?: Iterable<string>; max?: number } = {}): BookmarkImport {
  const max = Math.max(0, opts.max ?? IMPORT_MAX);
  const src = html.length > MAX_INPUT ? html.slice(0, MAX_INPUT) : html;
  const seen = new Set<string>();
  for (const u of opts.existing ?? []) seen.add(bookmarkUrlKey(u));
  const items: ImportedBookmark[] = [];
  const folders: string[] = [];
  const skipped = { unsafe: 0, duplicate: 0, overCap: 0 };
  let found = 0;

  const stack: Frame[] = [];
  let pending: Frame | undefined;
  const pathFor = (): string[] => stack.filter((f): f is NonNullable<Frame> => !!f).map((f) => f.name || UNTITLED);
  const folderFor = (): string | null => {
    const path = stack.filter((f): f is NonNullable<Frame> => !!f);
    let i = 0;
    while (i < path.length && path[i]!.container) i++;
    return path[i]?.name || null;
  };

  // A > closes a tag only outside its quoted attributes.
  const TAG = /<(\/?)(dl|h3|a)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = TAG.exec(src))) {
    const close = m[1] === "/";
    const tag = m[2]!.toLowerCase();
    if (tag === "dl") {
      if (close) stack.pop();
      else { stack.push(pending ?? null); pending = undefined; }
      continue;
    }
    if (close) continue;
    // The text runs to the matching close tag (or the next tag that starts an entry, for files that never close it).
    const end = new RegExp(`</${tag}\\s*>|<(?:dt|dl|/dl)\\b`, "i");
    const rest = src.slice(TAG.lastIndex);
    const e = end.exec(rest);
    const text = e ? rest.slice(0, e.index) : rest;
    if (e && e[0].startsWith("</")) TAG.lastIndex += e.index + e[0].length;
    else TAG.lastIndex += e ? e.index : rest.length;
    const at = attrs(m[3] ?? "");

    if (tag === "h3") {
      const name = clean(text, MAX_FOLDER);
      pending = { name, container: !name || CONTAINERS.has(name.toLowerCase()) || CONTAINER_ATTRS.some((k) => k in at) };
      continue;
    }

    // <A>
    pending = undefined;
    found++;
    const url = safeBookmarkUrl(at.href ?? "");
    if (!url) { skipped.unsafe++; continue; }
    const k = bookmarkUrlKey(url);
    if (seen.has(k)) { skipped.duplicate++; continue; }
    if (items.length >= max) { skipped.overCap++; continue; }
    seen.add(k);
    const folder = folderFor();
    if (folder && !folders.some((f) => f.toLowerCase() === folder.toLowerCase())) folders.push(folder);
    const added = Number(at.add_date);
    items.push({
      url,
      title: clean(text, MAX_TITLE) || hostOf(url) || url,
      folder: folder ? folders.find((f) => f.toLowerCase() === folder.toLowerCase())! : null,
      path: pathFor(),
      ...(Number.isFinite(added) && added > 0 ? { addedAt: added < 1e11 ? added * 1000 : Math.floor(added / 1000) } : {}),
    });
  }
  return { items, folders, found, skipped, recognized: found > 0 };
}

/**
 * Merge an import into the stored bookmarks: folders are matched by name (case-insensitive) or created, bookmarks already
 * stored are left as they are. Returns the new state and how many bookmarks and folders were added.
 */
export function mergeBookmarkImport(s: BookmarksState, imp: BookmarkImport, newId: (prefix: string) => string, now = Date.now()): { state: BookmarksState; added: number; foldersAdded: number; ids: string[]; folderIds: string[] } {
  let state = s;
  const before = state.folders.length;
  const folderId = new Map<string, string>();
  for (const name of imp.folders) {
    let f = state.folders.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!f) { state = addFolder(state, newId("f"), name); f = state.folders.find((x) => x.name.toLowerCase() === name.toLowerCase()); }
    if (f) folderId.set(name.toLowerCase(), f.id);
  }
  const have = new Set(state.items.map((b) => bookmarkUrlKey(b.url)));
  const add = [];
  for (const it of imp.items) {
    const k = bookmarkUrlKey(it.url);
    if (have.has(k)) continue;
    have.add(k);
    add.push({ id: newId("b"), url: it.url, title: it.title, folder: it.folder ? folderId.get(it.folder.toLowerCase()) ?? null : null, addedAt: it.addedAt ?? now });
  }
  if (!add.length) return { state: s, added: 0, foldersAdded: 0, ids: [], folderIds: [] };
  // Folders created for items that all turned out to be stored already would be empty: keep only the ones in use.
  const used = new Set(add.map((b) => b.folder).filter(Boolean));
  const folders = state.folders.filter((f, i) => i < before || used.has(f.id));
  return { state: { folders, items: [...state.items, ...add] }, added: add.length, foldersAdded: folders.length - before, ids: add.map((b) => b.id), folderIds: folders.slice(before).map((f) => f.id) };
}

/** What one import added, so it can be taken back (Moving day's undo for the bookmarks box). Ids only, never addresses. */
export interface ImportBatch { id: string; at: number; source: string; ids: string[]; folderIds: string[] }
export const IMPORT_BATCHES_MAX = 20;

/**
 * Take an import back: remove the bookmarks it added that are still stored, then the folders it created once they are empty.
 * A bookmark the person moved into one of their own folders since is still removed (it came from the import); a bookmark
 * they added by hand into an imported folder keeps that folder.
 */
export function undoBookmarkImport(s: BookmarksState, batch: Pick<ImportBatch, "ids" | "folderIds">): { state: BookmarksState; removed: number; foldersRemoved: number } {
  const ids = new Set(batch.ids);
  const items = s.items.filter((b) => !ids.has(b.id));
  const created = new Set(batch.folderIds);
  const inUse = new Set(items.map((b) => b.folder).filter(Boolean));
  const folders = s.folders.filter((f) => !created.has(f.id) || inUse.has(f.id));
  const removed = s.items.length - items.length, foldersRemoved = s.folders.length - folders.length;
  if (!removed && !foldersRemoved) return { state: s, removed: 0, foldersRemoved: 0 };
  return { state: { folders, items }, removed, foldersRemoved };
}

// ---------------------------------------------------------------- preview (flow ONB-18)

/** One folder of the file as the preview shows it: `count` new bookmarks directly in it, `total` with its subfolders. */
export interface ImportFolderNode { key: string; name: string; depth: number; count: number; total: number; children: ImportFolderNode[] }
/** The folder tree of an import, for ticking folders before anything is stored. `loose` counts new bookmarks in no folder. */
export interface ImportFolderTree { folders: ImportFolderNode[]; loose: number }

/** The key for bookmarks that sit in no folder at all (the preview's "Not in a folder" row). */
export const LOOSE_KEY = "";
const SEP = "\u001f";
const keyOf = (path: readonly string[]) => path.join(SEP);

/**
 * The folder tree of `imp` (parsed with no cap, so every new bookmark counts), in file order. Only folders holding at
 * least one new bookmark (here or below) appear; same-named sibling folders are one row, as the import merges them.
 */
export function importFolderTree(imp: Pick<BookmarkImport, "items">): ImportFolderTree {
  const roots: ImportFolderNode[] = [];
  const byKey = new Map<string, ImportFolderNode>();
  let loose = 0;
  for (const it of imp.items) {
    const path = it.path ?? (it.folder ? [it.folder] : []);
    if (!path.length) { loose++; continue; }
    let siblings = roots;
    for (let d = 0; d < path.length; d++) {
      const key = keyOf(path.slice(0, d + 1));
      let n = byKey.get(key);
      if (!n) { n = { key, name: path[d] ?? UNTITLED, depth: d, count: 0, total: 0, children: [] }; byKey.set(key, n); siblings.push(n); }
      n.total++;
      if (d === path.length - 1) n.count++;
      siblings = n.children;
    }
  }
  return { folders: roots, loose };
}

/** Every folder key of the tree, parents before children (the preview's rows, in order). */
export function flattenImportTree(nodes: readonly ImportFolderNode[]): ImportFolderNode[] {
  return nodes.flatMap((n) => [n, ...flattenImportTree(n.children)]);
}

/**
 * `imp` with only the ticked folders: a bookmark comes in when none of the folders it sits in is in `unticked` (so
 * unticking a folder leaves out everything inside it), and a bookmark in no folder when `LOOSE_KEY` is not unticked.
 * The cap applies to what is left, so leaving out a big folder makes room for the rest; `folders` is rebuilt to match.
 */
export function selectImport(imp: BookmarkImport, unticked: ReadonlySet<string>, max = IMPORT_MAX): BookmarkImport {
  const keep = imp.items.filter((it) => {
    const path = it.path ?? (it.folder ? [it.folder] : []);
    if (!path.length) return !unticked.has(LOOSE_KEY);
    for (let d = 1; d <= path.length; d++) if (unticked.has(keyOf(path.slice(0, d)))) return false;
    return true;
  });
  const items = keep.slice(0, Math.max(0, max));
  const folders: string[] = [];
  for (const { folder } of items) if (folder && !folders.some((f) => f.toLowerCase() === folder.toLowerCase())) folders.push(folder);
  return { ...imp, items, folders, skipped: { ...imp.skipped, overCap: keep.length - items.length } };
}
