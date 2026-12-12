import type { Cap, Store } from "./services";

/** A Store over `storage.kv`, for the UI (`mini.cap`) and the worker (`ctx.cap`) alike. */
export const kvOver = (cap: Cap): Store => ({
  get: async (key) => ((await cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? undefined) as never,
  getPrefix: async <T>(prefix: string, limit?: number): Promise<{ key: string; value: T }[]> => {
    try {
      const r = await cap<{ entries?: { key: string; value: T }[] }>("storage.kv", "getPrefix", {
        prefix,
        ...(limit !== undefined ? { limit } : {}),
      });
      if (r && Array.isArray(r.entries)) return r.entries;
    } catch { /* fall back to list + get when getPrefix is unavailable */ }
    const keys = (await cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? [];
    const slice = limit !== undefined ? keys.slice(0, limit) : keys;
    const values = await Promise.all(slice.map((key) => cap<{ value?: T }>("storage.kv", "get", { key })));
    const out: { key: string; value: T }[] = [];
    for (const [i, key] of slice.entries()) {
      const v = values[i]?.value;
      if (v !== undefined && v !== null) out.push({ key, value: v });
    }
    return out;
  },
  set: async (key, value) => { await cap("storage.kv", "set", { key, value }); },
  delete: async (key) => { await cap("storage.kv", "delete", { key }); },
  list: async (prefix) => (await cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? [],
});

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
