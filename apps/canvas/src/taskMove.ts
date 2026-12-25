// Moving a task on its Board from its card on this one (useThings.tsx): the columns it can go to, as the Board's list names them, the
// one call that moves it, and what the person reads when it did not. The task's id, its new column and the one it was moved from are
// sent: when a teammate moved it in the meantime, the Board leaves it where they put it, also for Undo.
//
// The Board decides who may move it, whoever may change this board. The call is made as Canvas, for the person: Mini lets it through or
// asks them, by their own rules, and `mini.call` waits for that answer. A team's Board lets only a person finish a task, on the Board
// itself (`finishOnBoard`): that column opens the task there.
import { mini } from "@mini/sdk";
import { codeOf, type TaskPlace } from "./boardTasks";
import type { KnownThing } from "./things";

export const UPDATE_TASK = "teamboard.task.update.v1";
export interface TaskColumn { id: string; name: string; done?: true; /** Reached only on the Board itself. */ there?: true }
export interface TaskMoves { at: string; columns: readonly TaskColumn[] }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Where a task stands and could go, from what `teamboard.tasks.list.v1` answered; null when this person may not move it, or there is nowhere to. */
export function movesOf(answer: unknown, task: string): TaskMoves | null {
  const r = rec(answer), board = rec(r?.board), row = Array.isArray(r?.tasks) ? rec(r.tasks.find((t) => rec(t)?.id === task)) : null;
  if (!board || !row || board.readOnly === true || !Array.isArray(board.columns)) return null;
  const named = board.columns.flatMap((c) => { const o = rec(c), id = str(o?.id), name = str(o?.name); return id && name ? [{ id, name }] : []; });
  const at = named.find((c) => c.id === str(row.columnId))?.id, last = str(board.doneColumn) || named[named.length - 1]?.id;
  if (!at || named.length < 2) return null;
  return { at, columns: named.map((c) => ({ ...c, ...(c.id === last ? { done: true as const, ...(board.finishOnBoard === true ? { there: true as const } : {}) } : {}) })) };
}

/** The card of a task as it is once it stands in this column, until the Board is read again: what was late is not, once it is done. */
export function movedTo(state: KnownThing, to: TaskColumn): KnownThing {
  const { done: _, late, ...rest } = state, moves = state.moves && { ...state.moves, at: to.id };
  if (!to.done) return { ...rest, ...(late ? { late } : {}), state: to.name, ...(moves ? { moves } : {}) };
  return { ...rest, line: late ? state.line.slice(late.length).replace(/^ · /, "") : state.line, state: "Done", done: true, ...(moves ? { moves } : {}) };
}

/** Longer than a person takes to answer a question of Mini's, when their rules ask one. */
const MOVE_MS = 90_000;
export const moveTask = (task: string, column: string, from: string, place: Partial<TaskPlace> | null): Promise<unknown> =>
  mini.call(UPDATE_TASK, { id: task, column, base: { column: from } }, { ...(place?.workspace ? { context: { ...place, workspace: place.workspace } } : {}), timeoutMs: MOVE_MS });

/** Failures after which it may have moved all the same: only the answer was lost, so the Board is read again. */
export const unsure = (e: unknown): boolean => ["timeout", "network_error", "upstream_error"].includes(codeOf(e));
/** Why it did not move, in words. Mini's own messages name the action by its id, which says nothing to a person. */
export function notMoved(e: unknown): string {
  const not = "The task was not moved.", code = codeOf(e);
  if (code === "request_denied") return `${not} You did not allow it.`;
  if (code === "request_expired") return `${not} The question was not answered in time.`;
  if (unsure(e)) return "Board did not answer, so the task may not have moved. Look on the Board.";
  if (code === "denied_by_rule") return `${not} A rule in Mini does not let Canvas change your Board.`;
  if (code === "capability_not_granted" || code === "capability_not_declared") return `${not} Canvas is not allowed to use other apps. You can change that in Settings.`;
  if (code === "forbidden") return `${not} You can't change this Board.`;
  if (code === "conflict") return `${not} Someone changed it a moment ago.`;
  const said = str(e instanceof Error ? e.message : "").replace(/^(Error|worker_error):\s*/i, "").replace(/\s+/g, " ").slice(0, 200);
  return said ? `${not} ${said}${/[.?!]$/.test(said) ? "" : "."}` : `${not} Board did not say why.`;
}
