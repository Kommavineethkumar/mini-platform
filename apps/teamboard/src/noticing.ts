// What this person changed on the board, noticed once the board has confirmed it: that is what starts the automatic steps (autoStep.ts).
// Pure, so that the worker can use it too.
import type { Happened } from "./autoStep";
import type { Task } from "./core";
import type { BoardApi, TaskPatch } from "./portal";

/** What of a change says it is the same one, whoever sends it on. */
export const markOf = (id: string, p: TaskPatch): string => JSON.stringify([id, p.column ?? null, p.due ?? null, p.labels ?? null, p.assignee ?? null, p.fields ?? null]);
/** Changes a step made that the board has not answered yet. */
export type Marks = Set<string>;

/** The board's own calls, saying what this person changed once it is saved. `known` is the task as the board had it. Never holds up or fails the change. */
export function noticing(api: BoardApi, known: (id: string) => Task | undefined, marks: Marks, tell: (h: Happened) => void): BoardApi {
  const say = (make: () => Happened | null) => { try { const h = make(); if (h) tell(h); } catch { /* the change is saved */ } };
  /** Only what was sent is this person's: the rest of the answer may be a teammate's. */
  const seen = (now: Task, before: Task, p: TaskPatch): Task => ({ ...now, ...(p.column !== undefined ? { column: before.column } : {}), ...(p.due !== undefined ? { due: before.due } : {}), ...(p.labels !== undefined ? { labels: before.labels } : {}), ...(p.assignee !== undefined ? { assignee: before.assignee, assigneeLabel: before.assigneeLabel } : {}) });
  return {
    ...api,
    createTask: async (...a) => { const task = await api.createTask(...a); say(() => (task?.id ? { task, was: null } : null)); return task; },
    updateTask: async (id, patch) => {
      const was = known(id), before = was && { ...was, ...patch.base } as Task, mark = markOf(id, patch), task = await api.updateTask(id, patch);
      if (!marks.delete(mark)) say(() => (before && task?.id === id ? { task, was: seen(task, before, patch) } : null));
      return task;
    },
    moveTask: async (id, to, index) => {
      const before = known(id), task = await api.moveTask(id, to, index);
      say(() => (before && task?.id === id ? { task, was: { ...task, column: before.column } } : null));
      return task;
    },
  };
}
