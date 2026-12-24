// "Send to…" and "Start a focus block" on a task: what leaves Board when a person passes a task on (CONTRACT § 3.8,
// docs/design/cross-app-flow.md). Pure. Only what the card says about the work goes: its title, column, due date, project and
// notes, and the id that opens it here again. Who it is given to, who wrote it, comments, labels, fields, risk and approvals stay.
import type { Board, Task } from "./core";
import { dayWords } from "./listTasks";
import { isDay } from "./plan";
import { notesBody } from "./repeat";

/** The view params that open the task here again: its id only. */
export interface TaskBack { view: string; params: { task: string } }
export interface TaskShare { title: string; text: string; back: TaskBack }

export const taskBack = (task: Task): TaskBack => ({ view: "main", params: { task: task.id } });

/** The task as text: a line that says where it stands, then its notes as they are written. */
export function taskShare(task: Task, board: Pick<Board, "columns" | "project">, today: string): TaskShare {
  const column = board.columns.find((c) => c.id === task.column)?.name;
  const where = [column ? `Task in ${column}` : "", isDay(task.due) ? `Due ${dayWords(task.due, today)}` : "", board.project?.name].filter(Boolean).join(" · ");
  const text = [where, notesBody(task.notes).trim()].filter(Boolean).join("\n\n");
  return { title: task.title, text: text || task.title, back: taskBack(task) };
}

/** What Focus starts a block from. How long it runs is Focus's own choice. */
export const taskFocus = (task: Task): { title: string; back: TaskBack } => ({ title: task.title, back: taskBack(task) });
