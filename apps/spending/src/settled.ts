// What the person said is not unusual, kept under a key of its own so that no month and no setting is written for it. A value that
// cannot be read is kept beside the new list, never lost.
import type { WorkerCtx } from "@mini/sdk/worker";

const KEY = "insights";
const MOST = 500, TRIES = 5;
export const KEY_SHAPE = /^(?:entry|twice|month):.{1,160}$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const listIn = (v: unknown): unknown[] => (isObj(v) && Array.isArray(v.settled) ? v.settled : []);
const keyOf = (v: unknown): string => (isObj(v) && typeof v.key === "string" ? v.key : "");

export async function readSettled(ctx: WorkerCtx): Promise<Set<string>> {
  const { value } = await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: KEY });
  return new Set(listIn(value).map(keyOf).filter(Boolean));
}

/** Remembers it, or forgets it. False when it was so already. */
export async function settle(ctx: WorkerCtx, key: string, on: boolean, at: number): Promise<boolean> {
  for (let i = 0; i < TRIES; i++) {
    const { values = {} } = await ctx.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys: [KEY] });
    const there = Object.hasOwn(values, KEY), was = values[KEY], list = listIn(was);
    if (list.some((x) => keyOf(x) === key) === on) return false;
    const next = { ...(isObj(was) && (was.settled === undefined || Array.isArray(was.settled)) ? was : there ? { was } : {}), v: isObj(was) && typeof was.v === "number" ? was.v : 1, settled: on ? [{ key, at }, ...list].slice(0, MOST) : list.filter((x) => keyOf(x) !== key) };
    const r = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { checks: { [KEY]: there ? { present: true, value: was } : { present: false } }, entries: { [KEY]: next }, deleteKeys: [] });
    if (r.swapped) return true;
  }
  throw Object.assign(new Error("Spending was changed from another place at the same moment. Try again."), { code: "conflict" });
}
