import type { Cap, Store } from "./services";

/** A Store over `storage.kv`, for the UI (`mini.cap`) and the worker (`ctx.cap`) alike. */
export const kvOver = (cap: Cap): Store => ({
  get: async (key) => ((await cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? undefined) as never,
  set: async (key, value) => { await cap("storage.kv", "set", { key, value }); },
  delete: async (key) => { await cap("storage.kv", "delete", { key }); },
  list: async (prefix) => (await cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? [],
});
