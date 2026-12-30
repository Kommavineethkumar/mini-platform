// A run that was cut off: Mini quit or the computer stopped while it went on, so it never came to keeping its record. It did
// something, or was meant to, so it may not vanish: its history says that it did not finish. What is left behind tells:
//
//   running:<runId>          the mark of a run that began (sidebar.ts). Past the time its call had, nobody is running it. The host
//                            never runs one routine twice at once, so its next firing knows the mark before it is over at once.
//   event-waiting:<routine>  what happened, for a firing the host was asked for and never made (eventStart.ts).
import type { WorkerCtx } from "@mini/sdk/worker";
import { type Recipe, type RunRecord, KEY, MAX_HISTORY, keepRuns, stepName } from "./core";
import { EVENT_KEY, type SentEvent, isFresh } from "./eventStart";
import { changeKv } from "./kvChange";
import { cutSteps, keepRetry, readRetry } from "./retryRun";
import { keptRecord, logRun } from "./runLog";
import { type RunningMark, isLive } from "./sidebar";

export const CUT_OFF = "Mini closed or the time for one run was up before this finished. What it did until then stays as it is.";
/** The same with the step it was at, when that is known. */
export const cutAt = (step: string): string => `Mini closed or the time for one run was up during “${step}”. The steps before it are done.`;
export const NOT_STARTED = "Mini closed before this could start, so it did not run.";

/** Is a mark's run over without having said so? A little time is left for keeping its record. */
export const isCutOff = (m: RunningMark, now: number): boolean => !isLive(m, now) || (typeof m.until === "number" && now > m.until + 60_000);

/** Put a run among the kept ones, by its time, unless it is there. */
async function keep(ctx: WorkerCtx, key: string, run: RunRecord): Promise<void> {
  let there = false;
  await changeKv<RunRecord[]>(ctx, key, (list) => {
    there = !!list?.some((r) => r.id === run.id);
    if (there) return undefined;
    const runs = [run, ...(list ?? [])].sort((a, b) => b.at - a.at);
    return key === KEY.recent ? keepRuns(runs) : runs.slice(0, MAX_HISTORY);
  });
  if (!there) await logRun(ctx, run).catch((e: unknown) => ctx.log("run not in the history", String(e)));
}

/** How far it had come (retryRun.ts): the steps it did, the one it was at, and that it can go on from there. */
async function placeOf(ctx: WorkerCtx, m: RunningMark, recipe: (id: string) => Promise<Recipe | undefined>): Promise<Partial<RunRecord>> {
  const d = {
    get: async <T>(key: string) => (await ctx.cap<{ value?: T | null }>("storage.kv", "get", { key }))?.value ?? null,
    set: (key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value }), del: (key: string) => ctx.cap("storage.kv", "delete", { key }),
    change: <T>(key: string, to: (now: T | null) => T | undefined) => changeKv<T>(ctx, key, to),
  };
  const now = Date.now(), kept = readRetry(await d.get(KEY.retryRun + m.runId));
  if (!kept) return {};
  const its = await recipe(kept.recipeId), at = its?.steps[kept.step], say = at ? cutAt(stepName(at)) : CUT_OFF;
  const retry = await keepRetry(d, kept, m.runId, now), steps = cutSteps(kept, its, say);
  return {
    ...keptRecord({ id: m.runId, recipeId: m.recipeId, at: m.at, durationMs: Math.max(0, kept.at - m.at), via: m.via ?? "manual", status: kept.state.steps.some((s) => s.status === "ok" && !s.reused) ? "partial" : "error", summary: say, error: say, fail: { cause: "slow", ...(at ? { step: kept.step + 1 } : {}), ...(kept.state.changed ? { part: true } : {}) }, steps }),
    ...(retry ? { retry } : {}),
  };
}

/** Keep the record of each run that was cut off, and drop its mark. `known`: whether that routine is still there. */
export async function keepCutOff(ctx: WorkerCtx, marks: readonly RunningMark[], known: (routineId: string) => boolean, recipe: (id: string) => Promise<Recipe | undefined> = async () => undefined): Promise<void> {
  for (const m of marks) {
    if (typeof m?.runId !== "string" || !m.runId) continue;
    if (typeof m.recipeId === "string" && (!m.routineId || known(m.routineId))) {
      const left = await placeOf(ctx, m, recipe).catch((): Partial<RunRecord> => ({}));
      await keep(ctx, m.routineId ? KEY.history + m.routineId : KEY.recent, {
        id: m.runId, recipeId: m.recipeId, ...(m.routineId ? { routineId: m.routineId } : {}), at: m.at, durationMs: 0, via: m.via ?? "manual", status: "error", summary: CUT_OFF, error: CUT_OFF, fail: { cause: "slow" }, steps: [], ...left,
      });
    }
    await ctx.cap("storage.kv", "delete", { key: KEY.running + m.runId });
  }
}

/** The same for a routine that something was to start, when nothing did. */
export async function keepNotStarted(ctx: WorkerCtx, routine: { id: string; recipeId: string }): Promise<void> {
  const key = EVENT_KEY + routine.id;
  const sent = (await ctx.cap<{ value?: SentEvent | null }>("storage.kv", "get", { key }))?.value;
  if (!sent || isFresh(sent)) return;
  if (typeof sent.at === "number") {
    await keep(ctx, KEY.history + routine.id, {
      id: `run_${routine.id}_${sent.at}`, recipeId: routine.recipeId, routineId: routine.id, at: sent.at, durationMs: 0, via: "manual", event: sent.event, status: "error", summary: NOT_STARTED, error: NOT_STARTED, steps: [],
      ...(sent.chain ? { after: sent.chain.first } : {}),
    });
  }
  await ctx.cap("storage.kv", "delete", { key });
}
