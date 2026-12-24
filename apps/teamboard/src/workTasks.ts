// The way back from linked work: which tasks a thing is on (`teamboard.work.tasks.v1`), so the app that has it open can say so.
// A note, a canvas or a session is asked about by name (`from`), as before; without a name, an app asks about a thing of its own,
// and which app that is comes from Mini alone. Pure: the worker reads the links and the board, each as the person asking.
import { assigneeKind } from "./core";
import type { BoardData } from "./core";
import type { Actor } from "@mini/sdk/worker";
import { NO_LINKS, isAddWorkApp, isSameWork, linksByTask, readBack } from "./linkedWork";
import type { Work } from "./linkedWork";
import { allLinks, isPrivate, privateThing } from "./privateWork";
import type { AnyLink, AnyLinksByTask, PrivateLink, PrivateWork } from "./privateWork";
import { thingIn } from "./taskLinks";
import { isDone } from "./widgets";

/** The most tasks one answer lists; `total` says how many there are. */
export const WORK_TASKS_MAX = 20;
export interface WorkTask { id: string; title: string; /** The column's name. */ column: string; done: boolean; /** Who has it, by name. */ assignee?: string }
export interface WorkTasks { tasks: WorkTask[]; total: number }

/** What is asked about: something the board shares, or something only this person has. */
export type Asked = Pick<Work, "from" | "back"> | Pick<PrivateWork, "app" | "back">;
const refuse = (message: string, code = "invalid_input") => Object.assign(new Error(message), { code });

/**
 * The thing asked about, read as strictly as one that arrives. Without `from` it is the calling app's own: nobody else, an agent
 * included, can ask what a person linked from another app.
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
  const read = isAddWorkApp(from) ? readBack(from, back) : null;
  if (!isAddWorkApp(from) || !read) throw refuse('"from" must be notes, canvas or creative, and "back" the view params that open the item there.');
  return { from, back: read };
}

/** The rows of a room as it is stored, without what was removed. */
export const roomEntries = (rows: Iterable<readonly [string, unknown]>): { id: string; value: unknown }[] =>
  [...rows].flatMap(([id, row]) => (row && typeof row === "object" && "value" in row && !("tomb" in row) ? [{ id, value: row.value }] : []));

const isSame = (l: AnyLink, asked: Asked): boolean => {
  if ("app" in asked) return isPrivate(l) && privateThing(l) === privateThing(asked);
  return !isPrivate(l) && l.from === asked.from && isSameWork(l, asked);
};
export const sharedLinks = (entries: readonly { id: string; value: unknown }[]): AnyLinksByTask => linksByTask(entries);
export const privateLinks = (links: readonly PrivateLink[]): AnyLinksByTask => allLinks(NO_LINKS, links);

/** Its tasks, open ones first, else as they were linked. A task that is gone is left out; the board is read only when there is a link. */
export async function tasksOfWork(asked: Asked, links: AnyLinksByTask, board: () => Promise<BoardData | null>): Promise<WorkTasks> {
  const at = new Map<string, number>();
  for (const [task, list] of links) {
    const link = list.find((l) => isSame(l, asked));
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
