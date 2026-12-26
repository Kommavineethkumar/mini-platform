// The code of a task (Labs, `labsTask`): the tasks of the board in front, as `teamboard.tasks.list.v1` answers them. The reading and
// the order are pure; `askBoard` asks, and says in words why there is nothing to pick from.
import { mini } from "@mini/sdk";
import { isTaskId, type TaskRef } from "./model";

export const BOARD_APP = "dev.mini.teamboard";
const LIST = "teamboard.tasks.list.v1", MOST = 500;

/** `under`: under way, in a column after the first. */
export interface BoardTask extends TaskRef { column: string; due?: string; done: boolean; under: boolean; /** Who has it. */ who?: string }
/** `all`: every task of the board is in here, so one that is not is gone from it. */
export type Board = { kind: "asking" } | { kind: "tasks"; tasks: BoardTask[]; all: boolean } | { kind: "none"; why: string; todo: string; again: boolean };

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v.replace(/[\p{Cc}\s]+/gu, " ").trim() : "");
const day = (v: unknown): string | undefined => /^\d{4}-\d{2}-\d{2}/.exec(str(v))?.[0];

/** The tasks in the Board's answer, in the order they are offered: those under way, then the rest; dated ones first, by their date, and otherwise as on the board. Null for anything that is not an answer. */
export function tasksIn(answer: unknown): BoardTask[] | null {
  const { tasks, board } = rec(answer);
  if (!Array.isArray(tasks)) return null;
  const { columns: list, doneColumn } = rec(board), columns = (Array.isArray(list) ? list : []).map((c) => ({ id: str(rec(c).id), name: str(rec(c).name) }));
  // A board says which column is done, or the last one is; a board with a single column has none.
  const done = str(doneColumn) ? columns.findIndex((c) => c.id === str(doneColumn)) : columns.length > 1 ? columns.length - 1 : -1;
  const seen = new Set<string>(), later = "9999";
  return tasks.map(rec).flatMap((t): BoardTask[] => {
    const { id } = t, title = str(t.title);
    if (!isTaskId(id) || !title || seen.has(id)) return [];
    seen.add(id);
    const at = columns.findIndex((c) => (str(t.columnId) ? c.id === str(t.columnId) : c.name === str(t.column))), due = day(t.due), who = str(t.assignee).slice(0, 60);
    return [{ id, title, column: columns[at]?.name || str(t.column), ...(due ? { due } : {}), ...(who ? { who } : {}), done: at >= 0 && at === done, under: at > 0 && at !== done }];
  }).sort((a, b) => Number(b.under) - Number(a.under) || (a.due ?? later).localeCompare(b.due ?? later));
}

/** The task a new-task hand-off made, or null when the app that took it does not say. */
export function madeTask(output: unknown): TaskRef | null {
  const { task } = rec(output), { id } = rec(task), title = str(rec(task).title);
  return isTaskId(id) && title ? { id, title } : null;
}

/** The date in words: "due today", "was due 20 Dec". */
export function dueWords(due: string, now: number): string {
  const [y = 0, m = 1, d = 1] = due.split("-").map(Number), at = new Date(y, m - 1, d), today = new Date(now);
  const days = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86_400_000);
  if (days === 0) return "due today";
  if (days === 1) return "due tomorrow";
  const words = at.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(y === today.getFullYear() ? {} : { year: "numeric" }) });
  return `${days < 0 ? "was due" : "due"} ${words}`;
}

const OFF: Board = { kind: "none", why: "Board is not here to ask for its tasks.", todo: "Add it in the Library, or turn it on there, then try again.", again: true };
const FAILED: Board = { kind: "none", why: "Board did not say which tasks there are.", todo: "Open Board to see what is wrong, then try again.", again: true };

export async function askBoard(): Promise<Board> {
  // An action nobody offers is a failed request in Mini's log, so the list is read first; one that cannot be read stops nothing.
  const offered = rec(await mini.cap<unknown>("actions.invoke", "list", {}).catch(() => null)).actions;
  if (Array.isArray(offered) && !offered.some((a) => rec(a).id === LIST)) return OFF;
  try {
    const tasks = tasksIn(await mini.call<unknown>(LIST, { limit: MOST }));
    return tasks ? { kind: "tasks", tasks, all: tasks.length < MOST } : FAILED;
  } catch { return FAILED; }
}

export const openOnBoard = (id: string): void => { try { mini.ui.openView({ app: BOARD_APP, view: "main", params: { task: id } }); } catch { mini.ui.toastError("Board could not be opened. Try again."); } };
