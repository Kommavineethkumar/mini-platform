// Bookmark import: the Netscape bookmark HTML that Safari, Chrome, Arc, Edge and Firefox all export, plus the two JSON
// files people can pick from a profile (Chrome's `Bookmarks`, Firefox's `.json` backup).
//   <DT><H3 ...>Folder</H3>
//   <DL><p>
//     <DT><A HREF="https://..." ADD_DATE="1700000000">Title</A>
//   </DL><p>
// Pure: a small tag scanner and JSON.parse, no DOM, so it runs anywhere and never executes or loads anything from the file.
import { addFolder, bookmarkUrlKey } from "./bookmarks";
import { savedPages } from "./savedPages";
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
export const isBrowserFolder = (name: string): boolean => CONTAINERS.has(name.trim().toLowerCase());
/** Written by Mini's own export on a folder that the person gave a browser's name ("Favorites"), so it comes back as theirs. Other browsers pass over it. */
export const OWN_FOLDER = "MINI_FOLDER";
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

const clean = (s: string, max: number) => decodeEntities(s.replace(/<[^>]*>/g, "")).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trimEnd();

function attrs(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([a-z_:][a-z0-9_:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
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

/** What the HTML and JSON readers share: counting, address checks, de-duplication, the cap and the folder names. */
function collector(opts: { existing?: Iterable<string>; max?: number }) {
  const max = Math.max(0, opts.max ?? IMPORT_MAX);
  const seen = new Set<string>();
  for (const u of opts.existing ?? []) seen.add(bookmarkUrlKey(u));
  const items: ImportedBookmark[] = [];
  const folders: string[] = [];
  const skipped = { unsafe: 0, duplicate: 0, overCap: 0 };
  let found = 0;
  return {
    /** One link of the file. `title` is already clean; `folder` is the first folder that is not a browser container. */
    add(href: string, title: string, folder: string | null, path: string[], addedAt?: number): void {
      found++;
      const url = safeBookmarkUrl(href);
      if (!url) { skipped.unsafe++; return; }
      const k = bookmarkUrlKey(url);
      if (seen.has(k)) { skipped.duplicate++; return; }
      if (items.length >= max) { skipped.overCap++; return; }
      seen.add(k);
      if (folder && !folders.some((f) => f.toLowerCase() === folder.toLowerCase())) folders.push(folder);
      items.push({
        url,
        title: title || hostOf(url) || url,
        folder: folder ? (folders.find((f) => f.toLowerCase() === folder.toLowerCase()) ?? folder) : null,
        path,
        ...(addedAt !== undefined && Number.isFinite(addedAt) && addedAt > 0 ? { addedAt } : {}),
      });
    },
    done(): BookmarkImport { return { items, folders, found, skipped, recognized: found > 0 }; },
  };
}

/** `marked`: the file itself says that this is one of the browser's own folders, so the folders in it are the person's, whatever their names. */
type Frame = { name: string; container: boolean; marked?: boolean } | null;

/** Read a bookmarks export. `existing` URLs are skipped (as duplicates); at most `max` bookmarks are returned. */
export function parseBookmarkHtml(html: string, opts: { existing?: Iterable<string>; max?: number } = {}): BookmarkImport {
  // Browsers write each site's icon into the file as text, often most of its size: without them a long list fits whole.
  const src = (html.length > MAX_INPUT ? html.replace(/\sicon="data:[^"]*"/gi, "") : html).slice(0, MAX_INPUT);
  const out = collector(opts);

  const stack: Frame[] = [];
  let pending: Frame | undefined;
  const pathFor = (): string[] => stack.filter((f): f is NonNullable<Frame> => !!f).map((f) => f.name || UNTITLED);
  const folderFor = (): string | null => {
    const path = stack.filter((f): f is NonNullable<Frame> => !!f);
    let i = 0;
    while (i < path.length && path[i].container) i++;
    return path[i]?.name || null;
  };

  // A > closes a tag only outside its quoted attributes.
  const TAG = /<(\/?)(dl|h3|a)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = TAG.exec(src))) {
    const close = m[1] === "/";
    const tag = m[2].toLowerCase();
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
    if (e?.[0].startsWith("</")) TAG.lastIndex += e.index + e[0].length;
    else TAG.lastIndex += e ? e.index : rest.length;
    const at = attrs(m[3] ?? "");

    if (tag === "h3") {
      const name = clean(text, MAX_FOLDER);
      const marked = CONTAINER_ATTRS.some((k) => k in at);
      const own = OWN_FOLDER.toLowerCase() in at || stack.some((f) => f?.marked);
      pending = { name, container: marked || !name || (!own && isBrowserFolder(name)), marked };
      continue;
    }

    // <A>
    pending = undefined;
    const added = Number(at.add_date);
    out.add(at.href ?? "", clean(text, MAX_TITLE), folderFor(), pathFor(), added > 0 ? (added < 1e11 ? added * 1000 : Math.floor(added / 1000)) : undefined);
  }
  return out.done();
}

// ---------------------------------------------------------------- JSON files (Chrome `Bookmarks`, Firefox backup)

const MAX_DEPTH = 64;
/** Chrome stores times as microseconds since 1601-01-01; Firefox as microseconds since 1970. Both come back as ms since 1970. */
const CHROME_EPOCH_MS = 11644473600000;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const micros = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

const empty = (): BookmarkImport => ({ items: [], folders: [], found: 0, skipped: { unsafe: 0, duplicate: 0, overCap: 0 }, recognized: false });

/** Walk a Chrome or Firefox bookmark tree in file order. `top` nodes are the browser's own containers. */
function walkTree(root: unknown[], kind: "chrome" | "firefox", out: ReturnType<typeof collector>): void {
  const stack: { name: string; container: boolean }[] = [];
  const pathFor = () => stack.map((f) => f.name || UNTITLED);
  const folderFor = (): string | null => {
    let i = 0;
    while (i < stack.length && stack[i]?.container) i++;
    return stack[i]?.name || null;
  };
  const visit = (node: unknown, top: boolean): void => {
    if (!isObj(node) || stack.length >= MAX_DEPTH) return;
    const label = str(kind === "chrome" ? node.name : node.title);
    if (kind === "chrome") {
      if (node.type === "url") {
        const t = micros(node.date_added);
        out.add(str(node.url), clean(label, MAX_TITLE), folderFor(), pathFor(), t === undefined ? undefined : Math.floor(t / 1000) - CHROME_EPOCH_MS);
        return;
      }
      if (node.type !== "folder" || !Array.isArray(node.children)) return;
    } else {
      if (node.type === "text/x-moz-place") {
        const t = micros(node.dateAdded);
        out.add(str(node.uri), clean(label, MAX_TITLE), folderFor(), pathFor(), t === undefined ? undefined : Math.floor(t / 1000));
        return;
      }
      // Separators, and the tag folder (every tagged page repeats there), hold no bookmarks of their own.
      if (node.type !== "text/x-moz-place-container" || node.root === "tagsFolder" || !Array.isArray(node.children)) return;
    }
    const name = clean(label, MAX_FOLDER);
    stack.push({ name, container: top || !name });
    for (const child of node.children) visit(child, false);
    stack.pop();
  };
  for (const node of root) visit(node, true);
}

function fromJson(value: unknown, opts: { existing?: Iterable<string>; max?: number }): BookmarkImport {
  if (!isObj(value)) return empty();
  const out = collector(opts);
  if (isObj(value.roots)) {
    // Chrome, Edge, Arc, Brave: { roots: { bookmark_bar, other, synced } }.
    walkTree(Object.values(value.roots), "chrome", out);
  } else if (Array.isArray(value.children) && (value.root === "placesRoot" || value.type === "text/x-moz-place-container")) {
    // Firefox backup: the places root holds the menu, toolbar, unfiled and mobile folders.
    walkTree(value.children, "firefox", out);
  } else return empty();
  return out.done();
}

/**
 * Read Chrome's `Bookmarks` file (or Edge, Arc, Brave) or a Firefox `.json` backup. Same rules as the HTML reader: only
 * http(s) links, duplicates and addresses in `existing` skipped, `max` kept. Text that is not one of those shapes, or is
 * too big to read whole, comes back as not recognised; this never throws.
 */
export function parseBookmarkJson(text: string, opts: { existing?: Iterable<string>; max?: number } = {}): BookmarkImport {
  if (text.length > MAX_INPUT) return empty();
  let value: unknown;
  try { value = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { return empty(); }
  return fromJson(value, opts);
}

/** Read a bookmarks file of either kind: text that starts with `{` and parses as JSON is read as JSON, anything else as HTML. */
export function parseBookmarkFile(text: string, opts: { existing?: Iterable<string>; max?: number } = {}): BookmarkImport {
  if (/^\uFEFF?\s*\{/.test(text.slice(0, 16))) {
    if (text.length > MAX_INPUT) return empty();
    try { return fromJson(JSON.parse(text.replace(/^\uFEFF/, "")), opts); } catch { /* not JSON after all: try it as a web page below */ }
  }
  // Pocket's, Instapaper's and Readwise's lists of saved pages (savedPages.ts).
  const saved = text.length > MAX_INPUT ? null : savedPages(text);
  if (saved) {
    const out = collector(opts);
    for (const p of saved) out.add(p.url, clean(p.title, MAX_TITLE), clean(p.folder, MAX_FOLDER), [clean(p.folder, MAX_FOLDER)], p.at);
    return out.done();
  }
  return parseBookmarkHtml(text, opts);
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
