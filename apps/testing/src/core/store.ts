// Where everything is kept: this device's own storage for the app. Every write goes through here, and nothing that holds a
// secret gets past `scrub*`. Used by the view and by the worker, each with its own way of calling the host.
import { EMPTY_BOOK, type Book, trim } from "./history";
import { type Pretend, coverGiven, readPretend } from "./pretend";
import { alike, cleanValues, mergeCollection, mergeValues } from "./merge";
import { scrubCollection } from "./secrets";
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
/** What is stored and cannot be read, cut short or written by a newer version, is left as it is, and the person is told. */
async function notOver(cap: Cap, key: string, reads: (was: unknown) => boolean, what: string): Promise<void> {
  const was = await get<unknown>(cap, key);
  if (was !== undefined && !reads(was)) throw Object.assign(new Error(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Mini, or a backup, may bring them back.`), { code: "conflict" });
}
const drop = (cap: Cap, key: string): Promise<unknown> => cap("storage.kv", "delete", { key });

/** The ids in the person's order. When that list cannot be read, every collection that is there, so none is lost with it. */
async function orderIn(cap: Cap): Promise<string[]> {
  const index = await get<Partial<Index>>(cap, KEYS.index);
  if (index === undefined) return [];
  if (Array.isArray(index?.order)) return index.order.filter((id) => typeof id === "string");
  return ((await cap<{ keys?: string[] }>("storage.kv", "list", { prefix: KEYS.set }))?.keys ?? []).map((k) => k.slice(KEYS.set.length));
}
const readCollection = (c: Collection | null | undefined): c is Collection => !!c && Array.isArray(c.requests);
async function recordsOf(cap: Cap, ids: readonly string[]): Promise<Map<string, Collection>> {
  if (!ids.length) return new Map();
  const r = await cap<{ values?: Record<string, Collection> }>("storage.kv", "getMany", { keys: ids.map((id) => KEYS.set + id) });
  return new Map(ids.flatMap((id) => { const c = r?.values?.[KEYS.set + id]; return c === undefined || c === null ? [] : [[id, c]]; }));
}
export async function loadCollections(cap: Cap): Promise<Collection[]> {
  const order = await orderIn(cap), there = await recordsOf(cap, order);
  return order.flatMap((id) => { const c = there.get(id); return readCollection(c) ? [c] : []; });
}
export const saveCollection = (cap: Cap, c: Collection): Promise<unknown> => put(cap, KEYS.set + c.id, scrubCollection(c));
/** Changes what is there and not what was read a while ago: `change` is given it, and once more when another window was quicker. */
async function swapIn<T>(cap: Cap, key: string, change: (was: unknown) => T): Promise<T> {
  for (let i = 0; i < 4; i++) {
    const was = await get<unknown>(cap, key), next = change(was);
    try {
      const r = await cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key, expected: was === undefined ? { present: false } : { present: true, value: was }, replacement: { present: true, value: next } });
      if (r?.swapped !== false) return next;
    } catch (e) {
      // A Mini from before that: what is there was read just now, so it is written over at once.
      if (!/(?:has no operation|unknown capability op).*compareExchange/i.test(String((e as { message?: unknown } | null)?.message))) throw e;
      await put(cap, key, next);
      return next;
    }
  }
  throw new Error("Another window is saving the same thing.");
}
/** Saves a collection together with what another window wrote in it since `base`, the version this one last read or wrote. Answers what is kept now. */
export const joinCollection = (cap: Cap, c: Collection, base: Collection | undefined): Promise<Collection> =>
  swapIn(cap, KEYS.set + c.id, (was) => scrubCollection(base && readCollection(was as Collection | undefined) && !alike(was, base) ? mergeCollection(base, c, was as Collection) : c));
let ordering: Promise<unknown> = Promise.resolve();
/** Resolves once every order given so far is kept, or could not be. */
export const orderKept = (): Promise<unknown> => ordering;
/** Keeps the order, one after another. A collection that is there and cannot be read stays in the list, after the others. */
export function saveOrder(cap: Cap, order: string[], /** The ones that were deleted here. Any other is another window's, and stays too. */ gone?: ReadonlySet<string>): Promise<unknown> {
  const run = ordering.then(async () => {
    const rest = (await orderIn(cap)).filter((id) => !order.includes(id)), there = await recordsOf(cap, rest);
    return put(cap, KEYS.index, { v: 1, order: [...order, ...rest.filter((id) => there.has(id) && (!readCollection(there.get(id)) || (gone && !gone.has(id))))] } satisfies Index);
  });
  ordering = run.catch(() => {});
  return run;
}
export async function dropCollection(cap: Cap, id: string): Promise<void> { await drop(cap, KEYS.set + id); await drop(cap, KEYS.book + id); await drop(cap, KEYS.table + id); await drop(cap, KEYS.watch + id); await drop(cap, KEYS.pretend + id); }

export async function loadValues(cap: Cap): Promise<Values> { const v = await get<Values>(cap, KEYS.values); return v && Array.isArray(v.sets) ? v : NO_VALUES; }
export async function saveValues(cap: Cap, v: Values): Promise<unknown> {
  await notOver(cap, KEYS.values, (was) => Array.isArray((was as Partial<Values>).sets), "Your values");
  return put(cap, KEYS.values, cleanValues(v));
}
/** The same for the values. */
export async function joinValues(cap: Cap, v: Values, base: Values): Promise<Values> {
  await notOver(cap, KEYS.values, (was) => Array.isArray((was as Partial<Values>).sets), "Your values");
  return swapIn(cap, KEYS.values, (was) => cleanValues(was !== undefined && !alike(was, base) ? mergeValues(base, v, was as Values) : v));
}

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
export async function savePretend(cap: Cap, id: string, p: Pretend): Promise<unknown> {
  await notOver(cap, KEYS.pretend + id, (was) => readPretend(was) !== undefined && readPretend(was) !== null, "The made-up answers");
  return put(cap, KEYS.pretend + id, { ...p, answers: p.answers.map((g) => coverGiven(g).given) });
}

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
