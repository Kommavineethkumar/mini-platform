// The way back from linked work: which tasks a note, a canvas or a session is on (`teamboard.work.tasks.v1`), so the app that has
// it open can say so. Pure: the worker reads the room and the board, each as the person asking.
import { assigneeKind } from "./core";
import type { BoardData } from "./core";
import { WORK_APPS, isSameWork, linksByTask, readBack } from "./linkedWork";
import type { Work, WorkApp } from "./linkedWork";
import { isDone } from "./widgets";

/** The most tasks one answer lists; `total` says how many there are. */
export const WORK_TASKS_MAX = 20;
export interface WorkTask { id: string; title: string; /** The column's name. */ column: string; done: boolean; /** Who has it, by name. */ assignee?: string }
export interface WorkTasks { tasks: WorkTask[]; total: number }

/** The thing asked about, read as strictly as one that arrives. */
export function workAsked(input: unknown): Pick<Work, "from" | "back"> {
  const { from, back } = (input ?? {}) as { from?: unknown; back?: unknown };
  const app = typeof from === "string" && Object.hasOwn(WORK_APPS, from) ? (from as WorkApp) : null;
  const read = app && readBack(app, back);
  if (!app || !read) throw Object.assign(new Error('"from" must be notes, canvas or creative, and "back" the view params that open the item there.'), { code: "invalid_input" });
  return { from: app, back: read };
}

/** The rows of a room as it is stored, without what was removed. */
export const roomEntries = (rows: Iterable<readonly [string, unknown]>): { id: string; value: unknown }[] =>
  [...rows].flatMap(([id, row]) => (row && typeof row === "object" && "value" in row && !("tomb" in row) ? [{ id, value: row.value }] : []));

/** Its tasks, open ones first, else as they were linked. A task that is gone is left out; the board is read only when there is a link. */
export async function tasksOfWork(work: Pick<Work, "from" | "back">, entries: readonly { id: string; value: unknown }[], board: () => Promise<BoardData | null>): Promise<WorkTasks> {
  const at = new Map<string, number>();
  for (const [task, links] of linksByTask(entries)) {
    const link = links.find((l) => l.from === work.from && isSameWork(l, work));
    if (link) at.set(task, link.at);
  }
  const data = at.size ? await board() : null;
  if (!data) return { tasks: [], total: 0 };
  const on = data.tasks.filter((t) => at.has(t.id)).map((t) => ({ t, done: isDone(t, data) }))
    .sort((a, b) => Number(a.done) - Number(b.done) || (at.get(a.t.id) ?? 0) - (at.get(b.t.id) ?? 0));
  const tasks = on.slice(0, WORK_TASKS_MAX).map(({ t, done }) => {
    const who = assigneeKind(t) ? t.assigneeLabel : null;
    return { id: t.id, title: t.title, column: data.board.columns.find((c) => c.id === t.column)?.name ?? t.column, done, ...(who ? { assignee: who } : {}) };
  });
  return { tasks, total: on.length };
}
