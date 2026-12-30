import type { Cap, Store } from "./services";

/** The most entries the host gives for one `getPrefix`; without a limit it gives 500 and does not say that there are more. */
const MOST_AT_ONCE = 2000;

async function readAll<T>(cap: Cap, keys: readonly string[]): Promise<{ key: string; value: T }[]> {
  const values = await Promise.all(keys.map((key) => cap<{ value?: T }>("storage.kv", "get", { key })));
  return keys.flatMap((key, i) => { const v = values[i]?.value; return v === undefined || v === null ? [] : [{ key, value: v }]; });
}

/** A Store over `storage.kv`, for the UI (`mini.cap`) and the worker (`ctx.cap`) alike. */
export const kvOver = (cap: Cap): Store => ({
  get: async (key) => ((await cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? undefined) as never,
  getPrefix: async <T>(prefix: string, limit?: number): Promise<{ key: string; value: T }[]> => {
    try {
      const r = await cap<{ entries?: { key: string; value: T }[] }>("storage.kv", "getPrefix", { prefix, limit: limit ?? MOST_AT_ONCE });
      if (r && Array.isArray(r.entries)) {
        if (limit !== undefined || r.entries.length < MOST_AT_ONCE) return r.entries;
        const have = new Set(r.entries.map((e) => e.key)), rest = ((await cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? []).filter((k) => !have.has(k));
        return [...r.entries, ...await readAll<T>(cap, rest)];
      }
    } catch { /* fall back to list + get when getPrefix is unavailable */ }
    const keys = (await cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? [];
    return readAll<T>(cap, limit !== undefined ? keys.slice(0, limit) : keys);
  },
  set: async (key, value) => { await cap("storage.kv", "set", { key, value }); },
  delete: async (key) => { await cap("storage.kv", "delete", { key }); },
  list: async (prefix) => (await cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? [],
});

/**
 * Changes one stored value on top of what is stored at that moment, one change after another: another window may have changed it since
 * this one read it. Rejects, with nothing written, when it cannot be read.
 */
export function changer<T>(store: Store, key: string, read: (v: unknown) => T): (fn: (now: T) => T) => Promise<T> {
  let turn: Promise<unknown> = Promise.resolve();
  return (fn) => {
    const run = turn.then(async () => { const next = fn(read(await store.get(key))); await store.set(key, next); return next; });
    turn = run.catch(() => undefined);
    return run;
  };
}

/** Read all values under `prefix` in 1 RPC via `getPrefix` when available, falling back to `list` + `get`. */
export async function readPrefix<T>(store: Store, prefix: string, limit?: number): Promise<T[]> {
  if (typeof store.getPrefix === "function") {
    try {
      const entries = await store.getPrefix<T>(prefix, limit);
      if (Array.isArray(entries)) return entries.map((e) => e.value).filter((v): v is T => !!v);
    } catch { /* fall back to list + get */ }
  }
  const keys = await store.list(prefix);
  const slice = limit !== undefined ? keys.slice(0, limit) : keys;
  const items = await Promise.all(slice.map((k) => store.get<T>(k)));
  return items.filter((v): v is Awaited<T> => !!v) as T[];
}
