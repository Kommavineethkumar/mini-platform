// The board's tasks in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher screens"): open tasks as
// rows, soonest due first, then the done ones, each with what can be done with it. Data only: Mini draws it. Pure.
import type { LauncherAction, LauncherAnswer, LauncherFilter, LauncherItem, LauncherTone } from "@mini/types";
import { assigneeKind, assigneeName, boardDoneColumn, dayString, dueInfo } from "./core";
import type { BoardData, Task } from "./core";
import { capital, notesBody, repeatOf, repeatWords } from "./repeat";
import { isDone, mineOf } from "./widgets";

/** Tasks on the screen. With the text limits below, a screen of them stays under Mini's limit whatever they are written in. */
export const LAUNCHER_TASKS = 60;
const NOTES_MAX = 600;
const UPDATE = "teamboard.task.update.v1";

/** One line without control characters, at most `max` long: what a row may hold. */
const oneLine = (s: string, max: number): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max);
/** The choices of the filter that are columns; the first one is all of them. */
const COLUMNS_MAX = 19;
const ALL = "all", inColumn = (id: string): string => `column:${id}`;
const TONE: Record<string, LauncherTone | undefined> = { overdue: "danger", today: "warn" };

/** `personal`: a board kept on this device, where a task may also be deleted from here. `filter`: what the person chose of `columnFilter`. */
export interface TasksOptions { query: string; mine?: boolean; personal: boolean; filter?: string }

/** Which column to look in. A choice for a column that is gone is all of them again. */
function columnFilter(data: BoardData, o: TasksOptions): LauncherFilter {
  const columns = data.board.columns.filter((c) => !o.mine || c.id !== boardDoneColumn(data.board)).slice(0, COLUMNS_MAX);
  const options = [{ value: ALL, title: "All columns" }, ...columns.map((c) => ({ value: inColumn(c.id), title: oneLine(c.name, 60) || "Untitled column" }))];
  return { title: "Column", options, value: options.find((x) => x.value === o.filter)?.value ?? ALL };
}

export function taskItem(t: Task, data: BoardData, personal: boolean, today: string): LauncherItem {
  const columns = data.board.columns;
  const at = columns.findIndex((c) => c.id === t.column);
  const column = oneLine(columns[at]?.name ?? t.column, 40);
  const done = isDone(t, data);
  const due = done ? null : dueInfo(t.due, today);
  const who = assigneeKind(t) ? oneLine(assigneeName(t), 80) : "";
  const title = oneLine(t.title, 200) || "Untitled task";
  const doneColumn = columns.find((c) => isDone({ ...t, column: c.id }, data));
  const next = columns[at + 1];
  const move = (to: { id: string }, words: string, icon: string, key?: string): LauncherAction =>
    ({ do: "run", title: words, icon, ...(key ? { key } : {}), action: UPDATE, input: { id: t.id, column: to.id }, after: "refresh" });
  const actions: LauncherAction[] = [
    { do: "open", title: "Open task", icon: "kanban", view: "main", params: { task: t.id } },
    { do: "copy", title: "Copy title", icon: "copy", key: "Mod+Shift+C", text: title },
  ];
  if (data.can.write) {
    if (done && columns[0] && columns[0].id !== t.column) actions.push(move(columns[0], "Mark not done", "rotate-left", "Mod+Shift+D"));
    if (!done && doneColumn) actions.push(move(doneColumn, "Mark done", "check", "Mod+Shift+D"));
    if (!done && next && next.id !== doneColumn?.id) actions.push(move(next, oneLine(`Move to ${next.name}`, 60), "right"));
    if (personal) actions.push({ do: "run", title: "Delete task", icon: "trash", tone: "danger", action: "teamboard.task.delete.v1", input: { id: t.id }, after: "refresh" });
  }
  const labels = oneLine(t.labels.join(", "), 200);
  const notes = notesBody(t.notes), repeat = repeatOf(t.notes);
  return {
    id: t.id, title, icon: done ? "check" : "kanban",
    ...(who ? { subtitle: who } : {}),
    tags: [...(due ? [{ text: due.label, ...(TONE[due.tone] ? { tone: TONE[due.tone] } : {}) }] : []), ...(column ? [{ text: column }] : [])],
    detail: {
      markdown: notes.length > NOTES_MAX ? `${notes.slice(0, NOTES_MAX)}…` : notes,
      facts: [{ label: "Column", value: column || "None" }, ...(t.due ? [{ label: "Due", value: t.due }] : []), ...(repeat ? [{ label: "Repeats", value: oneLine(capital(repeatWords(repeat)), 200) }] : []), ...(who ? [{ label: "Assigned to", value: who }] : []), ...(labels ? [{ label: "Labels", value: labels }] : [])],
    },
    actions,
  };
}

export function tasksScreen(data: BoardData, o: TasksOptions, now = Date.now()): LauncherAnswer {
  const today = dayString(new Date(now));
  // "My open tasks" is a to-do list: what is done is not in it.
  const filter = columnFilter(data, o);
  const tasks = (o.mine ? mineOf(data) : data.tasks).filter((t) => (!o.mine || !isDone(t, data)) && (filter.value === ALL || inColumn(t.column) === filter.value))
    .sort((a, b) => Number(isDone(a, data)) - Number(isDone(b, data)) || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.order - b.order)
    .slice(0, LAUNCHER_TASKS);
  return {
    screen: "list", placeholder: "Search tasks", search: "app", filter, items: tasks.map((t) => taskItem(t, data, o.personal, today)),
    empty: o.query ? { title: "No tasks match", text: "Try fewer words." } : filter.value !== ALL ? { title: "No tasks in this column" } : o.mine ? { title: "Nothing assigned to you is open" } : { title: "No tasks yet", text: "Add a task to start." },
  };
}
