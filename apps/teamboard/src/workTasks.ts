// Linked work through the Board's actions. The way back: which tasks a thing is on (`teamboard.work.tasks.v1`), so the app that has
// it open can say so. A note, a canvas, a session, one of its cards or an event is asked about by name (`from`); without a name, an app asks
// about a thing of its own, and which app that is comes from Mini alone. The way in: the item a new task is made from
// (`teamboard.task.create.v1` `work`), kept as its link in the same step. Pure: the worker reads and writes the links and the
// board, each as the person asking.
import { assigneeKind } from "./core";
import type { BoardData } from "./core";
import type { Actor } from "@mini/sdk/worker";
import { NO_LINKS, WORK_APPS, WORK_PER_BOARD, isAddWorkApp, isSameWork, linkOf, linksByTask, readBack, readWork, stored } from "./linkedWork";
import type { Work } from "./linkedWork";
import { allLinks, privateThing } from "./privateWork";
import type { AnyLinksByTask, PrivateLink, PrivateWork } from "./privateWork";
import { thingIn } from "./taskLinks";
import { isDone } from "./widgets";

/** The most tasks one answer lists, unless the app names more it made itself; `total` says how many there are. */
export const WORK_TASKS_MAX = 20;
export interface WorkTask { id: string; title: string; /** The column's name. */ column: string; done: boolean; /** Who has it, by name. */ assignee?: string; /** The day it is due, YYYY-MM-DD. */ due?: string }
export interface WorkTasks { tasks: WorkTask[]; total: number; /** How many of all of them are finished. */ done: number }
/** The most tasks an app may name as ones it made itself. */
const MADE_MAX = 100;

/** What is asked about: something the board shares, or something only this person has. */
export type Asked = Pick<Work, "from" | "back"> | Pick<PrivateWork, "app" | "back">;
const refuse = (message: string, code = "invalid_input") => Object.assign(new Error(message), { code });

/**
 * The thing asked about, read as strictly as one that arrives. Without `from` it is the calling app's own: nobody else, an agent
 * included, can ask what a person linked from another app. Which tasks an event is on is said to Schedule and to the person alone.
 */
export function workAsked(input: unknown, caller: { actor: Actor; task?: unknown }): Asked {
  const { from, back } = (input ?? {}) as { from?: unknown; back?: unknown };
  if (from === undefined && back !== undefined) {
    const { actor } = caller;
    if (actor.kind !== "app" || caller.task) throw refuse('Only an app can ask about its own things. Say "from" for a note, a canvas or a Creative session.', "forbidden");
    const thing = thingIn(actor.appId, back);
    if (!thing) throw refuse('"back" must be {view, params}, as your app sent it with Add to a task.');
    return thing;
  }
  if (from === "schedule" && (caller.task || !(caller.actor.kind === "user" || (caller.actor.kind === "app" && caller.actor.appId === WORK_APPS.schedule.id)))) {
    throw refuse("Only Schedule can ask which tasks an event is on.", "forbidden");
  }
  const read = isAddWorkApp(from) ? readBack(from, back) : null;
  if (!isAddWorkApp(from) || !read) throw refuse('"from" must be notes, canvas, creative or schedule, and "back" the view params that open the item there.');
  return { from, back: read };
}

/** The tasks the app asking made itself and remembers by id (Notes: "Add to-dos to Board"). */
export const madeAsked = (input: unknown): string[] => {
  const { tasks } = (input ?? {}) as { tasks?: unknown };
  return (Array.isArray(tasks) ? tasks : []).filter((id): id is string => typeof id === "string" && id.length <= 200).slice(0, MADE_MAX);
};

/**
 * The item a new task is made from, read as strictly as one that arrives; undefined when none was given. An app may only name an
 * item of its own. Never an event: whether everyone on this board may see it is only known when the person adds it in Schedule.
 */
export function workGiven(input: unknown, app?: string): Work | undefined {
  if (input === undefined) return undefined;
  const keys = typeof input === "object" && input !== null ? Object.keys(input) : [];
  const work = keys.length === 3 ? readWork(input) : null;
  if (!work || !isAddWorkApp(work.from) || work.from === "schedule") throw Object.assign(new Error('"work" must be {from, title, back}: from notes, canvas or creative, a title of one line, and the view params that open the item there.'), { code: "invalid_input" });
  if (app !== undefined && WORK_APPS[work.from].id !== app) throw Object.assign(new Error('"work" must be an item of the app that asks.'), { code: "forbidden" });
  return work;
}

/** The room of links as the worker reaches it: every row as it is stored, and one more entry. */
export interface LinkStore { rows(): Promise<(readonly [string, unknown])[]>; put(key: string, value: unknown, rows: readonly (readonly [string, unknown])[]): Promise<void> }
/** Keeps the item on the task that was just made from it. False when it could not be kept: the task is there all the same. */
export async function keepWork(store: LinkStore, task: string, work: Work, at: number): Promise<boolean> {
  const link = linkOf(task, work, at);
  if (!link) return false;
  try {
    const rows = await store.rows();
    if (roomEntries(rows).length >= WORK_PER_BOARD) return false;
    await store.put(link.key, stored(link), rows);
    return true;
  } catch { return false; }
}

/** The rows of a room as it is stored, without what was removed. */
export const roomEntries = (rows: Iterable<readonly [string, unknown]>): { id: string; value: unknown }[] =>
  [...rows].flatMap(([id, row]) => (row && typeof row === "object" && "value" in row && !("tomb" in row) ? [{ id, value: row.value }] : []));

/** Whether a link, or a way back, leads to the thing asked about. */
export const isSame = (l: Asked, asked: Asked): boolean => {
  if ("app" in asked) return "app" in l && privateThing(l) === privateThing(asked);
  return !("app" in l) && l.from === asked.from && isSameWork(l, asked);
};
export const sharedLinks = (entries: readonly { id: string; value: unknown }[]): AnyLinksByTask => linksByTask(entries);
export const privateLinks = (links: readonly PrivateLink[]): AnyLinksByTask => allLinks(NO_LINKS, links);

/** Its tasks, those in `also` among them, open ones first, else as they were linked. A task that is gone is left out; the board is read only when there is a link. */
export async function tasksOfWork(asked: Asked, links: AnyLinksByTask, board: () => Promise<BoardData | null>, also: readonly string[] = []): Promise<WorkTasks> {
  const at = new Map<string, number>(also.map((id) => [id, 0]));
  for (const [task, list] of links) {
    const link = list.find((l) => isSame(l, asked));
    if (link) at.set(task, link.at);
  }
  const data = at.size ? await board() : null;
  if (!data) return { tasks: [], total: 0, done: 0 };
  const on = data.tasks.filter((t) => at.has(t.id)).map((t) => ({ t, done: isDone(t, data) }))
    .sort((a, b) => Number(a.done) - Number(b.done) || (at.get(a.t.id) ?? 0) - (at.get(b.t.id) ?? 0));
  const tasks = on.slice(0, Math.max(WORK_TASKS_MAX, also.length)).map(({ t, done }) => {
    const who = assigneeKind(t) ? t.assigneeLabel : null;
    return { id: t.id, title: t.title, column: data.board.columns.find((c) => c.id === t.column)?.name ?? t.column, done, ...(who ? { assignee: who } : {}), ...(t.due ? { due: t.due } : {}) };
  });
  return { tasks, total: on.length, done: on.filter((x) => x.done).length };
}
