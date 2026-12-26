// How the plan went (Labs, `labsPlanActual`): the times on a checklist's items. Each save of the model's checklist
// (`todo` replaces the list, `todo_update` edits it) carries the times of items it keeps and stamps the rest: when an
// item first appeared, when work on it started and when it was marked done. The items of a run's first list are its plan
// (`planned`); later ones were added along the way. Recorded always (a few numbers per item), read only by the lab
// (ui/planActualModel.ts). Never sent to the model: todoItemLine (core/virtual.ts) names none of these.
import type { TodoItem } from "./types";

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/**
 * `next` with times carried from `prev` (matched by id, else by the same text) and stamped at `at`. `firstOfRun` says this
 * is the run's first checklist: every item on it that is new counts as planned. A new copy; neither list is changed.
 */
export function stampTodo(prev: readonly TodoItem[] | undefined, next: readonly TodoItem[], at: number, firstOfRun: boolean): TodoItem[] {
  const before = prev ?? [];
  const used = new Set<number>();
  // When the checklist last changed: an item marked done with no recorded start is counted from here.
  const lastAt = before.reduce((m, i) => Math.max(m, ...[i.addedAt, i.startedAt, i.doneAt].filter(finite)), Number.NEGATIVE_INFINITY);
  return next.map((item) => {
    let k = item.id ? before.findIndex((p, n) => !used.has(n) && p.id === item.id) : -1;
    if (k < 0) k = before.findIndex((p, n) => !used.has(n) && p.text === item.text);
    const p = k >= 0 ? before[k] : undefined;
    if (k >= 0) used.add(k);
    const out: TodoItem = { ...item };
    delete out.addedAt; delete out.startedAt; delete out.doneAt; delete out.planned;
    out.addedAt = p && finite(p.addedAt) ? p.addedAt : at;
    if (p ? p.planned : firstOfRun) out.planned = true;
    const started = p && finite(p.startedAt) ? p.startedAt : undefined;
    if (started !== undefined) out.startedAt = started;
    else if (item.status === "in_progress") out.startedAt = at;
    else if (item.status === "done") out.startedAt = p ? Math.max(out.addedAt, finite(lastAt) ? Math.min(lastAt, at) : out.addedAt) : at;
    if (item.status === "done") out.doneAt = p?.status === "done" && finite(p.doneAt) ? p.doneAt : at;
    return out;
  });
}
