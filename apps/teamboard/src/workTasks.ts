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
export interface WorkTasks { tasks: WorkTask[]; total: number; /** How many of all of them are finished. */ done: number }
/** The most tasks an app may name as ones it made itself. */
const MADE_MAX = 100;

/** The thing asked about, read as strictly as one that arrives. */
export function workAsked(input: unknown): Pick<Work, "from" | "back"> {
  const { from, back } = (input ?? {}) as { from?: unknown; back?: unknown };
  const app = typeof from === "string" && Object.hasOwn(WORK_APPS, from) ? (from as WorkApp) : null;
  const read = app && readBack(app, back);
  if (!app || !read) throw Object.assign(new Error('"from" must be notes, canvas or creative, and "back" the view params that open the item there.'), { code: "invalid_input" });
  return { from: app, back: read };
}

/** The tasks the app asking made itself and remembers by id (Notes: "Add to-dos to Board"). */
export const madeAsked = (input: unknown): string[] => {
  const { tasks } = (input ?? {}) as { tasks?: unknown };
  return (Array.isArray(tasks) ? tasks : []).filter((id): id is string => typeof id === "string" && id.length <= 200).slice(0, MADE_MAX);
};

/** The rows of a room as it is stored, without what was removed. */
export const roomEntries = (rows: Iterable<readonly [string, unknown]>): { id: string; value: unknown }[] =>
  [...rows].flatMap(([id, row]) => (row && typeof row === "object" && "value" in row && !("tomb" in row) ? [{ id, value: row.value }] : []));

/** Its tasks, those in `also` among them, open ones first, else as they were linked. A task that is gone is left out; the board is read only when there is a link. */
export async function tasksOfWork(work: Pick<Work, "from" | "back">, entries: readonly { id: string; value: unknown }[], board: () => Promise<BoardData | null>, also: readonly string[] = []): Promise<WorkTasks> {
  const at = new Map<string, number>(also.map((id) => [id, 0]));
  for (const [task, links] of linksByTask(entries)) {
    const link = links.find((l) => l.from === work.from && isSameWork(l, work));
    if (link) at.set(task, link.at);
  }
  const data = at.size ? await board() : null;
  if (!data) return { tasks: [], total: 0, done: 0 };
  const on = data.tasks.filter((t) => at.has(t.id)).map((t) => ({ t, done: isDone(t, data) }))
    .sort((a, b) => Number(a.done) - Number(b.done) || (at.get(a.t.id) ?? 0) - (at.get(b.t.id) ?? 0));
  const tasks = on.slice(0, WORK_TASKS_MAX).map(({ t, done }) => {
    const who = assigneeKind(t) ? t.assigneeLabel : null;
    return { id: t.id, title: t.title, column: data.board.columns.find((c) => c.id === t.column)?.name ?? t.column, done, ...(who ? { assignee: who } : {}) };
  });
  return { tasks, total: on.length, done: on.filter((x) => x.done).length };
}
