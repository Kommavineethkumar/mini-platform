// See a review through (Labs: the Reader's `labsReviewWork`): the small part every Reader loads, which is what App.tsx hands to
// the review panel, to the tasks under its comments (tasks/) and to the markers on the page. The rest (ReviewWork.tsx) is fetched
// only with the switch on and a review of the project in front open.
import type { ComponentChildren, JSX } from "preact";
import { useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { lazyPanel } from "../lazyPanel";
import type { ReviewView } from "../review";
import type { TasksApi } from "../tasks/ReviewTasks";

/** How a task made from a comment stands now, for the line under that comment. */
export interface TaskLife {
  /** In place of "Task made"; null while Board has not said. */
  of(task: string): ComponentChildren;
  /** Changes with what `of` says. */
  stamp: string;
}
export interface WorkApi {
  /** The comments whose task is done. */
  settled: ReadonlySet<string>;
  /** Under the panel's title: how much is settled. */
  head: ComponentChildren;
  /** In the panel's title row. */
  more: ComponentChildren;
  life: TaskLife;
}

const Work = lazyPanel(() => import("./ReviewWork").then((m) => m.ReviewWork));

/** `view`: the review in front, only with the switch on, while this person may read it and its project is in front. */
export function useReviewWork(view: ReviewView | undefined): { api: WorkApi | null; draw(tasks: TasksApi | null): JSX.Element | null } {
  const [api, setApi] = useState<WorkApi | null>(null);
  const { account, workspace, project } = mini.context ?? {};
  return {
    api: view ? api : null,
    // Another review, or another place, starts from nothing.
    draw: (tasks) => view ? <Work key={JSON.stringify([account, workspace, project, view.review.id])} view={view} marks={tasks?.marks} resolved={tasks?.progress?.resolved} onApi={setApi} /> : null,
  };
}
