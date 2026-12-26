import type { Mini } from "@mini/sdk";
import type { Kv } from "./service";

/** `mini.kv` as the library needs it. */
export function kvOf({ kv }: Pick<Mini, "kv">): Kv {
  return {
    get: (k) => kv.get(k), list: (p) => kv.list(p),
    getPrefix: async (p) => (kv.getPrefix ? kv.getPrefix(p) : Promise.all((await kv.list(p)).map(async (key) => ({ key, value: await kv.get(key) })))),
    deleteMany: async (keys) => { if (kv.deleteMany) await kv.deleteMany(keys); else for (const k of keys) await kv.delete(k); },
    setMany: async (entries, ws) => { if (kv.setMany) await kv.setMany(entries, ws); else for (const [k, v] of Object.entries(entries)) await kv.set(k, v, ws); },
  };
}
