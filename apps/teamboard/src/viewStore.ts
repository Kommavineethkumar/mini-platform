import { mini } from "@mini/sdk";
import { followSaves } from "./digest";
import { noSwap, personalKey, type KvStore } from "./personal";
import { boardSeen } from "./viewDigest";

/** The view's `storage.kv`, guarded by the workspace the board was opened in: a write never lands in another one. */
export function viewStore(workspace: string): KvStore {
  const wrap = (v: unknown) => (v === undefined || v === null ? { present: false } : { present: true, value: v });
  const board = personalKey(workspace);
  return followSaves({
    get: (key) => { if (key === board) boardSeen(workspace); return mini.kv.get(key, workspace) as Promise<any>; }, set: (key, value) => mini.kv.set(key, value, workspace), delete: (key) => mini.kv.delete(key, workspace),
    // the board is one value the worker (woken by the host with no window open) writes too: every change swaps it atomically
    compareExchange: async (key, expected, replacement) => {
      let r: { swapped?: unknown } | undefined;
      try { r = await mini.cap<{ swapped?: unknown }>("storage.kv", "compareExchange", { key, expected: wrap(expected), replacement: wrap(replacement), expectedWorkspace: workspace }); }
      catch (e) { throw noSwap(e) ? Object.assign(new Error("This host cannot swap storage atomically."), { code: "unsupported", cause: e }) : e; }
      if (typeof r?.swapped !== "boolean") throw Object.assign(new Error("This host cannot swap storage atomically."), { code: "unsupported" });
      return r.swapped;
    },
  }, workspace, () => boardSeen(workspace));
}
