import { mini } from "@mini/sdk";
import { followSaves } from "./digest";
import { noSwap, personalKey, type KvStore } from "./personal";
import { savedHere } from "./savedElsewhere";
import { boardSeen } from "./viewDigest";

/** The view's `storage.kv`, guarded by the workspace the board was opened in: a write never lands in another one. */
export function viewStore(workspace: string): KvStore {
  const wrap = (v: unknown) => (v === undefined || v === null ? { present: false } : { present: true, value: v });
  const board = personalKey(workspace);
  return followSaves({
    get: (key) => { if (key === board) boardSeen(workspace); return mini.kv.get(key, workspace) as Promise<any>; }, set: (key, value) => mini.kv.set(key, value, workspace), delete: (key) => mini.kv.delete(key, workspace),
    // the board is written by the worker too (woken by the host with no window open): every change swaps it atomically
    compareExchange: async (key, expected, replacement) => {
      let r: { swapped?: unknown } | undefined;
      try { r = await mini.cap<{ swapped?: unknown }>("storage.kv", "compareExchange", { key, expected: wrap(expected), replacement: wrap(replacement), expectedWorkspace: workspace }); }
      catch (e) { throw noSwap(e) ? Object.assign(new Error("This host cannot swap storage atomically."), { code: "unsupported", cause: e }) : e; }
      if (typeof r?.swapped !== "boolean") throw Object.assign(new Error("This host cannot swap storage atomically."), { code: "unsupported" });
      return r.swapped;
    },
    swapMany: async (key, expected, entries, deleteKeys) =>
      (await mini.cap<{ swapped?: unknown }>("storage.kv", "compareExchangeMany", { checks: { [key]: wrap(expected) }, entries, deleteKeys, expectedWorkspace: workspace }))?.swapped === true,
  }, workspace, () => { savedHere(workspace); boardSeen(workspace); });
}
