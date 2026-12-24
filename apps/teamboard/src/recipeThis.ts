// "Run a recipe on this…" in a task's More menu: opens Recipes with this task as the thing to run on. Only the task's id and
// title travel, never its notes or its people; a recipe reads the task itself when the person runs one, under Board's own rules
// for whoever asks. Nothing runs from here. Offered while Recipes is here, and only for a task of the board that is open: a
// recipe reads that board and no other, so another project's task shown beside it has no row.
import { actionsHere } from "@mini/kit";
import { mini } from "@mini/sdk";
import { several } from "@mini/sdk/run-on-several";
import { useEffect, useState } from "preact/hooks";
import { bare } from "./core";
import type { Task } from "./core";

export const RECIPES_APP = "dev.mini.recipes";
const RUN = "recipes.run.v1";
const TITLE_MAX = 200;

/** What Recipes is told: which task, by id, and what to call it. */
export interface ForTask { kind: "task"; id: string; title: string }
export const forTask = (t: Pick<Task, "id" | "title">): ForTask => ({ kind: "task", id: t.id, title: t.title.slice(0, TITLE_MAX) });
export const openRecipesFor = (t: Pick<Task, "id" | "title">): void => { mini.ui.openView({ app: RECIPES_APP, view: "main", params: { forThing: forTask(t) } }); };

/** Whether the task is one of the board a recipe reads from here. */
export const onThisBoard = (t: Pick<Task, "projectId">, personal: boolean, project: string | null | undefined): boolean => personal || (bare(project) || null) === t.projectId;

export function useRecipesHere(): boolean {
  const [here, setHere] = useState(false);
  useEffect(() => {
    let live = true;
    // Asked when the task opens, so the menu does not grow under the pointer.
    void Promise.resolve().then(() => actionsHere<{ actions?: { id?: string }[] }>(mini))
      .then((r) => { if (live) setHere(!!r?.actions?.some((a) => a.id === RUN)); }).catch(() => {});
    return () => { live = false; };
  }, []);
  return here;
}

/** "Run a recipe on these…" for the selected tasks, or null when a recipe reads none of them. */
export function recipesForTasks(tasks: readonly Pick<Task, "id" | "title" | "projectId">[], personal: boolean, project: string | null | undefined): { label: string; run: () => void } | null {
  const here = tasks.filter((t) => onThisBoard(t, personal, project));
  const some = several(here.map(forTask), { elsewhere: tasks.length - here.length });
  return some && { label: some.label, run: () => { mini.ui.openView({ app: RECIPES_APP, view: "main", params: { forThings: some.data } }); } };
}
