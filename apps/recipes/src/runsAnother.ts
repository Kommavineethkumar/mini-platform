// A recipe whose step runs another recipe, as one of a list ("Run for a list", "Run a recipe on these"). A list refuses a recipe
// that stops for the person (runList.ts `listOffer`): fifty questions, each behind a run that says Done, would wait where nobody
// looks. So it refuses one that runs such a recipe too, and so does a step that runs one for each thing in a list. And no recipe
// runs itself, however many others are between. Pure: how a recipe is found is handed in.
import { type Recipe, stepName } from "./core";
import { DEEP, RUNS_RECIPE as RUNS } from "./innerRuns";
import { isQuestion } from "./question";

/** The recipe a step runs, when the recipe itself says which: one that only a run knows is "". */
export const idIn = (input: Record<string, unknown> | undefined): string => { const id = input?.id; return typeof id === "string" && !id.includes("{{") ? id.trim() : ""; };

/** Why this recipe can't be part of a list, when it stops for the person by itself. */
function stops(r: Recipe, only?: "question"): string | undefined {
  const asked = r.steps.find(isQuestion);
  if (only) return asked && `“${stepName(asked)}” waits for your answer`;
  const asks = r.steps.find((s) => s.ask);
  return asked ? `“${stepName(asked)}” waits for your answer` : asks ? `“${stepName(asks)}” asks you first` : r.prompt.trim() ? "your agent does part of it" : undefined;
}

/** Why a recipe that a step runs (`id`) can't run in a list, or undefined. One that is not found says so itself when it runs. `only`: for its questions alone. */
export async function stopsInside(id: string, find: (id: string) => Promise<Recipe | undefined>, only?: "question", deep = 0): Promise<string | undefined> {
  const r = id && deep < DEEP ? await find(id) : undefined;
  if (!r) return undefined;
  const why = stops(r, only);
  return why ? `it runs “${r.title}”, where ${why}, at every run` : stopsBelow(r, find, only, deep + 1);
}
/** The same for all the recipes that the steps of `recipe` run. */
export async function stopsBelow(recipe: Recipe, find: (id: string) => Promise<Recipe | undefined>, only?: "question", deep = 0): Promise<string | undefined> {
  for (const s of recipe.steps) if (s.action === RUNS) { const why = await stopsInside(idIn(s.input), find, only, deep); if (why) return why; }
  return undefined;
}
/** How a recipe would come to run itself, by the steps of the recipes it runs, or undefined: "“A” runs “B”, which runs “A” again". */
export async function circleBelow(recipe: Recipe, find: (id: string) => Promise<Recipe | undefined>): Promise<string | undefined> {
  const seen = new Set<string>();
  const down = async (r: Recipe, way: string[], ids: string[]): Promise<string | undefined> => {
    for (const s of r.steps) {
      const id = s.action === RUNS ? idIn(s.input) : "";
      if (!id) continue;
      if (id === recipe.id) return circleWords([...way, recipe.title]);
      if (ids.includes(id) || seen.has(id) || way.length > 20) continue; // another circle, that this one is not part of, or one looked at
      seen.add(id);
      const next = await find(id), why = next && await down(next, [...way, next.title], [...ids, id]);
      if (why) return why;
    }
    return undefined;
  };
  return recipe.id ? down(recipe, [recipe.title], [recipe.id]) : undefined;
}
/** The recipes in the order they would run, the first one last again. */
export const circleWords = (names: readonly string[]): string => (names.length < 3 ? `“${names[0]}” would run itself` : `“${names[0]}” runs ${names.slice(1, -1).map((n) => `“${n}”`).join(", which runs ")}, which would run “${names[names.length - 1]}” again`);
export const NEVER_ENDS = "It would never end. Choose another recipe for that step.";

export const runsOthers = (recipe: Recipe): boolean => recipe.steps.some((s) => s.action === RUNS);
export const notInList = (why: string): string => `It can’t run for a list: ${why}. Run it for one thing at a time.`;
