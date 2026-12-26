// Collections (Labs): the worker's side of keeping up. What is in a collection goes along with every rename, move, tidy, Trash and restore
// that Files makes, whoever asked for it, as marks do (flags/follow.ts). With the switch off nothing is read; a file that moved meanwhile
// is found again from the collection's own page.
import type { WorkerCtx } from "@mini/sdk/worker";
import { movedPath } from "../flags/model";
import { COLLECTIONS_KEY, follow, keyOf, over, PREFIX, readCollection, type Collection } from "./model";

export const collectionsOn = (ctx: WorkerCtx): boolean => ctx.settings?.[COLLECTIONS_KEY] === true;
export interface Stored { key: string; raw: unknown; collection: Collection }

export async function storedRows(ctx: WorkerCtx, prefix: string): Promise<[string, unknown][]> {
  try {
    const page = await ctx.cap<{ entries?: { key: string; value?: unknown }[] }>("storage.kv", "getPrefix", { prefix, limit: 2000 });
    if (Array.isArray(page?.entries)) return page.entries.map((e) => [e.key, e.value]);
  } catch { /* A host without it: one by one below. */ }
  const keys = (await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? [];
  return Promise.all(keys.map(async (key): Promise<[string, unknown]> => [key, (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value]));
}
export const allStored = async (ctx: WorkerCtx): Promise<Stored[]> =>
  (await storedRows(ctx, PREFIX)).flatMap(([key, raw]) => { const collection = readCollection(key, raw); return collection ? [{ key, raw, collection }] : []; });

/** Changes one as it is stored now. `change` answers nothing to leave it alone. Undefined when it is gone, or was changed each time it was tried. */
export async function changeStored(ctx: WorkerCtx, id: string, change: (now: Collection) => Collection | undefined): Promise<{ was: Collection; next: Collection } | undefined> {
  const key = keyOf(id);
  for (let turn = 0; turn < 5; turn++) {
    const raw = (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value, was = readCollection(key, raw);
    if (!was) return undefined;
    const next = change(was);
    if (!next || next === was) return { was, next: was };
    const done = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key, expected: { present: true, value: raw }, replacement: { present: true, value: over(raw, next) } });
    if (done?.swapped) return { was, next };
  }
  return undefined;
}

/** `moved` answers where a path is now. False when some could not go along; the files are where they are either way. */
export async function followCollections(ctx: WorkerCtx, moved: (path: string) => string): Promise<boolean> {
  if (!collectionsOn(ctx)) return true;
  try {
    const touched = (await allStored(ctx)).filter((row) => follow(row.collection, moved));
    return (await Promise.all(touched.map((row) => changeStored(ctx, row.collection.id, (now) => follow(now, moved))))).every(Boolean);
  } catch { return false; }
}
/** The same for one file or folder and what is inside it. */
export const followCollection = (ctx: WorkerCtx, from: string, to: string): Promise<boolean> => followCollections(ctx, (path) => movedPath(path, from, to));
