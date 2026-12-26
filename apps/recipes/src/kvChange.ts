// Change one stored value from what it is now. Two runs that end at the same moment, or a run that ends while another is taken
// back, both read the list of runs and write it again: the last one to write would take the other's run, and its undo, away.
// So the write goes through only while the value is still the one that was read (`compareExchange`), and else starts over.
import type { WorkerCtx } from "@mini/sdk/worker";
import { canRead } from "./stored";

const TRIES = 12;

/** Put `to(what is there now)` under `key`. `to` answers undefined to leave it as it is, and may be called more than once. */
export async function changeKv<T>(ctx: WorkerCtx, key: string, to: (now: T | null) => T | undefined): Promise<void> {
  for (let i = 0; ; i++) {
    const now = (await ctx.cap<{ value?: T | null }>("storage.kv", "get", { key }))?.value ?? null;
    const next = to(canRead(key, now) ? now : null);
    if (next === undefined) return;
    if (i < TRIES) {
      try {
        const cas = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key, expected: now === null ? { present: false } : { present: true, value: now }, replacement: { present: true, value: next } });
        if (cas?.swapped === true) return;
        if (cas?.swapped === false) continue;
      } catch { /* a host without it: the plain way */ }
    }
    await ctx.cap("storage.kv", "set", { key, value: next });
    return;
  }
}
