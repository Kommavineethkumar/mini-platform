// Tasks in the project the person's sidebar shows (Labs: Projects, core setting `labs.projects`; docs/design/projects.md). It is the
// person's own grouping in Mini, not the portal's project a board belongs to, and it stays with them: nothing here is written to a
// task, a board, a room or a snapshot. Pure.
//
// A project knows a task by the id of its row in the sidebar (openTasks.ts): the task's own id for one of "My tasks", `open:` and
// the id for any other. A task changes hands, so its row does too, and a project may hold either: both are the same task.
import type { ProjectHere } from "@mini/kit";
import { OPEN } from "./openTasks";

type Ids = Pick<ProjectHere, "ids">;

export const inProject = (project: Ids | null, taskId: string): boolean => !!project && (project.ids.has(taskId) || project.ids.has(OPEN + taskId));

/** The id a project takes a task by: the one it has it by already, else its row's, so it is one thing there and in the sidebar. */
export function projectRowId(task: { id: string; mine: boolean }, project: Ids | null): string {
  const row = task.mine ? task.id : OPEN + task.id, other = task.mine ? OPEN + task.id : task.id;
  return project && !project.ids.has(row) && project.ids.has(other) ? other : row;
}
