// Finish the task from Focus (with either task lab): where the task a block came from stands on its board, and whether Focus may
// move it to the done column or back. Pure: FinishTask.tsx asks and draws.

export const TASKS_ACTION = "teamboard.tasks.list.v1";
export const UPDATE_ACTION = "teamboard.task.update.v1";
/** The most tasks one read of the board gives. */
export const READ_MAX = 500;

export type TaskNow =
  /** Not done yet, and Focus may move it to `done`. */
  | { is: "open"; from: Place; done: Place; updatedAt?: number }
  | { is: "done"; done: Place; updatedAt?: number }
  /** The board has a review before done, which belongs on the board. */
  | { is: "review" }
  | { is: "gone" }
  /** The board could not be read, or has no done column. */
  | { is: "unknown" };
export interface Place { id: string; name: string }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Where task `id` stands in what `teamboard.tasks.list.v1` answers for the whole board. */
export function taskNow(answer: unknown, id: string): TaskNow {
  const r = rec(answer), board = rec(r?.board);
  if (!r || !board || !Array.isArray(r.tasks)) return { is: "unknown" };
  const t = r.tasks.map(rec).find((x) => x?.id === id);
  if (!t) return { is: r.tasks.length >= READ_MAX ? "unknown" : "gone" };
  const columns = (Array.isArray(board.columns) ? board.columns : []).flatMap((c): Place[] => { const o = rec(c); return o && str(o.id) ? [{ id: str(o.id), name: str(o.name) || str(o.id) }] : []; });
  // The board names its done column only when it has a review workflow; without one the last column is done.
  const review = str(board.doneColumn);
  const done = review ? columns.find((c) => c.id === review) : columns.length > 1 ? columns[columns.length - 1] : undefined;
  const from = columns.find((c) => (str(t.columnId) ? c.id === str(t.columnId) : c.name === str(t.column)));
  if (!done || !from) return { is: "unknown" };
  const at = typeof t.updatedAt === "number" ? { updatedAt: t.updatedAt } : {};
  if (from.id === done.id) return { is: "done", done, ...at };
  return review ? { is: "review" } : { is: "open", from, done, ...at };
}

/** When a change was made, from what `teamboard.task.update.v1` answers. */
export function changedAt(output: unknown): number | undefined {
  const at = rec(rec(output)?.task)?.updatedAt;
  return typeof at === "number" ? at : undefined;
}

/** Whether the task still stands as Focus left it, so taking the move back undoes nothing of anyone else's. */
export const untouched = (now: TaskNow, movedAt: number | undefined): boolean => now.is === "done" && movedAt !== undefined && now.updatedAt === movedAt;
