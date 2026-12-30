// "Mark the task done" after a commit (Labs, `labsTask` with `labsCommit`): the task moved to its board's done column on the person's
// press, and back again. The same rules and words as Focus has after a block (apps/focus/src/taskDone.ts): the board is read at every
// press, and the task is moved back only while it still stands where the press put it. Only the task's column is ever sent.
import { mini } from "@mini/sdk";
import type { TaskRef } from "./model";

const LIST = "teamboard.tasks.list.v1", MOVE = "teamboard.task.update.v1", MOST = 500;
export interface Column { id: string; name: string }
/** `onBoard`: a team finishes its tasks on the board itself (an app may not do it for a person), so the task is only opened there. */
export interface Standing { at: Column; done: Column; onBoard?: true }

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim() : "");

/** Where the task stands, or null: not on this board, a board without a done column, or one the person may not change. */
export function standingOf(answer: unknown, id: string): Standing | null {
  const { board, tasks } = rec(answer), b = rec(board), t = (Array.isArray(tasks) ? tasks : []).map(rec).find((x) => x.id === id);
  const columns = (Array.isArray(b.columns) ? b.columns : []).map((c): Column => ({ id: str(rec(c).id), name: str(rec(c).name) })).filter((c) => c.id);
  if (!t || b.readOnly === true || columns.length < 2) return null;
  const done = str(b.doneColumn) ? columns.find((c) => c.id === str(b.doneColumn)) : columns[columns.length - 1];
  const at = columns.find((c) => (str(t.columnId) ? c.id === str(t.columnId) : c.name === str(t.column)));
  return at && done ? { at, done, ...(b.finishOnBoard === true ? { onBoard: true as const } : {}) } : null;
}
export const isDone = (s: Standing): boolean => s.at.id === s.done.id;
/** Others see this board: its workspace is of an organisation. */
export const isShared = (at: { account?: string; workspace?: string } | null | undefined): boolean => !!at?.account && !at.workspace?.startsWith("local:");
export const herePlace = (): string => { const c = mini.context as Partial<Record<"account" | "org" | "workspace" | "project", string>>; return JSON.stringify([c.account, c.org, c.workspace, c.project]); };

/** After these the task may have moved all the same: the answer was lost on the way back. */
const unsure = (e: unknown): boolean => ["timeout", "upstream_error", "network_error"].includes(String(rec(e).code ?? (e as { code?: unknown } | null)?.code));
export function refusal(e: unknown, back: boolean, asking: boolean): string {
  const code = String((e as { code?: unknown } | null)?.code ?? ""), not = back ? "The task was not moved back" : "The task was not moved";
  if (code === "request_denied") return `${not}. You did not allow it.`;
  if (code === "request_expired" || (code === "timeout" && asking)) return `${not}. The request was not answered in time.`;
  if (unsure(e)) return `${not}. Board did not answer. Try again.`;
  if (code === "denied_by_rule") return `${not}. A rule in Mini does not let the Editor change your board.`;
  if (code === "capability_not_granted" || code === "capability_not_declared") return `${not}. The Editor is not allowed to use other apps. You can change that in Settings.`;
  const said = [...str((e as { message?: unknown } | null)?.message)].slice(0, 200).join("");
  return said ? `${not}. ${said}` : `${not}. Board did not say why.`;
}

const read = async (id: string): Promise<Standing | null> => standingOf(await mini.call<unknown>(LIST, { limit: MOST }), id);

/** What can be offered: the task's standing when it is open on a board the person can change; null for no offer. */
export async function offered(task: TaskRef): Promise<Standing | null> {
  try {
    const { actions } = rec(await mini.cap<unknown>("actions.invoke", "list", {})), ids = new Set((Array.isArray(actions) ? actions : []).map((a) => rec(a).id));
    if (!ids.has(LIST) || !ids.has(MOVE)) return null;
    const s = await read(task.id);
    return s && !isDone(s) ? s : null;
  } catch { return null; }
}

export type Moved = { is: "moved"; from: Column; to: Column } | { is: "not"; note: string } | { is: "failed"; problem: string };
/** One press. `back`: undo a move that went `from` … `to`. `asked`: the person's own answer is waited for in Requests. */
export async function move(task: TaskRef, back: { from: Column; to: Column } | null, asked: () => void, signal: AbortSignal): Promise<Moved> {
  const place = herePlace();
  let asking = false;
  try {
    const s = await read(task.id), gone: Moved = { is: "not", note: "The task is no longer on this board." };
    if (!s || herePlace() !== place) return gone;
    if (!back && isDone(s)) return { is: "not", note: `The task is already in ${s.done.name} on Board.` };
    if (back && s.at.id !== back.to.id) return { is: "not", note: `The task was moved to ${s.at.name} since, so it was left there.` };
    const from = s.at, to = back ? back.from : s.done;
    try {
      const r = await mini.invokeOrWait(MOVE, { id: task.id, column: to.id }, { signal, onPending: () => { asking = true; asked(); } });
      if (r.status === "denied") throw r.error;
    } catch (e) {
      const after = unsure(e) && herePlace() === place ? await read(task.id).catch(() => null) : null;
      if (after?.at.id !== to.id) throw e;
    }
    return { is: "moved", from, to };
  } catch (e) { return { is: "failed", problem: refusal(e, !!back, asking) }; }
}
