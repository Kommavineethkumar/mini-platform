// "Watch a web page" (core.ts `watch-page`): what a run of it says, and the routines made before 2026-12-24. Those asked the
// person for a watch ID, and their baseline is kept under it; the recipe no longer asks, because Browser makes one from the
// address. Pure.
import { type Recipe, type RunRecord, allowed } from "./core";

export const WATCH_PAGE = "watch-page";
const COMPARE = "browser.page.compare.v1";
const TELL = "platform.notify.v1";
/** The recipe's own steps: they look at a page and tell the person, and change nothing they would want back. */
export const WATCH_STEPS: ReadonlySet<string> = new Set(["browser.navigate.v1", COMPARE, TELL]);
/** Whether a recipe looks at a web page to see if it changed. Offering to run one by itself waits for the lab `labsPageWatch`. */
export const watchesPage = (recipe: Pick<Recipe, "steps">): boolean => recipe.steps.some((s) => s.action === COMPARE);
const WATCH_ID = /^[a-zA-Z0-9_-]{1,80}$/;

/** The recipe as a saved routine runs it: with the watch ID it was made with, and without a step its own list of actions predates. */
export function watchAsSaved(recipe: Recipe, inputs: Readonly<Record<string, string>>, allow: readonly string[]): Recipe {
  if (recipe.id !== WATCH_PAGE) return recipe;
  const kept = (inputs.watchId ?? "").trim();
  const steps = recipe.steps
    .filter((s) => s.action !== TELL || !allow.length || allowed([...allow], TELL))
    .map((s) => (s.action === COMPARE && s.input?.watchId === undefined && WATCH_ID.test(kept) ? { ...s, input: { ...s.input, watchId: kept } } : s));
  return { ...recipe, steps };
}

/** What a finished check says, and whether the person is told by its own step already. Undefined for any other run. */
export function watchSaid(run: Pick<RunRecord, "recipeId" | "status" | "steps">): { summary: string; changed: boolean; told: boolean } | undefined {
  if (run.recipeId !== WATCH_PAGE || run.status !== "ok") return undefined;
  const c = run.steps.find((s) => s.action === COMPARE)?.output as { baseline?: boolean; changed?: boolean; said?: unknown } | undefined;
  if (!c) return undefined;
  return {
    summary: c.baseline ? "Page saved. The next check compares with it." : c.changed ? (typeof c.said === "string" && c.said.trim() ? c.said.trim().slice(0, 300) : "Page changed.") : "Page unchanged.",
    changed: c.changed === true,
    told: run.steps.some((s) => s.action === TELL && s.status === "ok"),
  };
}
