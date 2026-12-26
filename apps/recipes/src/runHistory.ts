// `recipes.run.history.v1`: how a recipe's runs went, in words. Never what a step gave: that is the person's, in Recipes. Pure.
import { type Recipe, type RunRecord, runFailure, stepName } from "./core";
import { maskSecrets } from "./readable";
import { healthOfRuns, healthRuns, wentOf, wentWord } from "./runHealth";
import { plainWhy } from "./whyFailed";

export interface RunHistoryInput { id: string; failed?: boolean; limit?: number }
export interface HistoryRun {
  id: string; at: number; durationMs: number; result: string; summary: string;
  startedBy: string; routine?: string;
  steps: { name: string; result: string; ms: number; why?: string }[];
  stoppedAt?: number; why?: string; canTryAgain?: boolean; triedAgainBy?: string; wentOnFrom?: string;
}
export interface RunHistoryOutput { recipe: { id: string; title: string }; health: string; total: number; runs: HistoryRun[] }

const STEP = { ok: "done", error: "failed", denied: "not allowed", skipped: "skipped" } as const;
/** How it began, for the person: "By hand", "On its schedule", "Something happened", "By the Agent". */
export function startedWords(r: Pick<RunRecord, "via" | "event" | "after" | "retryOf">): string {
  if (r.retryOf) return "Tried again";
  if (r.via === "agent") return "By the Agent";
  if (r.after) return `After “${r.after.title}”`;
  if (r.event) return "By an event";
  return r.via === "schedule" ? "On schedule" : "By hand";
}
export const isBad = (r: RunRecord): boolean => { const w = wentOf(r); return w === "error" || w === "partial"; };

export function historyOf(recipe: Recipe, runs: readonly RunRecord[], routines: readonly { id: string; label: string }[], again: ReadonlySet<string>, input: Partial<RunHistoryInput> | undefined): RunHistoryOutput {
  const limit = Math.min(50, Math.max(1, Number.isInteger(input?.limit) ? (input?.limit as number) : 10));
  const health = healthOfRuns(healthRuns(runs));
  return {
    recipe: { id: recipe.id, title: recipe.title }, health: `${health.word}. ${health.says}`, total: runs.length,
    runs: runs.filter((r) => input?.failed !== true || isBad(r)).slice(0, limit).map((r): HistoryRun => {
      const bad = r.status === "ok" ? null : runFailure(r), routine = routines.find((x) => x.id === r.routineId)?.label;
      return {
        id: r.id, at: r.at, durationMs: r.durationMs, result: wentWord(wentOf(r)), summary: r.summary, startedBy: startedWords(r), ...(routine ? { routine } : {}),
        steps: r.steps.map((s) => ({ name: maskSecrets(stepName(s)), result: s.reused ? "done in the earlier run" : s.quiet ? "not needed" : STEP[s.status], ms: s.ms, ...(s.error && !s.quiet ? { why: plainWhy(maskSecrets(s.error)) } : {}) })),
        ...(bad ? { why: bad.say ?? plainWhy(maskSecrets(bad.reason)), ...(bad.step ? { stoppedAt: bad.step } : {}) } : {}),
        ...(r.retry && !r.retriedBy && again.has(r.id) ? { canTryAgain: true } : {}), ...(r.retriedBy ? { triedAgainBy: r.retriedBy } : {}), ...(r.retryOf ? { wentOnFrom: r.retryOf.id } : {}),
      };
    }),
  };
}
