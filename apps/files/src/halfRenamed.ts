// A rename that changes only capitals goes by a temporary name, in two steps on the disk. When Mini stops between the two, the item
// is whole but hidden under ".rename-<id>". So the name it had is written down before the first step, and the next look at the
// folder gives it back. Never over something that has the name by now: then it gets the next free one, as a copy would.
import type { WorkerCtx } from "@mini/sdk/worker";
import { nextFreeName } from "./core";

export const HALF_PREFIX = "files:half-renamed:";
const TEMP = ".rename-";
/** A rename this young may still be under way. */
export const HALF_AGE_MS = 10_000;
interface Half { name: string; at: number }

/** The temporary name for `name`, written down first. `done` once the item is out of it again. */
export async function halfName(ctx: WorkerCtx, name: string): Promise<{ temp: string; done: () => Promise<void> }> {
  const id = crypto.randomUUID(), key = HALF_PREFIX + id;
  await ctx.cap("storage.kv", "set", { key, value: { name, at: Date.now() } satisfies Half });
  return { temp: TEMP + id, done: async () => { try { await ctx.cap("storage.kv", "delete", { key }); } catch { /* A row without its item does nothing. */ } } };
}

/** Gives the items in this folder that were left halfway their name back. True when there was one, so the folder reads differently now. */
export async function mendHalfRenamed(ctx: WorkerCtx, entries: readonly { name: string; kind: string }[], hostPath: (name: string) => string): Promise<boolean> {
  let mended = false;
  const names = entries.map((e) => e.name);
  for (const entry of entries) {
    if (!entry.name.startsWith(TEMP)) continue;
    const key = HALF_PREFIX + entry.name.slice(TEMP.length);
    try {
      const half = (await ctx.cap<{ value?: Half | null }>("storage.kv", "get", { key }))?.value;
      if (typeof half?.name !== "string" || !half.name || /[/\\]/.test(half.name) || Math.abs(Date.now() - half.at) < HALF_AGE_MS) continue;
      const name = nextFreeName(half.name, names, entry.kind);
      await ctx.cap("host.fs", "rename", { path: hostPath(entry.name), to: hostPath(name) });
      names.push(name);
      mended = true;
      await ctx.cap("storage.kv", "delete", { key });
    } catch { /* It stays under the temporary name; the next look tries again. */ }
  }
  return mended;
}
