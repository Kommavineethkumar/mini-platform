// A recipe whose step runs another recipe, as one of a list ("Run for a list", "Run a recipe on these"). A list refuses a recipe
// that stops for the person (runList.ts `listOffer`): fifty questions, each behind a run that says Done, would wait where nobody
// looks. So it refuses one that runs such a recipe too. Pure: how a recipe is found is handed in.
import { type Recipe, stepName } from "./core";
import { isQuestion } from "./question";

const RUNS = "recipes.run.v1";
/** Recipes run by recipes are followed this far down. */
const DEEP = 5;
const idIn = (input: Record<string, unknown> | undefined): string => { const id = input?.id; return typeof id === "string" && !id.includes("{{") ? id.trim() : ""; };

/** Why this recipe can't be part of a list, when it stops for the person by itself. */
function stops(r: Recipe): string | undefined {
  const asked = r.steps.find(isQuestion), asks = r.steps.find((s) => s.ask);
  return asked ? `“${stepName(asked)}” waits for your answer` : asks ? `“${stepName(asks)}” asks you first` : r.prompt.trim() ? "your agent does part of it" : undefined;
}

/** Why a recipe that a step runs (`id`) can't run in a list, or undefined. One that is not found says so itself when it runs. */
export async function stopsInside(id: string, find: (id: string) => Promise<Recipe | undefined>, deep = 0): Promise<string | undefined> {
  const r = id && deep < DEEP ? await find(id) : undefined;
  if (!r) return undefined;
  const why = stops(r);
  return why ? `it runs “${r.title}”, where ${why}, at every run` : stopsBelow(r, find, deep + 1);
}
/** The same for all the recipes that the steps of `recipe` run. */
export async function stopsBelow(recipe: Recipe, find: (id: string) => Promise<Recipe | undefined>, deep = 0): Promise<string | undefined> {
  for (const s of recipe.steps) if (s.action === RUNS) { const why = await stopsInside(idIn(s.input), find, deep); if (why) return why; }
  return undefined;
}
export const runsOthers = (recipe: Recipe): boolean => recipe.steps.some((s) => s.action === RUNS);
export const notInList = (why: string): string => `It can’t run for a list: ${why}. Run it for one thing at a time.`;
