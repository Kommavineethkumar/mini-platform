// "Send to…" and "Start a focus block" on a task: what leaves Board when a person passes a task on (CONTRACT § 3.8,
// docs/design/cross-app-flow.md). Pure. Only what the card says about the work goes: its title, column, due date, project and
// notes, and the id that opens it here again. Who it is given to, who wrote it, comments, labels, fields, risk and approvals stay.
import type { Carry } from "@mini/sdk/carry";
import type { Board, Task } from "./core";
import { dayWords } from "./listTasks";
import { isDay } from "./plan";

/** The view params that open the task here again: its id only. */
export interface TaskBack { view: string; params: { task: string } }
export interface TaskShare { title: string; text: string; back: TaskBack }

export const taskBack = (task: Task): TaskBack => ({ view: "main", params: { task: task.id } });

/** The task as text: a line that says where it stands, then its notes as they are written. */
export function taskShare(task: Task, board: Pick<Board, "columns" | "project">, today: string): TaskShare {
  const column = board.columns.find((c) => c.id === task.column)?.name;
  const where = [column ? `Task in ${column}` : "", isDay(task.due) ? `Due ${dayWords(task.due, today)}` : "", board.project?.name].filter(Boolean).join(" · ");
  const text = [where, task.notes.trim()].filter(Boolean).join("\n\n");
  return { title: task.title, text: text || task.title, back: taskBack(task) };
}

/** The most tasks a list takes along. */
export const CARRY_TASKS = 40;
/**
 * "Take this with me" (`@mini/sdk/carry`): the open task, else the open tasks on screen as a list to tick, those of the first column
 * last, since work that is under way comes first. The person's own on a board others use, when they have any.
 */
export function carryBoard(o: { open: Task | null; tasks: readonly Task[]; mine: (t: Task) => boolean; board: Pick<Board, "columns" | "project"> & { name?: string }; done: string | undefined; personal: boolean; today: string }): Carry | null {
  if (o.open) return { intent: "share.text", data: { ...taskShare(o.open, o.board, o.today), back: { ...taskBack(o.open) } } };
  const at = new Map(o.board.columns.map((c, i) => [c.id, i])), left = o.tasks.filter((t) => t.column !== o.done), own = o.personal ? left : left.filter(o.mine);
  const list = [...(own.length ? own : left)].sort((a, b) => (at.get(b.column) ?? 0) - (at.get(a.column) ?? 0));
  if (!list.length) return null;
  const lines = list.slice(0, CARRY_TASKS).map((t) => `- [ ] ${t.title.replace(/\s+/g, " ").trim()}${isDay(t.due) ? ` (due ${dayWords(t.due, o.today)})` : ""}`);
  const more = list.length - lines.length;
  return { intent: "share.text", data: { title: own.length || o.personal ? "My tasks" : `Tasks on ${o.board.project?.name ?? o.board.name ?? "the board"}`, text: [...lines, ...(more > 0 ? [`And ${more} more on the board.`] : [])].join("\n"), back: { view: "main", params: {} } } };
}

/** What Focus starts a block from. How long it runs is Focus's own choice. */
export const taskFocus = (task: Task): { title: string; back: TaskBack } => ({ title: task.title, back: taskBack(task) });
