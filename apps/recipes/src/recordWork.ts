// The worker's side of "When something happens in an app you made" (recordLook.ts): what was seen is kept beside the routine, a look
// is the routine's own firing (its host entry runs every few minutes, or Look now), and each thing found is a run of its own.
import type { WorkerCtx } from "@mini/sdk/worker";
import { type Recipe, type Routine, type RunRecord, newId } from "./core";
import type { SentEvent } from "./eventStart";
import { RECORD } from "./events";
import { LOOK_KEY, type LookState, MOST_A_DAY, OWN_KEY, type OwnChange, firstLook, keepOwn, look, nextRun, ownChange } from "./recordLook";
import { type RecordStart, readRecordStart, recordWhen, sameWatch } from "./recordStart";

export interface RecordDeps {
  kv: { get<T>(ctx: WorkerCtx, key: string): Promise<T | null>; set(ctx: WorkerCtx, key: string, value: unknown): Promise<unknown>; del(ctx: WorkerCtx, key: string): Promise<unknown> };
  tz: number;
}
export const isRecordRoutine = (r: Pick<Routine, "triggerOnEvent" | "record">): boolean => r.triggerOnEvent === RECORD;

const codeOf = (e: unknown) => (e as { code?: string })?.code ?? "";
async function depsOf(ctx: WorkerCtx, d: RecordDeps, start: RecordStart, now: number) {
  return { now, tz: d.tz, list: (input: Record<string, unknown>) => ctx.invoke(start.list, input) as Promise<unknown>, own: (await d.kv.get<OwnChange[]>(ctx, OWN_KEY + start.list)) ?? [] };
}

/**
 * After a routine is saved, switched on or off: from when it is switched on, only what happens next counts. A change to the routine
 * that leaves what it waits for alone keeps what is known, so nothing that happened a minute ago is missed.
 */
export async function syncLook(ctx: WorkerCtx, r: Routine, d: RecordDeps): Promise<void> {
  const key = LOOK_KEY + r.id, before = await d.kv.get<LookState & { off?: true }>(ctx, key), start = isRecordRoutine(r) ? readRecordStart(r.record) : null;
  if (!start) { if (before) await d.kv.del(ctx, key); return; }
  if (!r.enabled) { if (before && !before.off) await d.kv.set(ctx, key, { ...before, waiting: [], off: true }); return; }
  if (before && !before.off && sameWatch(before.start, start)) return;
  await d.kv.set(ctx, key, await firstLook(start, await depsOf(ctx, d, start, Date.now()), before));
}

export interface Fire {
  /** One run for one thing found. */
  run(payload: Record<string, string>, start: RecordStart): Promise<RunRecord>;
  /** A line in the routine's history, told to the person unless they asked not to hear. */
  say(summary: string): Promise<RunRecord>;
  pause(why: string): Promise<void>;
  /** The recipe takes something of the record: an answer, or its agent part is told of it. */
  takes: boolean;
}

/** One look, and the runs it leads to. Throws when the table can't be read, so the host counts and tells it as any failed run. */
export async function lookAndRun(ctx: WorkerCtx, r: Routine, d: RecordDeps, fire: Fire): Promise<RunRecord> {
  const quiet = (summary: string): RunRecord => ({ id: newId("run"), recipeId: r.recipeId, routineId: r.id, at: Date.now(), durationMs: 0, via: "schedule", status: "skipped", summary, steps: [] });
  const start = readRecordStart(r.record), key = LOOK_KEY + r.id;
  if (!start) { await fire.pause("What it waits for can’t be read any more. Pick it again."); return quiet("What it waits for can’t be read any more."); }
  const now = Date.now(), before = await d.kv.get<LookState & { off?: true }>(ctx, key);
  let state: LookState;
  try {
    const deps = await depsOf(ctx, d, start, now);
    if (!before || before.off || !sameWatch(before.start, start)) {
      await d.kv.set(ctx, key, await firstLook(start, deps, before));
      return quiet(`Looked at the ${start.many}. It starts with what changes from now on.`);
    }
    const found = await look({ ...before, start }, deps);
    state = found.state;
    if (found.many && !fire.takes) state = { ...state, waiting: [...state.waiting, {}] };
    await d.kv.set(ctx, key, state);
    if (found.many && fire.takes) return fire.say(`${found.many} ${start.many} at once, most often an import, so it ran for none of them. ${start.kind === "due" ? "You can run the recipe yourself for one of them." : "It goes on with the next one."}`);
  } catch (e) {
    if (codeOf(e) !== "not_found") throw e;
    const why = `${start.app} isn’t here, or no longer keeps ${start.many}.`;
    await fire.pause(why);
    return quiet(why);
  }
  let last: RunRecord | undefined, runs = 0;
  // What time runs out for stays in `waiting` for the next look.
  while ((ctx.deadlineAt ?? now + 300_000) - Date.now() > 60_000) {
    const next = nextRun(state, d.tz, Date.now());
    if (next === "too many") { const why = `Paused: it ran ${MOST_A_DAY} times today, which looks like it keeps starting again.`; await fire.pause(why); return fire.say(why); }
    if (!next) break;
    state = next.state;
    await d.kv.set(ctx, key, state);
    last = await fire.run(next.payload, start);
    runs++;
    // Switched off, changed or deleted while it ran: what is left does not run.
    const kept = await d.kv.get<LookState & { off?: true }>(ctx, key);
    if (!kept || kept.off || !sameWatch(kept.start, start)) break;
  }
  return last ?? quiet(`Looked just now: ${recordWhen(start).replace(/^an? /, "no ").replace(/ is added$/, " was added").replace(/ becomes /, " became ")} since the last look.`);
}

export const sentRecord = (start: RecordStart, payload: Record<string, string>): SentEvent => ({ event: RECORD, payload, from: `app:${start.appId}`, by: `app:${start.appId}`, at: Date.now() });

/** Keeps what a recipe's own step changed in a table, so that no look takes it for something that happened (recordLook.ts). */
export async function noteOwnChange(ctx: WorkerCtx, kv: RecordDeps["kv"], action: string, input: Record<string, unknown>, output: unknown, from: number): Promise<void> {
  const now = Date.now(), did = ownChange(action, input, output, from, now);
  if (!did) return;
  try { await kv.set(ctx, OWN_KEY + did.list, keepOwn([...((await kv.get<OwnChange[]>(ctx, OWN_KEY + did.list)) ?? []), did.change], now)); } catch (e) { ctx.log("own change not kept", String(e)); }
}

/** Does this recipe use what happened? With nothing taken, many at once are one run. */
export const takesRecord = (recipe: Pick<Recipe, "prompt"> | undefined, fill: Readonly<Record<string, string>>): boolean => !!recipe && (Object.keys(fill).length > 0 || !!recipe.prompt.trim());
