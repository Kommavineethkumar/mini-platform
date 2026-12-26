// The task a finished block came from, on its board: whether it is still open, moving it to the board's done column when the
// person presses for it, and back again. Pure: TaskAfterBlock.tsx asks Board and draws. Only the task's column is ever sent.
import { boardOf, columnAt, str, type BoardColumn } from "./focusTasks";

export const MOVE_ACTION = "teamboard.task.update.v1";

/** Where the task stands now. `done` is the board's done column; a board with a single column has none. `onBoard`: a team finishes its tasks on the board itself, so Focus only opens it. */
export interface Standing { at: BoardColumn; done: BoardColumn; onBoard?: true }

/** The task in what `teamboard.tasks.list.v1` answers, or null when it is not there or the board has no done column. */
export function standingOf(answer: unknown, taskId: string): Standing | null {
  // Somebody who may only look at the board is not asked to move its tasks.
  if ((answer as { board?: { readOnly?: unknown } | null } | null)?.board?.readOnly === true) return null;
  const board = boardOf(answer);
  const t = board?.tasks.find((x) => str(x.id) === taskId);
  const at = t && board && columnAt(board.columns, t);
  return at && board.done ? { at, done: board.done, ...(board.onBoard ? { onBoard: true as const } : {}) } : null;
}

export const isDone = (s: Standing): boolean => s.at.id === s.done.id;

/** What the person reads when Board, Mini or a rule did not let the task move. `asking`: their own answer was waited for. `back`: it was on its way back. */
export function refusalWords(e: unknown, asking = false, back = false): string {
  const o = typeof e === "object" && e !== null ? (e as { code?: unknown; message?: unknown }) : {};
  const not = back ? "The task was not moved back" : "The task was not moved";
  if (o.code === "request_denied") return `${not}. You did not allow it.`;
  if (o.code === "request_expired" || (o.code === "timeout" && asking)) return `${not}. The request was not answered in time.`;
  if (unsure(e)) return `${not}. Board did not answer. Try again.`;
  // Mini's own message names the action by its id, which means nothing to a person.
  if (o.code === "denied_by_rule") return `${not}. A rule in Mini does not let Focus change your board.`;
  if (o.code === "capability_not_granted" || o.code === "capability_not_declared") return `${not}. Focus is not allowed to use other apps. You can change that in Settings.`;
  const said = [...str(o.message).replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim()].slice(0, 200).join("");
  return said ? `${not}. ${said}` : `${not}. Board did not say why.`;
}

/** Failures after which the task may have moved all the same: the answer was lost on the way back, so the board is read again. */
export const unsure = (e: unknown): boolean => ["timeout", "upstream_error", "network_error"].includes(String((e as { code?: unknown } | null)?.code));
