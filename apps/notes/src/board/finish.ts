// A to-do ticked in its note, finished on Board too, and back. Only on the person's press, and only the task's column is sent.
// The board is read right before: a task that somebody moved or removed meanwhile is left as it is.
import { ID } from "./model";
import { TASKS, UPDATE, why, type BoardDeps } from "./send";

export interface Moved { id: string; /** The column it was in, by id. */ was: string }
export interface MovedAll { moved: Moved[]; /** Why the rest did not move, in words. */ no: string | null }

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
async function read(call: BoardDeps["call"]): Promise<{ done: string; at: Map<string, string> }> {
  const r = await call(TASKS, { limit: 500 });
  if (r.status !== "ok") throw r.status === "denied" ? r.error : { code: "request_expired" };
  const o = rec(r.output), board = rec(o.board), columns = Array.isArray(board.columns) ? board.columns : [];
  const done = typeof board.doneColumn === "string" ? board.doneColumn : rec(columns[columns.length - 1]).id;
  if (typeof done !== "string" || columns.length < 2 || !Array.isArray(o.tasks)) throw new Error("This board has no column for finished work.");
  return { done, at: new Map(o.tasks.map(rec).flatMap((t) => (typeof t.id === "string" && ID.test(t.id) && typeof t.columnId === "string" ? [[t.id, t.columnId] as const] : []))) };
}

/** `to(id)`: the column each goes to, or null to leave it where it is now. */
async function moveAll(call: BoardDeps["call"], ids: readonly string[], to: (id: string, now: string, done: string) => string | null, waiting?: (now: boolean) => void): Promise<MovedAll> {
  const moved: Moved[] = [];
  try {
    const { done, at } = await read(call);
    for (const id of ids) {
      const now = at.get(id), next = now === undefined ? null : to(id, now, done);
      if (now === undefined || next === null || next === now) continue;
      const r = await call(UPDATE, { id, column: next }, waiting);
      if (r.status !== "ok") throw r.status === "denied" ? r.error : { code: "request_expired" };
      moved.push({ id, was: now });
    }
    return { moved, no: null };
  } catch (e) { return { moved, no: why(e) }; }
}

/** Into the board's last column. One that is there already, or gone, is left alone. */
export const finishThere = (call: BoardDeps["call"], ids: readonly string[], waiting?: (now: boolean) => void): Promise<MovedAll> => moveAll(call, ids, (_id, _now, done) => done, waiting);
/** Back to where each was, unless it was moved since. */
export const reopenThere = (call: BoardDeps["call"], were: readonly Moved[], waiting?: (now: boolean) => void): Promise<MovedAll> => {
  const was = new Map(were.map((m) => [m.id, m.was]));
  return moveAll(call, [...was.keys()], (id, now, done) => (now === done ? was.get(id) ?? null : null), waiting);
};
