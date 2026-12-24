// A copy of a task, for work that comes round again or that several people each do once. What describes the work goes along; what
// happened to the first one does not: its comments, approval, waits, ticked steps and a date that has passed. Pure.
import { assigneeFromValue, assigneeValue, assignedUserId, fieldsPatch, isBotTask, visibleFields } from "./core";
import type { BoardData, Milestone, Task } from "./core";
import type { NewTask } from "./portal";
import { notesBody, repeatOf } from "./repeat";
import { openSteps } from "./steps";

export interface CopyFrom {
  board: BoardData["board"];
  people: BoardData["people"];
  milestones: readonly Milestone[];
  meId: string;
  /** The local day, `YYYY-MM-DD`. */
  today: string;
  /** Where finished work goes, and where a copy of it starts instead. */
  doneColumn: string | undefined;
  firstColumn: string;
}

/** The task to make. It does not repeat: two that do would each make the next one. A bot never gets the copy: that would start it on the work before anybody looked. */
export function copyOf(task: Task, o: CopyFrom): NewTask {
  const who = assignedUserId(task);
  const known = !!who && (who === o.meId || o.people.some((p) => p.id === who));
  const assignee = known && !isBotTask(task) ? assigneeFromValue(assigneeValue(task)) : null;
  const fields = fieldsPatch(visibleFields(o.board.fields), {}, task.fields ?? {});
  const notes = openSteps(notesBody(task.notes));
  const milestone = o.milestones.find((m) => m.id === task.milestoneId && m.status === "open");
  return {
    title: task.title,
    column: task.column === o.doneColumn ? o.firstColumn : task.column,
    ...(notes ? { notes } : {}),
    ...(assignee ? { assignee } : {}),
    ...(task.due && task.due >= o.today ? { due: task.due } : {}),
    ...(task.labels.length ? { labels: [...task.labels] } : {}),
    ...(milestone ? { milestoneId: milestone.id } : {}),
    ...(task.risk ? { risk: task.risk } : {}),
    ...(Object.keys(fields).length ? { fields } : {}),
  };
}

/** What the person reads once the copy is open: anything that was left behind on purpose and that they may miss. */
export function copyNote(task: Task, made: NewTask): string {
  const left = [task.due && !made.due ? "a date" : "", (task.assignee || task.assigneeLabel) && !made.assignee ? "an assignee" : ""].filter(Boolean);
  const once = repeatOf(task.notes) ? " The copy does not repeat." : "";
  return `Task duplicated. ${left.length ? `Give the copy ${left.join(" and ")} if it needs one.` : "This is the copy."}${once}`;
}
