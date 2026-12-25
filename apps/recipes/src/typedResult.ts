// What the bar says once a recipe or routine started there is done: one line on how it went and where it is, and the way back when
// its steps have one (CONTRACT "Undo from the bar"). Pure.
import type { RunOutput, RunRecord } from "./core";
import type { ListedAction } from "./practice";
import { namesOf } from "./runDid";
import { RUN_UNDO, RUN_UNDO_ALL, plainLine, undoDeletes, waysBack } from "./runHints";
import { NOTHING_TO_DO } from "./stepEach";
import type { RecipesUndo } from "./undo";

const NAME_MAX = 40, NAMES_SHOWN = 3;

export interface BarResult { message: string; undo?: RecipesUndo }

export function barResult(run: RunRecord | RunOutput, title: string, actions: readonly ListedAction[]): BarResult {
  const name = `“${plainLine(title, NAME_MAX) ?? "The recipe"}”`;
  const made = [...new Set(run.steps.flatMap((s) => (s.status === "ok" && s.made?.name ? [`“${plainLine(s.made.name, NAME_MAX)}”`] : [])))].slice(0, NAMES_SHOWN);
  const see = made.length ? ` See ${namesOf(made)}.` : "", why = plainLine(run.summary, 160) ?? "";
  const message = run.status === "ok" ? (why.startsWith(NOTHING_TO_DO) ? `${name}: ${why.replace(/[.\s]+$/, "")}.` : `${name} is done.${see}`)
    : run.status === "waiting" ? `${name} waits for your answer in Recipes.`
      : run.status === "handoff" ? `${name} goes on in the Agent.`
        : `${name} did not finish. ${why.replace(/[.\s]+$/, "")}.${see}`;
  const ways = run.steps.flatMap((s) => waysBack(s));
  if (!ways.length || run.status === "waiting") return { message };
  // One that deletes something is another action, which Mini asks about before it runs.
  const action = ways.some((u) => undoDeletes(u, actions)) ? RUN_UNDO_ALL : RUN_UNDO;
  return { message, undo: { action, input: { runId: run.id, ...(run.routineId ? { routineId: run.routineId } : { recipeId: run.recipeId }) }, title: `Undo what ${name} did` } };
}
