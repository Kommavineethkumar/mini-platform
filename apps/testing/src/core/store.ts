// Where everything is kept: this device's own storage for the app. Every write goes through here, and nothing that holds a
// secret gets past `scrub*`. Used by the view and by the worker, each with its own way of calling the host.
import { EMPTY_BOOK, type Book, trim } from "./history";
import { type Pretend, coverGiven, readPretend } from "./pretend";
import { scrubCollection, scrubSet } from "./secrets";
import type { RowsResult } from "./rows";
import { type Table, scrubTable } from "./table";
import type { Collection, Values } from "./types";
import type { Watch } from "./watch";

export type Cap = <T>(capability: string, op: string, args?: unknown) => Promise<T>;
export const KEYS = { index: "index", set: "set:", book: "runs:", values: "values", place: "place", table: "table:", watch: "watch:", pretend: "pretend:" } as const;
export interface Index { v: 1; order: string[] }
export const NO_VALUES: Values = { sets: [], active: "" };

const get = async <T>(cap: Cap, key: string): Promise<T | undefined> => (await cap<{ value?: T | null }>("storage.kv", "get", { key }))?.value ?? undefined;
const put = (cap: Cap, key: string, value: unknown): Promise<unknown> => cap("storage.kv", "set", { key, value });
const drop = (cap: Cap, key: string): Promise<unknown> => cap("storage.kv", "delete", { key });

export async function loadCollections(cap: Cap): Promise<Collection[]> {
  const index = await get<Index>(cap, KEYS.index), order = Array.isArray(index?.order) ? index.order : [];
  if (!order.length) return [];
  const r = await cap<{ values?: Record<string, Collection> }>("storage.kv", "getMany", { keys: order.map((id) => KEYS.set + id) });
  return order.flatMap((id) => { const c = r?.values?.[KEYS.set + id]; return c && Array.isArray(c.requests) ? [c] : []; });
}
export const saveCollection = (cap: Cap, c: Collection): Promise<unknown> => put(cap, KEYS.set + c.id, scrubCollection(c));
export const saveOrder = (cap: Cap, order: string[]): Promise<unknown> => put(cap, KEYS.index, { v: 1, order } satisfies Index);
export async function dropCollection(cap: Cap, id: string): Promise<void> { await drop(cap, KEYS.set + id); await drop(cap, KEYS.book + id); await drop(cap, KEYS.table + id); await drop(cap, KEYS.watch + id); await drop(cap, KEYS.pretend + id); }

export async function loadValues(cap: Cap): Promise<Values> { const v = await get<Values>(cap, KEYS.values); return v && Array.isArray(v.sets) ? v : NO_VALUES; }
export const saveValues = (cap: Cap, v: Values): Promise<unknown> => put(cap, KEYS.values, { ...v, sets: v.sets.map(scrubSet) });

export async function loadBook(cap: Cap, id: string): Promise<Book> { const b = await get<Book>(cap, KEYS.book + id); return b && Array.isArray(b.runs) ? { runs: b.runs, last: b.last ?? {} } : EMPTY_BOOK; }
export async function loadBooks(cap: Cap, ids: string[]): Promise<Record<string, Book>> {
  if (!ids.length) return {};
  const r = await cap<{ values?: Record<string, Book> }>("storage.kv", "getMany", { keys: ids.map((id) => KEYS.book + id) });
  return Object.fromEntries(ids.map((id) => { const b = r?.values?.[KEYS.book + id]; return [id, b && Array.isArray(b.runs) ? { runs: b.runs, last: b.last ?? {} } : EMPTY_BOOK]; }));
}
/** Changes one collection's book, reading it again first: a run from the command bar may have written while the view was open. */
export async function changeBook(cap: Cap, c: Collection, change: (b: Book) => Book): Promise<Book> {
  const key = KEYS.book + c.id;
  for (let i = 0; i < 4; i++) {
    const old = await get<Book>(cap, key), next = trim(change(old && Array.isArray(old.runs) ? { runs: old.runs, last: old.last ?? {} } : EMPTY_BOOK), c);
    const r = await cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key, expected: old === undefined ? { present: false } : { present: true, value: old }, replacement: { present: true, value: next } });
    if (r?.swapped !== false) return next;
  }
  throw new Error("The result could not be saved just now.");
}

/** The table of values of a collection, and how its last run went: no answers in it. */
export interface Tabled { table: Table; last?: RowsResult }
export async function loadTables(cap: Cap, ids: string[]): Promise<Record<string, Tabled>> {
  if (!ids.length) return {};
  const r = await cap<{ values?: Record<string, Tabled> }>("storage.kv", "getMany", { keys: ids.map((id) => KEYS.table + id) });
  return Object.fromEntries(ids.flatMap((id) => { const t = r?.values?.[KEYS.table + id]; return t && Array.isArray(t.table?.names) && Array.isArray(t.table.rows) ? [[id, t]] : []; }));
}
export const saveTable = (cap: Cap, id: string, t: Tabled): Promise<unknown> => put(cap, KEYS.table + id, { ...t, table: scrubTable(t.table) });
export const dropTable = (cap: Cap, id: string): Promise<unknown> => drop(cap, KEYS.table + id);

/** The answers a collection gives in the place of its server. What looks like a password or a key is replaced on the way in, always. */
export async function loadPretends(cap: Cap, ids: string[]): Promise<Record<string, Pretend>> {
  if (!ids.length) return {};
  const r = await cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys: ids.map((id) => KEYS.pretend + id) });
  return Object.fromEntries(ids.flatMap((id) => { const p = readPretend(r?.values?.[KEYS.pretend + id]); return p ? [[id, p]] : []; }));
}
export const savePretend = (cap: Cap, id: string, p: Pretend): Promise<unknown> => put(cap, KEYS.pretend + id, { ...p, answers: p.answers.map((g) => coverGiven(g).given) });

const watchIn = (w: Watch | null | undefined): w is Watch => !!w && typeof w.every === "number" && Array.isArray(w.quiet) && !!w.last;
export async function loadWatches(cap: Cap, ids: string[]): Promise<Record<string, Watch>> {
  if (!ids.length) return {};
  const r = await cap<{ values?: Record<string, Watch> }>("storage.kv", "getMany", { keys: ids.map((id) => KEYS.watch + id) });
  return Object.fromEntries(ids.flatMap((id) => { const w = r?.values?.[KEYS.watch + id]; return watchIn(w) ? [[id, w]] : []; }));
}
export const saveWatch = (cap: Cap, id: string, w: Watch): Promise<unknown> => put(cap, KEYS.watch + id, w);
/** Writes only over the one it was worked out from: a person may have changed it, or turned it off, while it ran. */
export async function changeWatch(cap: Cap, id: string, was: Watch, next: Watch): Promise<boolean> {
  return (await cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key: KEYS.watch + id, expected: { present: true, value: was }, replacement: { present: true, value: next } }))?.swapped !== false;
}
export const dropWatch = (cap: Cap, id: string): Promise<unknown> => drop(cap, KEYS.watch + id);

// The times are Mini's own schedule's: one entry for each collection that runs by itself.
const ENTRY = "watch:", ACTION = "testing.watch.run.v1";
interface Entry { id: string; enabled?: boolean; nextAt?: number | null; spec?: { minutes?: number } }
/** When each one runs next, by collection. */
export async function loadTimes(cap: Cap): Promise<Record<string, { every: number; next?: number }>> {
  const r = await cap<{ schedules?: Entry[] }>("schedule", "list", {});
  return Object.fromEntries((r?.schedules ?? []).flatMap((e) => (e.id.startsWith(ENTRY) && e.enabled !== false ? [[e.id.slice(ENTRY.length), { every: e.spec?.minutes ?? 0, ...(e.nextAt ? { next: e.nextAt } : {}) }]] : [])));
}
export const setTime = (cap: Cap, id: string, every: number): Promise<unknown> => cap("schedule", "set", { id: ENTRY + id, action: ACTION, input: { collection: id }, every, catchUp: false, enabled: true, label: "Tests that run by themselves" });
export const dropTime = (cap: Cap, id: string): Promise<unknown> => cap("schedule", "remove", { id: ENTRY + id });

export interface Place { set?: string; request?: string }
export const loadPlace = async (cap: Cap): Promise<Place> => (await get<Place>(cap, KEYS.place)) ?? {};
export const savePlace = (cap: Cap, p: Place): Promise<unknown> => put(cap, KEYS.place, p);
