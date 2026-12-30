// The library, the rules: every PDF the person has read or put aside to read, with where they are in it, what they said of it (to read,
// reading, finished) and the collections they made. The Reader's own records (core.ts DocRecord) say the page reached; what is kept
// here is only what the person said, so nothing has to be filled in for a PDF to be on its shelf. Pure: no DOM, no host.
import { isFinished } from "../continueWidget";
import type { DocRecord } from "../core";
import type { PlacesKv } from "../place";
import { basename, requirePdfPath } from "../policy";
import { readWhen } from "../readWhen";
import { mustRead, Said } from "../stored";

export type Status = "next" | "reading" | "done";
export const STATUSES: readonly Status[] = ["reading", "next", "done"];
export const STATUS_WORD: Record<Status, string> = { next: "To read", reading: "Reading", done: "Finished" };

/** What the person said of one PDF, and since when it is in the library. */
export interface Item { path: string; added: number; /** For one that was never opened: nothing else knows what it is called. */ title?: string; status?: Status; /** When they said so. */ at?: number; /** The page it was at then. */ from?: number }
export const HUES = ["blue", "green", "amber", "rose", "violet"] as const;
export type CollectionHue = (typeof HUES)[number];
export interface Collection { id: string; name: string; hue: CollectionHue; paths: string[] }
export interface Library { items: Item[]; collections: Collection[] }
export const EMPTY_LIBRARY: Library = { items: [], collections: [] };

export const MAX_ITEMS = 1000, MAX_COLLECTIONS = 60, MAX_NAME = 60;
export const libraryKey = (workspace: string): string => `mini.reader.library.v1:${encodeURIComponent(workspace)}`;

const pdfPath = (v: unknown): string => { try { return typeof v === "string" && requirePdfPath(v) === v ? v : ""; } catch { return ""; } };
const time = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
export const cleanName = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) : "");
const isStatus = (v: unknown): v is Status => STATUSES.includes(v as Status);

/** What was stored, each entry checked on its own: a bad one is left out, never the lot. */
export function readLibrary(raw: unknown): Library {
  const r = raw as { v?: unknown; items?: unknown; collections?: unknown } | null | undefined;
  if (!r || typeof r !== "object" || r.v !== 1) return EMPTY_LIBRARY;
  const seen = new Set<string>(), ids = new Set<string>();
  const items = (Array.isArray(r.items) ? r.items : []).flatMap((i: Partial<Item> | null): Item[] => {
    const path = pdfPath(i?.path);
    if (!path || seen.has(path)) return [];
    seen.add(path);
    const title = typeof i?.title === "string" ? i.title.trim().slice(0, 160) : "";
    return [{ path, added: time(i?.added), ...(title ? { title } : {}), ...(isStatus(i?.status) ? { status: i.status, at: time(i.at), ...(Number.isSafeInteger(i.from) ? { from: i.from } : {}) } : {}) }];
  });
  const collections = (Array.isArray(r.collections) ? r.collections : []).flatMap((c: Partial<Collection> | null): Collection[] => {
    const name = cleanName(c?.name), id = typeof c?.id === "string" ? c.id.slice(0, 40) : "";
    if (!name || !id || ids.has(id)) return [];
    ids.add(id);
    const hue = HUES.includes(c?.hue as CollectionHue) ? (c?.hue as CollectionHue) : HUES[0];
    return [{ id, name, hue, paths: [...new Set((Array.isArray(c?.paths) ? c.paths : []).map(pdfPath).filter(Boolean))] }];
  });
  return { items: items.slice(0, MAX_ITEMS), collections: collections.slice(0, MAX_COLLECTIONS) };
}

// ---------------------------------------------------------------- changes

const itemOf = (l: Library, path: string): Item | undefined => l.items.find((i) => i.path === path);
export const FULL = `Your library keeps what you said of ${MAX_ITEMS.toLocaleString("en")} PDFs, which is the most. Remove some to add more.`;
export const NO_MORE_COLLECTIONS = `You have ${MAX_COLLECTIONS} collections, which is the most. Remove one to make another.`;
/** The items with `next` in place of theirs. Past the most that are kept, the ones put in longest ago that say nothing go; what the person said stays, so there may be no room. */
function putItems(l: Library, next: readonly Item[]): Library {
  const paths = new Set(next.map((i) => i.path));
  let items = [...next, ...l.items.filter((i) => !paths.has(i.path))];
  if (items.length > MAX_ITEMS) {
    const spare = items.filter((i) => !paths.has(i.path)).filter((i) => !i.status).sort((a, b) => a.added - b.added).slice(0, items.length - MAX_ITEMS), go = new Set(spare);
    items = items.filter((i) => !go.has(i));
    if (items.length > MAX_ITEMS) throw new Said(FULL);
  }
  return { ...l, items };
}

export interface Known { path: string; title: string; page: number }
export function withStatus(l: Library, docs: readonly Known[], status: Status, now: number): Library {
  return putItems(l, docs.map((d) => ({ path: d.path, added: now, title: d.title, ...itemOf(l, d.path), status, at: now, from: d.page })));
}
/** PDFs put in to be read later. One that is in already stays as it is. */
export function withAdded(l: Library, docs: readonly { path: string; title: string }[], now: number): Library {
  // One millisecond apart, so that they stand in the order they were chosen in.
  return putItems(l, docs.filter((d) => !itemOf(l, d.path)).map((d, i) => ({ path: d.path, title: d.title, added: now - i, status: "next", at: now, from: 0 })));
}
export function without(l: Library, paths: readonly string[]): Library {
  const go = new Set(paths);
  return { items: l.items.filter((i) => !go.has(i.path)), collections: l.collections.map((c) => (c.paths.some((p) => go.has(p)) ? { ...c, paths: c.paths.filter((p) => !go.has(p)) } : c)) };
}
export const newId = (): string => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
export function withCollection(l: Library, c: Collection): Library {
  if (!l.collections.some((x) => x.id === c.id) && l.collections.length >= MAX_COLLECTIONS) throw new Said(NO_MORE_COLLECTIONS);
  return l.collections.some((x) => x.id === c.id) ? { ...l, collections: l.collections.map((x) => (x.id === c.id ? c : x)) } : { ...l, collections: [...l.collections, c] };
}
export const withoutCollection = (l: Library, id: string): Library => ({ ...l, collections: l.collections.filter((c) => c.id !== id) });
/** The name is taken by another collection, however it is written. */
export const nameTaken = (l: Library, name: string, but?: string): boolean => l.collections.some((c) => c.id !== but && c.name.toLocaleLowerCase() === cleanName(name).toLocaleLowerCase());
export function filed(l: Library, id: string, paths: readonly string[], into: boolean): Library {
  const mine = new Set(paths);
  return { ...l, collections: l.collections.map((c) => (c.id !== id ? c : { ...c, paths: into ? [...c.paths, ...paths.filter((p) => !c.paths.includes(p))] : c.paths.filter((p) => !mine.has(p)) })) };
}
/** Undo: what `before` said of these PDFs and these collections, and nothing else that changed since. */
export function restored(l: Library, before: Library, paths: readonly string[], collections: readonly string[]): Library {
  const went = new Set(paths), ids = new Set(collections);
  const items = [...before.items.filter((i) => went.has(i.path)), ...l.items.filter((i) => !went.has(i.path))];
  const now = l.collections.flatMap((c) => (ids.has(c.id) ? before.collections.filter((b) => b.id === c.id) : [c]));
  before.collections.forEach((b, at) => { if (ids.has(b.id) && !now.some((c) => c.id === b.id)) now.splice(at, 0, b); });
  return { items, collections: now };
}

/** Change what is kept on top of what is stored now, so that two Reader panes keep each other's. Nothing is written when nothing changed. */
export async function swapped<T>(kv: PlacesKv, key: string, workspace: string, read: (raw: unknown) => T, change: (was: T) => T): Promise<T> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const raw = await kv.get(key, workspace);
    mustRead(raw);
    const was = read(raw), next = change(was);
    if (next === was) return was;
    const done = await kv.compareExchange?.(key, raw ?? undefined, { v: 1, ...next }, workspace);
    if (done === true) return next;
    if (done === undefined) { await kv.set(key, { v: 1, ...next }, workspace); return next; } // a host from before swaps
  }
  throw new Error("Another Reader pane kept changing this. Try again.");
}

// ---------------------------------------------------------------- what is on the shelf

export interface Entry {
  path: string;
  title: string;
  status: Status;
  /** 0 when it was never opened. */
  page: number;
  pages: number;
  progress: number;
  /** When it was read last; 0 for never. */
  readAt: number;
  added: number;
  /** Reading time that was counted (log/), in ms. */
  spent: number;
  collections: string[];
}

/**
 * What a PDF counts as. The person's own word holds until the reading goes past it: one put aside is being read from the moment it is
 * opened, one being read is finished on its last page. Without a word, the page says it, as Continue reading does.
 */
export function statusOf(item: Item | undefined, record: DocRecord | undefined): Status {
  const said = item?.status, at = item?.at ?? 0;
  if (!record) return said ?? "next";
  const reached: Status = isFinished(record) ? "done" : "reading";
  if (said === "done") return "done";
  if (said === "next") return record.updatedAt > at ? reached : "next";
  // Read again from its last page: it is not finished by being opened there.
  if (said === "reading") return reached === "done" && record.updatedAt > at && (item?.from ?? 0) < record.pages ? "done" : "reading";
  return reached;
}

export function entriesOf(l: Library, records: readonly DocRecord[], spent: ReadonlyMap<string, number> = new Map()): Entry[] {
  const by = new Map(records.map((r) => [r.path, r])), said = new Map(l.items.map((i) => [i.path, i])), inside = new Map<string, string[]>();
  for (const c of l.collections) for (const p of c.paths) inside.set(p, [...(inside.get(p) ?? []), c.id]);
  return [...new Set([...by.keys(), ...said.keys(), ...inside.keys()])].map((path): Entry => {
    const r = by.get(path), i = said.get(path);
    return {
      path, title: r?.title.trim() || i?.title || basename(path).replace(/\.pdf$/i, ""), status: statusOf(i, r),
      page: r?.page ?? 0, pages: r?.pages ?? 0, progress: r?.progress ?? 0, readAt: r?.updatedAt ?? 0,
      added: i?.added || r?.updatedAt || 0, spent: spent.get(path) ?? 0, collections: inside.get(path) ?? [],
    };
  });
}

export type Sort = "read" | "added" | "title" | "spent" | "left";
export const SORTS: readonly { value: Sort; label: string }[] = [
  { value: "read", label: "Read last" }, { value: "added", label: "Added last" }, { value: "title", label: "Title" }, { value: "left", label: "Nearly finished" }, { value: "spent", label: "Most time spent" },
];
const byTitle = (a: Entry, b: Entry): number => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }) || (a.path < b.path ? -1 : 1);
const latest = (e: Entry): number => Math.max(e.readAt, e.status === "next" ? e.added : 0);
export function sorted(list: readonly Entry[], sort: Sort): Entry[] {
  const how: Record<Sort, (a: Entry, b: Entry) => number> = {
    read: (a, b) => latest(b) - latest(a),
    added: (a, b) => b.added - a.added,
    title: byTitle,
    spent: (a, b) => b.spent - a.spent || b.readAt - a.readAt,
    // What is still open first, the fullest bar on top.
    left: (a, b) => Number(a.status !== "reading") - Number(b.status !== "reading") || b.progress - a.progress,
  };
  return [...list].sort((a, b) => how[sort](a, b) || byTitle(a, b));
}

export type Filter = "all" | Status;
export const shownIn = (list: readonly Entry[], filter: Filter, collection: string | null): Entry[] =>
  list.filter((e) => (filter === "all" || e.status === filter) && (!collection || e.collections.includes(collection)));
/** The tabs with something under them. The one in use stays, with nothing in it too. */
export function tabsOf(list: readonly Entry[], now: Filter): { value: Filter; label: string; count: number }[] {
  const count = (s: Status) => list.filter((e) => e.status === s).length;
  return [{ value: "all" as const, label: "All", count: list.length }, ...STATUSES.map((s) => ({ value: s, label: STATUS_WORD[s], count: count(s) }))].filter((t) => t.value === "all" || t.count > 0 || t.value === now);
}
/** The one to go on with: read last, and still being read. */
export const goOnWith = (list: readonly Entry[]): Entry | undefined =>
  list.reduce<Entry | undefined>((best, e) => (e.status === "reading" && e.pages > 1 && e.readAt > 0 && (!best || e.readAt > best.readAt) ? e : best), undefined);

// ---------------------------------------------------------------- words

export const pdfs = (n: number): string => `${n} ${n === 1 ? "PDF" : "PDFs"}`;
const pagesWord = (n: number): string => `${n} ${n === 1 ? "page" : "pages"}`;
/** Under the title: where the person is in it. */
export function whereLine(e: Entry): string {
  if (e.status === "done") return e.pages ? `Finished · ${pagesWord(e.pages)}` : "Finished";
  if (e.status === "next") return e.pages > 1 && e.page > 1 ? `To read · page ${e.page} of ${e.pages}` : e.pages ? `To read · ${pagesWord(e.pages)}` : "To read";
  return e.pages > 1 ? `Page ${e.page} of ${e.pages}` : e.pages ? "1 page" : "Reading";
}
export const lastLine = (e: Entry, now = Date.now()): string => (e.readAt ? readWhen(e.readAt, now) : "");
/** What a screen reader hears of it. */
export const entryName = (e: Entry): string => [e.title, whereLine(e).replace(" · ", ", "), lastLine(e) && `read ${lastLine(e).replace(/^(Today|Yesterday)$/, (w) => w.toLowerCase())}`].filter(Boolean).join(", ");
/** A name for several: "Lease and Map", "Lease and 4 others". */
export const several = (list: readonly { title: string }[]): string =>
  list.length === 1 ? (list[0]?.title ?? "") : list.length === 2 ? `${list[0]?.title} and ${list[1]?.title}` : `${list.length} PDFs`;
