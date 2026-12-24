// The pieces of the database in Mini's own storage (`storage.kv`): the same for the page and the worker. Keep this file as it is.
import type { Store } from "./engine.ts";

type Cap = (capability: string, op: string, args: unknown) => Promise<any>;

/** `workspace`: the one the app was opened in. Mini refuses the call once the person is in another, so data never lands in the wrong one. */
export function kvStore(cap: Cap, workspace: string): Store {
  const call = (op: string, args: object) => cap("storage.kv", op, { ...args, expectedWorkspace: workspace });
  return {
    get: async (keys) => (await call("getMany", { keys })).values ?? {},
    put: async (entries) => { await call("setMany", { entries }); },
    swap: async (key, expected, entries, remove) => (await call("compareExchangeMany", {
      checks: { [key]: expected === undefined ? { present: false } : { present: true, value: expected } }, entries, deleteKeys: remove,
    })).swapped === true,
    list: async (prefix) => (await call("list", { prefix })).keys ?? [],
    remove: async (keys) => { for (let i = 0; i < keys.length; i += 400) await call("deleteMany", { keys: keys.slice(i, i + 400) }); },
  };
}
