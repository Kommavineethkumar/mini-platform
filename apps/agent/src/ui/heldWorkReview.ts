import type { Mini } from "@mini/sdk";
import { addressParts, botAddress, collabScopeKey, type BotAddress, type CollabScope } from "@mini/types";
import { sha256Hex } from "../core/store";

export interface HeldWorkScope {
  account: string;
  orgId: string;
  portalWorkspaceId: string;
  projectId: string;
  owner: string;
  role: CollabScope["role"];
  key: string;
}

export interface HeldWorkRow {
  taskId: string;
  boardId: string;
  botId: string;
  assignee: BotAddress;
  title: string;
  run: string;
  digest: string;
}

export type HeldWorkList =
  | { scopeKey: string; at: "checking" | "unavailable" }
  | { scopeKey: string; at: "ready"; rows: HeldWorkRow[] };

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const id = (value: unknown): value is string =>
  typeof value === "string" && value !== "." && value !== ".." && /^[A-Za-z0-9._-]{1,128}$/.test(value);
const runId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value);
const hash = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const workStates: ReadonlySet<unknown> = new Set(["queued", "claimed", "running", "waiting_owner", "done", "failed"]);

/** Only a selected Portal project, with agreeing context sources, can show these owner-private snapshots. */
export function heldWorkScope(mini: Pick<Mini, "collab" | "context">): HeldWorkScope | undefined {
  try {
    const scope = mini.collab.scope(), context = mini.context;
    if (scope.kind !== "project" || scope.capabilities.canRead !== true
      || !id(scope.account) || !id(scope.orgId) || !id(scope.projectId) || !id(scope.self?.id)
      || scope.key !== collabScopeKey("project", scope)
      || context.account !== scope.account || context.org !== scope.orgId
      || context.workspace !== scope.workspaceId || context.project !== scope.projectId) return;
    const { account, orgId, workspaceId, projectId, role } = scope;
    // The Host uses account/workspace in Context; Portal task records carry the raw workspace id.
    const prefix = `${account}/`;
    if (!workspaceId.startsWith(prefix)) return;
    const portalWorkspaceId = workspaceId.slice(prefix.length);
    if (!id(portalWorkspaceId)) return;
    const owner = scope.self.id;
    return { account, orgId, portalWorkspaceId, projectId, owner, role,
      key: JSON.stringify([account, orgId, workspaceId, projectId, owner, role]) };
  } catch { return undefined; }
}

function exactProject(task: Record<string, unknown>, scope: HeldWorkScope): boolean {
  return task.orgId === scope.orgId && task.workspaceId === scope.portalWorkspaceId && task.projectId === scope.projectId;
}

function reportBody(value: unknown, digest: string): string | undefined {
  return typeof value === "string" && value.trim() && value.length <= 8000 && [...value].length <= 4000
    && sha256Hex(value) === digest ? value : undefined;
}

/** The queue carries report bodies, but only this strict, body-free projection is kept for this view. */
export function heldWorkRows(reply: unknown, scope: HeldWorkScope, localBots: ReadonlySet<string>): HeldWorkRow[] | undefined {
  if (!record(reply) || !Array.isArray(reply.tasks)) return;
  const tasks = reply.tasks as unknown[];
  const seen = new Set<string>(), duplicates = new Set<string>();
  for (const task of tasks) {
    if (!record(task) || !id(task.id)) return;
    if (seen.has(task.id)) duplicates.add(task.id);
    seen.add(task.id);
  }
  const rows: HeldWorkRow[] = [];
  for (const task of tasks) {
    if (!record(task) || !id(task.orgId) || !id(task.workspaceId) || (task.projectId !== null && !id(task.projectId))) return;
    if (!exactProject(task, scope)) continue;
    if (!record(task.work) || !workStates.has(task.work.state)) return;
    if (task.work.state !== "waiting_owner" || task.work.wait === "start") continue;
    if (task.work.wait !== "result") return;
    const a = addressParts(task.assignee);
    if (a?.kind !== "bot" || a.host !== null || a.owner !== scope.owner) return;
    const assignee = botAddress(scope.owner, a.bot);
    if (!assignee || task.assignee !== assignee) return;
    if (localBots.has(a.bot)) continue;
    const held = task.work.held;
    if (!id(task.id) || duplicates.has(task.id) || !id(task.boardId) || typeof task.title !== "string" || !task.title.trim()
      || !record(held) || !runId(held.run) || !hash(held.hash)
      || reportBody(held.body, held.hash) === undefined) return;
    rows.push({ taskId: task.id, boardId: task.boardId, botId: a.bot, assignee,
      title: task.title, run: held.run, digest: held.hash });
  }
  return rows;
}

/** Trust the current owner-only task-work read, never a previously listed or locally stored body. */
export function checkedHeldWorkBody(reply: unknown, scope: HeldWorkScope, row: HeldWorkRow): string | undefined {
  if (!record(reply) || !record(reply.task)) return;
  const t = reply.task;
  if (!exactProject(t, scope) || t.id !== row.taskId || t.boardId !== row.boardId || t.assignee !== row.assignee
    || !record(t.work) || t.work.state !== "waiting_owner" || t.work.wait !== "result"
    || !record(t.work.held) || t.work.held.run !== row.run || t.work.held.hash !== row.digest) return;
  return reportBody(t.work.held.body, row.digest);
}
