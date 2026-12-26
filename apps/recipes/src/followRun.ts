// A run somebody watches from outside Recipes (a button pressed in Mini's command bar gives its run a key of its own): which step it
// is at goes on the recipe's row in Mini's sidebar as the steps go, "Step 2 of 4", and Mini hears each change of a row as it is
// made. A run nobody follows keeps saying "Running".
import type { SidebarEntry } from "@mini/types";
import type { Recipe } from "./core";
import { rowId } from "./sidebar";

/** Mini's window reads this line (ui/shell state/buttons.ts): change both together. */
export const stepLine = (index: number, of: number): string => `Step ${Math.min(index + 1, of)} of ${of}`;

export interface Follower { at(index: number): void; done(): Promise<void> }

/** One call after another beside the run: it can't hold it up or fail it. `done` waits for them, so none comes after the row says how it went. */
export function followRun(recipe: Pick<Recipe, "id" | "title" | "steps">, startedAt: number, put: (e: SidebarEntry) => Promise<unknown>): Follower {
  const of = recipe.steps.length;
  let last: Promise<unknown> = Promise.resolve();
  return {
    at(index) {
      if (index >= of) return;
      last = last.then(() => put({ id: rowId(recipe.id), kind: "item", title: recipe.title, subtitle: stepLine(index, of), lastActiveAt: startedAt, state: { loading: true } })).catch(() => undefined);
    },
    async done() { await last; },
  };
}
