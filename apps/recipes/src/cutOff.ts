// A run that was cut off: Mini quit or the computer stopped while it went on, so it never came to keeping its record. It did
// something, or was meant to, so it may not vanish: its history says that it did not finish. What is left behind tells:
//
//   running:<runId>          the mark of a run that began (sidebar.ts). Past the time its call had, nobody is running it. The host
//                            never runs one routine twice at once, so its next firing knows the mark before it is over at once.
//   event-waiting:<routine>  what happened, for a firing the host was asked for and never made (eventStart.ts).
import type { WorkerCtx } from "@mini/sdk/worker";
import { type RunRecord, KEY, MAX_HISTORY, keepRuns } from "./core";
import { EVENT_KEY, type SentEvent, isFresh } from "./eventStart";
import { changeKv } from "./kvChange";
import { type RunningMark, isLive } from "./sidebar";

export const CUT_OFF = "Mini closed or the time for one run was up before this finished. What it did until then stays as it is.";
export const NOT_STARTED = "Mini closed before this could start, so it did not run.";

/** Is a mark's run over without having said so? A little time is left for keeping its record. */
export const isCutOff = (m: RunningMark, now: number): boolean => !isLive(m, now) || (typeof m.until === "number" && now > m.until + 60_000);

/** Put a run among the kept ones, by its time, unless it is there. */
async function keep(ctx: WorkerCtx, key: string, run: RunRecord): Promise<void> {
  await changeKv<RunRecord[]>(ctx, key, (list) => {
    if (list?.some((r) => r.id === run.id)) return undefined;
    const runs = [run, ...(list ?? [])].sort((a, b) => b.at - a.at);
    return key === KEY.recent ? keepRuns(runs) : runs.slice(0, MAX_HISTORY);
  });
}

/** Keep the record of each run that was cut off, and drop its mark. `known`: whether that routine is still there. */
export async function keepCutOff(ctx: WorkerCtx, marks: readonly RunningMark[], known: (routineId: string) => boolean): Promise<void> {
  for (const m of marks) {
    if (typeof m?.runId !== "string" || !m.runId) continue;
    if (typeof m.recipeId === "string" && (!m.routineId || known(m.routineId))) {
      await keep(ctx, m.routineId ? KEY.history + m.routineId : KEY.recent, {
        id: m.runId, recipeId: m.recipeId, ...(m.routineId ? { routineId: m.routineId } : {}), at: m.at, durationMs: 0, via: m.via ?? "manual", status: "error", summary: CUT_OFF, error: CUT_OFF, fail: { cause: "slow" }, steps: [],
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
