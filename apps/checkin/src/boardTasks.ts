// What the Board's tasks say to a check-in: which state each is in, the line written for it, and which task a written line
// means. Pure: service.ts reads the board.
import { sameWords } from "./checkinBody";
import { doneTask, isBlocked, type Task } from "./core";
import { dateWords, dayStart, plusDays } from "./days";

export interface Column { id: string; name?: string }
export interface BoardTasks { tasks: Task[]; columns: Column[]; doneColumn: string }
export type TaskState = "done" | "blocked" | "underway" | "todo";

/** Columns after the first that hold work nobody has begun (Backlog then To do; Ideas then Planned), as the Board itself tells them. */
const NOT_BEGUN = /^(?:to[ -]?do|planned|ready|next|up next|backlog|ideas?|queued?|later)$/i;

const text = (v: unknown): string => (typeof v === "string" ? v : "");
/** Whether a text is a real `YYYY-MM-DD` day. */
const realDay = (v: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) && plusDays(v, 0) === v;

/** The tasks in what a board answered, each with an id and a title, and nothing odd in the rest. Null when it is not a list. */
export function readTasks(v: unknown): Task[] | null {
  if (!Array.isArray(v)) return null;
  const seen = new Set<string>();
  return v.flatMap((x: unknown): Task[] => {
    const t = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const id = text(t.id), title = text(t.title).replace(/\s+/g, " ").trim(), due = text(t.due).slice(0, 10);
    if (!id || !title || seen.has(id)) return [];
    seen.add(id);
    return [{ ...t, id, title, column: text(t.column), columnId: text(t.columnId) || undefined, due: realDay(due) ? due : null,
      labels: Array.isArray(t.labels) ? t.labels.filter((l): l is string => typeof l === "string") : [],
      updatedAt: typeof t.updatedAt === "number" && Number.isFinite(t.updatedAt) ? t.updatedAt : undefined } as Task];
  });
}

export function stateOf(task: Task, board: Pick<BoardTasks, "columns" | "doneColumn">): TaskState {
  if (doneTask(task, board.doneColumn)) return "done";
  if (isBlocked(task)) return "blocked";
  const id = (task.columnId ?? task.column).toLowerCase(), at = board.columns.findIndex(c => c.id.toLowerCase() === id);
  const begun = board.columns.findIndex((c, i) => i > 0 && !NOT_BEGUN.test((c.name ?? c.id).trim()));
  return at > 0 && begun > 0 && at >= begun ? "underway" : "todo";
}

/** "was due Dec 20" once its date has passed, else nothing. `today` is a `YYYY-MM-DD` day. */
export const lateWords = (task: Task, today: string): string =>
  task.due && task.due < today ? `was due ${dateWords(dayStart(task.due), dayStart(today))}` : "";

// ------------------------------------------------------------------ which task a line means

/** Whether a line says this task's name. A title that starts with a number or a dash can read like a list mark, so both ways count. */
export const isCalled = (task: Pick<Task, "title">, line: string): boolean => [task.title, `- ${task.title}`].some(name => sameWords(name) === sameWords(line));

/**
 * The task a written line means, or null when that is not certain. The same words first (list marks, case and punctuation
 * aside). Else one name inside the other, word for word, when it is at least two words, most of the longer one, and only one
 * task fits. Of several tasks with the same name, the one last changed counts; `skip` leaves out tasks the line cannot mean.
 */
export function taskFor(line: string, tasks: readonly Task[], skip: (task: Task) => boolean = () => false): Task | null {
  const words = sameWords(line), latest = (list: Task[]) => [...list].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0] ?? null;
  const same = tasks.filter(t => isCalled(t, line));
  if (same.length) return latest(same.filter(t => !skip(t))) ?? latest(same);
  const clear = tasks.filter(t => !skip(t) && within(words, sameWords(t.title)));
  return clear.length === 1 ? clear[0] ?? null : null;
}

function within(a: string, b: string): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a], n = short.split(" ").length;
  return n >= 2 && n * 2 > long.split(" ").length && ` ${long} `.includes(` ${short} `);
}
