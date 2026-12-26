// "Earlier runs" in a recipe: what it gave the last few times, whether the person ran it or a routine did. Recipes already
// keeps these (core.ts `KEY.recent` and each routine's history); here they are only picked out. Pure: no DOM, no storage.
import { type RunRecord, runFailure } from "./core";

export interface EarlierRun { run: RunRecord; /** The routine that ran it, by name. */ routine?: string }

/** The most shown: past these, the routine's own history has the rest. */
export const EARLIER_MAX = 5;

const isRun = (r: unknown): r is RunRecord => {
  const x = r as Partial<RunRecord> | null;
  return !!x && typeof x === "object" && typeof x.id === "string" && typeof x.recipeId === "string" && Number.isFinite(x.at) && Array.isArray(x.steps);
};

/** Is there anything to read in it: an answer, what a step returned, or why it stopped? A skipped run or one handed to the Agent has none. */
export function saysSomething(r: RunRecord): boolean {
  if (r.status === "skipped" || r.status === "waiting") return false; // one that waits is shown with its question
  return !!r.text?.trim() || r.steps.some((s) => s.status === "ok" && s.output !== undefined && s.output !== null) || (r.status !== "handoff" && runFailure(r) !== null);
}

/** The latest runs of `recipeId` that have something to read, newest first. `recent` is what storage gave back, checked here. */
export function earlierRuns(recipeId: string, recent: unknown, routines: readonly { label: string; history: readonly RunRecord[] }[], except?: string): EarlierRun[] {
  const own = (Array.isArray(recent) ? recent : []).filter(isRun).map((run): EarlierRun => ({ run }));
  const all = [...own, ...routines.flatMap((r) => r.history.filter(isRun).map((run): EarlierRun => ({ run, routine: r.label })))];
  const seen = new Set<string>(except ? [except] : []);
  return all
    .filter(({ run }) => run.recipeId === recipeId && saysSomething(run))
    .sort((a, b) => b.run.at - a.run.at)
    .filter(({ run }) => !seen.has(run.id) && !!seen.add(run.id))
    .slice(0, EARLIER_MAX);
}
