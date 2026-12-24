// Where everything is kept: this device's own storage for the app. Every write goes through here, and nothing that holds a
// secret gets past `scrub*`. Used by the view and by the worker, each with its own way of calling the host.
import { EMPTY_BOOK, type Book, trim } from "./history";
import { scrubCollection, scrubSet } from "./secrets";
import type { Collection, Values } from "./types";

export type Cap = <T>(capability: string, op: string, args?: unknown) => Promise<T>;
export const KEYS = { index: "index", set: "set:", book: "runs:", values: "values", place: "place" } as const;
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
export async function dropCollection(cap: Cap, id: string): Promise<void> { await drop(cap, KEYS.set + id); await drop(cap, KEYS.book + id); }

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

export interface Place { set?: string; request?: string }
export const loadPlace = async (cap: Cap): Promise<Place> => (await get<Place>(cap, KEYS.place)) ?? {};
export const savePlace = (cap: Cap, p: Place): Promise<unknown> => put(cap, KEYS.place, p);
