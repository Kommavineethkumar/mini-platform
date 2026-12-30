// Work on the disk that takes more than one step, and what puts it right when Mini stops in between (a crash, a power cut, a call
// that ran out of time). Until it is done the item stands under a hidden name, which is written down first:
// - A rename that changes only capitals goes by ".rename-<id>". The item under it is whole, so the next look at the folder gives it
//   its name back. Never over something that has the name by now: then it gets the next free one, as a copy would.
// - A folder is copied into ".copying-<id>" beside its place and gets its name when all of it is there, so half a copy never passes
//   for a whole one. What is left of one that was cut short is removed at a later look.
import type { WorkerCtx } from "@mini/sdk/worker";
import { nextFreeName } from "./core";

export const HALF_PREFIX = "files:half-done:";
/** How long each may still be under way. A copy is given five minutes (manifest.json, `timeoutMs`). */
export const RENAMING_MS = 10_000, COPYING_MS = 11 * 60_000;
/** A copy stops by itself this long after it began, while there is still time to clear up. */
export const COPY_ENDS_MS = 280_000;
type Kind = "rename" | "copying";
interface Half { name: string; at: number }

/** The hidden name for `name`, written down first. `done` once nothing is under it any more. */
export async function halfName(ctx: WorkerCtx, kind: Kind, name: string): Promise<{ temp: string; done: () => Promise<void> }> {
  const id = crypto.randomUUID(), key = HALF_PREFIX + id;
  await ctx.cap("storage.kv", "set", { key, value: { name, at: Date.now() } satisfies Half });
  return { temp: `.${kind}-${id}`, done: async () => { try { await ctx.cap("storage.kv", "delete", { key }); } catch { /* A row without its item does nothing. */ } } };
}

/** Puts right what was left halfway in this folder. True when something was, so the folder reads differently now. */
export async function mendHalfDone(ctx: WorkerCtx, entries: readonly { name: string; kind: string }[], hostPath: (name: string) => string): Promise<boolean> {
  let mended = false;
  const names = entries.map((e) => e.name);
  for (const entry of entries) {
    const [, kind, id] = /^\.(rename|copying)-([0-9a-f-]{36})$/.exec(entry.name) ?? [];
    if (!id) continue;
    try {
      const key = HALF_PREFIX + id, half = (await ctx.cap<{ value?: Half | null }>("storage.kv", "get", { key }))?.value;
      if (typeof half?.name !== "string" || !half.name || /[/\\]/.test(half.name) || Math.abs(Date.now() - half.at) < (kind === "rename" ? RENAMING_MS : COPYING_MS)) continue;
      if (kind === "rename") {
        const name = nextFreeName(half.name, names, entry.kind);
        await ctx.cap("host.fs", "rename", { path: hostPath(entry.name), to: hostPath(name) });
        names.push(name);
      } else await ctx.cap("host.fs", "remove", { path: hostPath(entry.name), recursive: true });
      mended = true;
      await ctx.cap("storage.kv", "delete", { key });
    } catch { /* It stays under the hidden name; the next look tries again. */ }
  }
  return mended;
}
