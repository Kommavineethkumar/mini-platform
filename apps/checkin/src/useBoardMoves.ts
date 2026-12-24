// Changes a weekly review makes on the Board (`teamboard.task.update.v1`): one after another, each saying what became of it, and
// each to be taken back. Nothing is taken back over a change somebody else made in the meantime.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { readFailure } from "./blockerTasks";
import type { Context, Task } from "./core";
import { MOVE_ACTION } from "./reviewSources";
import { readBoard, type Client } from "./service";

/** What a task's date and labels are set to. A date of null takes it away. */
export interface Patch { due?: string | null; labels?: string[] }
/** `to` null: nothing on the board has to change. `said`: what a line says once it is done, "Moved to Monday, Dec 28". */
export interface Move { task: Task; to: Patch | null; said: string }
export interface Moved extends Move { is: "waiting" | "working" | "done" | "failed" | "undoing"; back: Patch; problem?: string }

export interface BoardMoves {
  moves: ReadonlyMap<string, Moved>;
  busy: boolean;
  /** What happened last, for a screen reader. */
  heard: string;
  move(list: readonly Move[]): void;
  undo(tasks: readonly string[]): void;
}

const same = (a: Patch, t: Task): boolean => (a.due === undefined || (a.due ?? null) === (t.due ?? null)) && (a.labels === undefined || a.labels.join("\n") === (t.labels ?? []).join("\n"));

/** `onChanged`: a task is now as the patch says, so what is on the page follows. */
export function useBoardMoves({ ctx, client, onChanged }: { ctx: Context; client: Client; onChanged(task: string, patch: Patch): void }): BoardMoves {
  const [moves, setMoves] = useState<ReadonlyMap<string, Moved>>(new Map()), [heard, setHeard] = useState("");
  const latest = useRef(moves), tail = useRef(Promise.resolve()), alive = useRef(true), changed = useRef(onChanged);
  changed.current = onChanged;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  /** The same project is still in front, so what is sent goes to its board. */
  const still = () => { const c = mini.context as Context | undefined; return !c || (c.workspace === ctx.workspace && c.project === ctx.project && c.account === ctx.account); };
  const put = (id: string, m: Moved | null) => {
    const next = new Map(latest.current);
    if (m) next.set(id, m); else next.delete(id);
    latest.current = next;
    if (alive.current) setMoves(next);
  };
  const queue = (work: () => Promise<void>) => { tail.current = tail.current.then(work, work); };
  const send = async (id: string, patch: Patch): Promise<string | null> => {
    if (!still()) return "Another project is open now.";
    try { await client.invoke(MOVE_ACTION, { id, ...patch }); changed.current(id, patch); return null; }
    catch (e) { const why = readFailure(e); return why.is === "refused" ? why.message : "Mini could not confirm it. Look on the Board before you try again."; }
  };

  const move: BoardMoves["move"] = list => {
    const fresh = list.filter(m => !["waiting", "working", "undoing", "done"].includes(latest.current.get(m.task.id)?.is ?? ""));
    for (const m of fresh) {
      const back: Patch = { ...(m.to?.due === undefined ? {} : { due: m.task.due ?? null }), ...(m.to?.labels ? { labels: m.task.labels ?? [] } : {}) };
      const row: Moved = { ...m, back, is: "waiting" };
      if (!m.to) { put(m.task.id, { ...row, is: "done" }); setHeard(`${m.task.title}: ${m.said}.`); continue; }
      const { to } = m;
      put(m.task.id, row);
      queue(async () => {
        put(m.task.id, { ...row, is: "working" });
        const problem = await send(m.task.id, to);
        put(m.task.id, problem ? { ...row, is: "failed", problem } : { ...row, is: "done" });
        if (alive.current) setHeard(problem ? `${m.task.title} was not changed. ${problem}` : `${m.task.title}: ${m.said}.`);
      });
    }
  };

  const undo: BoardMoves["undo"] = ids => {
    const list = ids.flatMap(id => { const m = latest.current.get(id); return m?.is === "done" ? [m] : []; });
    for (const m of list) if (m.to) put(m.task.id, { ...m, is: "undoing" }); else put(m.task.id, null);
    const sent = list.filter(m => m.to);
    if (!sent.length) return;
    queue(async () => {
      const now = still() ? await readBoard(client, ctx).catch(() => null) : null;
      let back = 0;
      for (const m of sent) {
        const there = now?.tasks.find(t => t.id === m.task.id);
        const problem = there && m.to && !same(m.to, there) ? "It has changed since, so it stays as it is." : await send(m.task.id, m.back);
        put(m.task.id, problem ? { ...m, is: "done", problem } : null);
        if (!problem) back++;
      }
      if (alive.current) setHeard(back ? `${back === 1 ? "1 task is" : `${back} tasks are`} as before.` : "Nothing was taken back.");
    });
  };
  return { moves, heard, move, undo, busy: [...moves.values()].some(m => ["waiting", "working", "undoing"].includes(m.is)) };
}
