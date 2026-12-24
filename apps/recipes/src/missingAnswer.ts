// The first answer that keeps a recipe from running, said at its own field in the words of what to do there ("Choose a folder
// first."), so the person is taken to it instead of reading its name somewhere below. Pure.
import { type Recipe, type RecipeInput, resolveInputs } from "./core";

export interface WrongAnswer { name: string; says: string }

const CHOOSE: Partial<Record<NonNullable<RecipeInput["type"]>, string>> = {
  note: "Choose a note first.", folder: "Choose a folder first.", task: "Choose a task first.", event: "Choose an event first.", choice: "Choose one first.",
};

/** Null when the recipe can run with these. A value of the wrong kind keeps the words a run would refuse it with. */
export function wrongAnswer(recipe: Recipe, values: Readonly<Record<string, string>>): WrongAnswer | null {
  for (const i of recipe.inputs) {
    try { resolveInputs({ ...recipe, inputs: [i] }, values); } catch (e) {
      const empty = !(values[i.name] ?? "").trim();
      return { name: i.name, says: empty ? CHOOSE[i.type] ?? "Fill this in first." : (e as Error).message };
    }
  }
  return null;
}
