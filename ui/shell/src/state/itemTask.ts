// A task made from a message of an item's discussion (docs/design/collaboration-framework.md, "What comes of a discussion"). It goes
// on the board of the workspace or project the item is in, by the Portal's own route for a task, as the person who pressed; the
// Portal checks what they may do and whom they may give it to. Loaded with the discussion sheet.
import { signal } from "@preact/signals";
import type { CollabScope, Context, Message } from "@mini/types";
import { HostError, api, explain } from "../api/client";
import { TEAMBOARD_APP } from "./inboxLogic";
import { bareId } from "./itemDiscussions";
import { actor, type Actor } from "./itemDiscussionsLogic";
import { appById, openView } from "./store";
import { placePath } from "./starters";

/** The most a task's title may hold on the Portal, in characters. */
export const TASK_TITLE_MAX = 200;

/** Can a task be made here? Team Board has to be on: it is where the task is then found. */
export const canMakeTask = (scope: CollabScope): boolean => scope.kind !== "personal" && scope.capabilities.canWrite && appById.value.get(TEAMBOARD_APP)?.enabled === true;

/** Who can be given a task in this place, as its board says. */
export async function taskPeople(scope: CollabScope): Promise<Actor[]> {
  // The board's answer has its people beside its tasks: asked with a filter, it brings only a few of those.
  const r = await api.portal<{ people?: unknown }>(scope.account ?? "", "GET", `${placePath(scope)}/board?assignee=me`);
  return (Array.isArray(r?.people) ? r.people : []).map((p: { id?: unknown; name?: unknown; email?: unknown } | null) => actor(p?.id, p?.name || p?.email)).filter((p) => p !== null);
}

export interface MadeTask { id: string; title: string }
/** The tasks made in this window, by the message they came from. The Portal does not keep that, so it is gone with the window. */
export const madeTasks = signal<ReadonlyMap<string, MadeTask>>(new Map());

/** Make the task. Null when it is made, else why not. */
export async function makeTask(scope: CollabScope, m: Pick<Message, "id">, t: { title: string; notes: string; to: Actor | null }): Promise<string | null> {
  try {
    const r = await api.portal<{ task?: { id?: unknown } }>(scope.account ?? "", "POST", `${placePath(scope)}/tasks`, { title: t.title, notes: t.notes, ...(t.to ? { assignee: `user:${t.to.id}` } : {}) });
    if (typeof r?.task?.id !== "string") return UNSURE;
    madeTasks.value = new Map(madeTasks.peek()).set(m.id, { id: r.task.id, title: t.title });
    return null;
  } catch (e) {
    if (e instanceof HostError && e.status === 403) return "You can look at the tasks here but not add one.";
    // The Portal does not know a second try from a second task.
    return e instanceof HostError && e.code !== "upstream_error" && e.code !== "timeout" ? explain(e) : UNSURE;
  }
}
const UNSURE = "Mini lost the connection, so the task may have been made all the same. Look on the board before you try again.";

/** Open a task on its board. */
export function openTask(scope: CollabScope, id: string): boolean {
  const workspace = bareId(scope.workspaceId), project = scope.projectId ? bareId(scope.projectId) : undefined, org = scope.orgId ?? "", account = scope.account ?? "";
  const context: Context = { account, org, workspace: scope.workspaceId, ...(scope.projectId ? { project: scope.projectId } : {}) };
  return openView({ appId: TEAMBOARD_APP, viewId: "main", context, params: { account, org: bareId(org), workspace, project, task: id } }) !== null;
}
