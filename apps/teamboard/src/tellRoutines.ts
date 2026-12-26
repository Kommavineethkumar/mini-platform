// What the Board tells Recipes about, for a routine that waits for it (docs/design/cross-app-flow.md, "Apps to Recipes"): a task
// given to a bot, a task moved to another column, a task done. The task's id, title and column names; never its notes.
import type { BoardApi } from "./portal";
import { type Board, type Task, assignedTo, boardDoneColumn, isBotTask } from "./core";

export type Tell = (event: string, payload: Record<string, string>) => unknown;
type Was = Pick<Task, "column" | "assignee" | "assigneeLabel">;
type Shown = Board;

/** The events a saved change is worth. `was` is the task before it, or null for a new one. */
export function eventsOf(was: Was | null, now: Task, board: Shown | undefined): [string, Record<string, string>][] {
  const about = { taskId: now.id, title: now.title };
  const out: [string, Record<string, string>][] = [];
  if (isBotTask(now) && (!was || assignedTo(was) !== assignedTo(now))) out.push(["teamboard.task.assigned", { ...about, assignee: assignedTo(now) }]);
  if (was && was.column !== now.column) {
    const column = board?.columns.find((c) => c.id === now.column)?.name;
    out.push(["teamboard.task.moved", { ...about, ...(column ? { column } : {}) }]);
    if (board && now.column === boardDoneColumn(board)) out.push(["teamboard.task.done", about]);
  }
  return out;
}

/** The board's own calls, telling Recipes after a change is saved. What it tells never holds up or fails the change. */
export function telling(api: BoardApi, tell: Tell): BoardApi {
  let board: Shown | undefined;
  const seen = new Map<string, Was>();
  const note = (t: Task) => { seen.set(t.id, { column: t.column, assignee: t.assignee, assigneeLabel: t.assigneeLabel }); };
  const after = (id: string | null, t: Task): Task => {
    try {
      const was = id === null ? null : seen.get(id);
      // a task this view has not listed: what changed cannot be told
      if (was !== undefined) for (const [event, payload] of eventsOf(was, t, board)) void tell(event, payload);
      note(t);
    } catch { /* the change is saved */ }
    return t;
  };
  return {
    ...api,
    board: async (...a) => { const d = await api.board(...a); board = d.board; for (const t of d.tasks) note(t); return d; },
    createTask: async (...a) => after(null, await api.createTask(...a)),
    updateTask: async (...a) => after(a[0], await api.updateTask(...a)),
    moveTask: async (...a) => after(a[0], await api.moveTask(...a)),
  } as BoardApi;
}
