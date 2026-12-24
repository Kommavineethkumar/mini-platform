// A place in another app that offers a routine ("Do this every week?") cannot know whether there is one already: Recipes looks,
// and opens that one rather than a second for the same thing. `start.onlyOne` asks for it (../offer.ts).
import { mini } from "@mini/sdk";
import { useLayoutEffect } from "preact/hooks";
import { type InputType, type Recipe, type Routine, folderPath } from "../core";
import type { RoutineStart } from "../offer";

/** Inputs that say what the recipe works on. The others say how, and a routine that does it another way still does it. */
const THINGS: ReadonlySet<InputType> = new Set<InputType>(["note", "url", "path", "folder", "task", "event"]);

/** The routine that runs this recipe on the same thing, switched on ones first. */
export function sameRoutine<R extends Pick<Routine, "recipeId" | "inputs" | "enabled">>(routines: readonly R[], recipe: Pick<Recipe, "id" | "inputs">, inputs: Record<string, string> = {}): R | undefined {
  const things = recipe.inputs.filter((i) => THINGS.has(i.type));
  const same = routines.filter((r) => r.recipeId === recipe.id && things.every((i) => {
    const of = (given?: Record<string, string>) => { const v = given?.[i.name]?.trim() || i.default || ""; return i.type === "folder" && v ? folderPath(v) ?? v : v; };
    return of(r.inputs) === of(inputs);
  }));
  return same.find((r) => r.enabled) ?? same[0];
}

type Shown = { kind: string; recipeId?: string; routineId?: string; inputs?: Record<string, string>; start?: RoutineStart };
/** True while it is still to be seen whether there is one: the sheet waits for that. `found` is told once, with its id or nothing. */
export function useOnlyOne(panel: Shown, d: { recipes: Recipe[] | null; routines: readonly (Routine & { id: string })[] | null }, found: (routineId?: string) => void): boolean {
  const asked = panel.kind === "routine" && !panel.routineId && panel.start?.onlyOne === true;
  const recipe = asked ? d.recipes?.find((r) => r.id === panel.recipeId) : undefined;
  useLayoutEffect(() => {
    if (!recipe || !d.routines) return;
    const there = sameRoutine(d.routines, recipe, panel.inputs);
    found(there?.id);
    if (there) mini.ui.toast("You already have a routine for this. Here it is.");
  }, [recipe, d.routines, panel]);
  return asked;
}
