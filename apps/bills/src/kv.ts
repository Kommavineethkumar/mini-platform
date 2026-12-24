// The two ways the worker reads and writes: many keys at once, and all or nothing, only if what was read is still there.
import type { WorkerCtx } from "@mini/sdk/worker";

export const TRIES = 5;
export async function values(ctx: WorkerCtx, keys: string[]): Promise<Record<string, unknown>> {
  return (await ctx.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys })).values ?? {};
}
const asFound = (seen: Record<string, unknown>, key: string) => (Object.hasOwn(seen, key) ? { present: true, value: seen[key] } : { present: false });
/** Writes only if what was read is still there, all of it or nothing. */
export async function swap(ctx: WorkerCtx, seen: Record<string, unknown>, checks: string[], entries: Record<string, unknown>, deleteKeys: string[] = []): Promise<boolean> {
  return (await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks: Object.fromEntries(checks.map((k) => [k, asFound(seen, k)])), entries, deleteKeys })).swapped;
}
