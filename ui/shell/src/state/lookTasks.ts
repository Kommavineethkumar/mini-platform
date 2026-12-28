// "Needs changes" on an item that is on a task of the Board (frame/ItemLook.tsx): one press writes it on the task, where whoever has the
// task is told. The Board is asked which tasks as the home page asks it (homeWork.ts), and only while somebody asks for changes. Nothing
// goes without the press, and what a teammate told the task already is not told again.
import type { HandoverComment } from "@mini/briefs/handover";
import type { CollabScope, Context } from "@mini/types";
import { itemLink } from "@mini/types/itemLink";
import { api, explain } from "../api/client";
import { askApp, canAsk } from "./askApp";
import { TEAMBOARD_APP } from "./crossSearch";
import { WORK_TASKS, readLinked, workAsk } from "./homeWork";
import { commentIn, holderOf, plainWords, type TaskNow } from "./inboxAnswerLogic";
import { bare } from "./inboxLogic";
import type { DiscussedItem } from "./itemDiscussionsLogic";
import { appById } from "./store";

/** The most tasks one press tells. */
const TASKS = 3;
export interface OnTask { id: string; title: string }
/** Somebody whose answer to the look is that it needs changes. */
export interface Asker { id: string; name: string }

const contextOf = (s: CollabScope): Context | null =>
  s.account && s.workspaceId ? { account: s.account, org: s.orgId, workspace: `${s.account}/${bare(s.workspaceId)}`, ...(s.projectId ? { project: bare(s.projectId) } : {}) } as Context : null;
const path = (id: string): string => `tasks/${encodeURIComponent(bare(id))}`;
const read = async (scope: CollabScope, id: string): Promise<{ task: TaskNow; comments: HandoverComment[] }> => {
  const r = await api.portal<{ task?: TaskNow; comments?: unknown[] }>(scope.account ?? "", "GET", path(id), undefined, { cache: "no-store" });
  return { task: r?.task ?? {}, comments: (Array.isArray(r?.comments) ? r.comments : []).flatMap((c) => commentIn(c) ?? []) };
};

const linkTo = (i: DiscussedItem): string => itemLink({ app: i.appId, key: i.key, workspace: i.scope.workspaceId, ...(i.scope.projectId ? { project: i.scope.projectId } : {}) }) ?? "";
/** The title says nothing to anybody by itself: an "@" in it is no mention, and it stays on one line. */
const named = (title: string): string => `“${plainWords(title).replace(/@/g, "@\u2060").slice(0, 120) || "This"}”`;
/**
 * Whom it is said to and who says it. Whoever has the task is told, unless that is the writer, or it is their own answer and nobody else's:
 * then the comment stands there for the others and tells them nothing they said themselves. `by`: everybody who asks for changes.
 */
export function whoHears(holder: { id: string; name?: string | null } | null, me: string | undefined, by: readonly Asker[]): { holder: typeof holder; says: string[] } {
  const others = by.filter((a) => a.id !== holder?.id), told = holder && holder.id !== me && (others.length || !by.length) ? holder : null;
  return { holder: told, says: (told ? others : by).filter((a) => a.id !== me).map((a) => a.name) };
}
/** The comment. `by`: who asks for changes besides the writer. */
export function changesBody(i: DiscussedItem, title: string, holder: string | undefined, by: readonly string[]): string {
  const says = by.length ? `, ${by.length === 1 ? "says" : "say"} ${new Intl.ListFormat("en").format(by.map((n) => n.replace(/@/g, "@\u2060")))}` : "", link = linkTo(i);
  return [`${holder ? `@{${holder}} ` : ""}${named(title)} needs changes${says}.`, link].filter(Boolean).join("\n");
}
/** Whether somebody told the task since this look was asked for. */
export const toldSince = (i: DiscussedItem, comments: readonly HandoverComment[], at: number): boolean => {
  const link = linkTo(i);
  return comments.some((c) => !c.from && c.createdAt >= at && /” needs changes[,.]/.test(c.body.split("\n")[0]) && (!link || c.body.trimEnd().endsWith(link)));
};

/** The tasks the item is on that have not heard of it yet: the open ones, or the finished ones when no other is there. */
export async function tasksToTell(i: DiscussedItem, title: string, at: number): Promise<OnTask[]> {
  const context = contextOf(i.scope), ask = context && canAsk(appById.peek().values(), TEAMBOARD_APP, WORK_TASKS) ? workAsk(i.appId, i.key, title, i.scope.key) : null;
  const on = context && ask ? await askApp(context, WORK_TASKS, { ...ask }, readLinked) : "none";
  if (typeof on !== "object") return [];
  const open = on.tasks.filter((t) => !t.done), list = (open.length ? open : on.tasks).slice(0, TASKS);
  const told = await Promise.all(list.map((t) => read(i.scope, t.id).then((r) => toldSince(i, r.comments, at), () => true)));
  return list.flatMap((t, n) => (told[n] ? [] : [{ id: t.id, title: t.title }]));
}

/** Writes it on each. `left`: those it did not reach, with why; trying again tells no task twice. */
export async function tellTasks(i: DiscussedItem, title: string, tasks: readonly OnTask[], at: number, by: readonly Asker[]): Promise<{ told: string[]; left: OnTask[]; error?: string }> {
  const told: string[] = [], left: OnTask[] = [];
  let error: string | undefined;
  for (const t of tasks) {
    try {
      const { task, comments } = await read(i.scope, t.id), { holder, says } = whoHears(holderOf(task), i.scope.self?.id, by);
      if (!toldSince(i, comments, at)) await api.portal(i.scope.account ?? "", "POST", `${path(t.id)}/comments`, { body: changesBody(i, title, holder?.id, says) });
      if (holder?.name) told.push(holder.name);
    } catch (e) { left.push(t); error ??= explain(e); }
  }
  return { told: [...new Set(told)], left, ...(error ? { error } : {}) };
}
