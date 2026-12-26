// The worker's side of "When something happens in an app you made" (recordLook.ts): what was seen is kept beside the routine, and
// what a look finds is handed to lookHost.ts, which starts the routine for each as for anything else Recipes looks for.
import type { WorkerCtx } from "@mini/sdk/worker";
import { KEY, type Recipe, type Routine } from "./core";
import type { SentEvent } from "./eventStart";
import { RECORD } from "./events";
import { changeKv } from "./kvChange";
import { type LookState, OWN_KEY, type OwnChange, firstLook, keepOwn, look, ownChange } from "./recordLook";
import { type RecordStart, readRecordStart, sameWatch } from "./recordStart";

/** What it needs of the worker's store (lookHost.ts `LookDeps`). */
export interface RecordDeps {
  get: <T>(ctx: WorkerCtx, key: string) => Promise<T | null>;
  set: (ctx: WorkerCtx, key: string, value: unknown) => Promise<unknown>;
  del: (ctx: WorkerCtx, key: string) => Promise<unknown>;
  swap: (ctx: WorkerCtx, key: string, last: unknown, next: unknown) => Promise<boolean>;
}
type Kept = LookState & { off?: true };
export const isRecordRoutine = (r: { triggerOnEvent?: string } | null | undefined): boolean => r?.triggerOnEvent === RECORD;

async function depsOf(ctx: WorkerCtx, d: RecordDeps, start: RecordStart, now: number) {
  return { now, tz: -new Date(now).getTimezoneOffset(), list: (input: Record<string, unknown>) => ctx.invoke(start.list, input) as Promise<unknown>, own: (await d.get<OwnChange[]>(ctx, OWN_KEY + start.list)) ?? [] };
}

/**
 * After a routine is saved, switched on or off: from when it is switched on, only what happens next counts. A change to the routine
 * that leaves what it waits for alone keeps what is known, so nothing that happened a minute ago is missed.
 */
export async function beginRecord(ctx: WorkerCtx, r: Routine, d: RecordDeps): Promise<void> {
  const key = KEY.recordLook + r.id, before = await d.get<Kept>(ctx, key), start = isRecordRoutine(r) ? readRecordStart(r.record) : null;
  if (!start) { if (before) await d.del(ctx, key); return; }
  if (before && !before.off && r.enabled && sameWatch(before.start, start)) return;
  await d.del(ctx, KEY.next + r.id); // what waits its turn is of before
  if (!r.enabled) { if (before && !before.off) await d.set(ctx, key, { ...before, off: true }); return; }
  await d.set(ctx, key, await firstLook(start, await depsOf(ctx, d, start, Date.now()), before));
}

/** What a look finds: each record as the event it is, or how many at once, for which nothing starts by itself. Throws when the table can't be read. */
export async function lookForRecord(ctx: WorkerCtx, r: Routine, d: RecordDeps): Promise<{ sent: SentEvent[]; many?: number }> {
  const start = readRecordStart(r.record), key = KEY.recordLook + r.id;
  if (!start) throw Object.assign(new Error("What it waits for can’t be read."), { code: "not_found" });
  const before = await d.get<Kept>(ctx, key), deps = await depsOf(ctx, d, start, Date.now());
  if (!before || before.off || !sameWatch(before.start, start)) { await d.set(ctx, key, await firstLook(start, deps, before)); return { sent: [] }; }
  const found = await look({ ...before, start }, deps);
  // Kept first: a look cut short leaves one out and never starts one twice.
  if (!(await d.swap(ctx, key, before, found.state))) return { sent: [] };
  return { sent: found.fresh.map((payload) => sentRecord(start, payload)), ...(found.many ? { many: found.many } : {}) };
}

export const sentRecord = (start: Pick<RecordStart, "appId">, payload: Record<string, string>): SentEvent => ({ event: RECORD, payload, from: `app:${start.appId}`, by: `app:${start.appId}`, at: Date.now() });

/** Keeps what a recipe's own step changed in a table, so that no look takes it for something that happened (recordLook.ts). */
export async function noteOwnChange(ctx: WorkerCtx, action: string, input: Record<string, unknown>, output: unknown, from: number): Promise<void> {
  const now = Date.now(), did = ownChange(action, input, output, from, now);
  if (!did) return;
  try { await changeKv<OwnChange[]>(ctx, OWN_KEY + did.list, (list) => keepOwn([...(list ?? []), did.change], now)); } catch (e) { ctx.log("own change not kept", String(e)); }
}

/** Does this recipe use what happened? With nothing taken, many at once are one run. */
export const takesRecord = (recipe: Pick<Recipe, "prompt" | "steps"> | undefined, fill: Readonly<Record<string, string>>): boolean =>
  !!recipe && (Object.keys(fill).length > 0 || !!recipe.prompt.trim() || /\{\{\s*event\b/.test(JSON.stringify(recipe.steps)));
