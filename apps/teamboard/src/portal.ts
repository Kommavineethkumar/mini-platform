// The one place that knows the portal's Team board API (docs/PORTAL_API.md § Team board).
// It talks through a `PortalClient`: the view uses the host proxy (`mini.portal.request`), the worker uses the
// `portal.api` capability. Both reach the same portal as the signed-in person.
import { bare, scopeBase } from "./core";
import type { SnapshotRequest } from "./snapshot";
import type { DecisionLinkKind, DecisionRecord, DecisionVersionIn, WorkDecision } from "./decisions";
import type { AssigneeIn, BoardData, BotMember, Comment, Ctx, Milestone, MyTask, Risk, SettingsLevel, Task, Template } from "./core";

export interface PortalClient {
  request<T = any>(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T>;
}

const enc = encodeURIComponent;
export function qs(o: Record<string, string | number | undefined | null>): string {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => `${enc(k)}=${enc(String(v))}`);
  return p.length ? `?${p.join("&")}` : "";
}

export const APP_ID = "dev.mini.teamboard";

export interface ListFilter { assignee?: string; column?: string; label?: string; q?: string; field?: string; milestone?: string }
/** `fields` are keyed by field id or name; the portal checks every value against the field's type. */
/** `assigneeLabel` names a bot assignee (`bot:<owner>/<botId>`); the portal ignores it for anyone else. */
export interface NewTask { title: string; notes?: string; column?: string; assignee?: AssigneeIn | null; assigneeLabel?: string; due?: string | null; milestoneId?: string | null; risk?: Risk | null; labels?: string[]; fields?: Record<string, unknown>; via?: string; viaApp?: string }
/** `force` lets a blocked task leave the first column anyway (the portal answers `409 blocked_by_dependencies` without it). */
export interface TaskPatch { base?: Partial<Task>; title?: string; notes?: string; column?: string; index?: number; assignee?: AssigneeIn | null; assigneeLabel?: string; due?: string | null; milestoneId?: string | null; risk?: Risk | null; labels?: string[]; fields?: Record<string, unknown>; force?: boolean; via?: string; viaApp?: string }
export interface MoveArgs { column: string; index?: number; force?: boolean }
export interface MilestoneIn { title: string; description?: string; dueDate?: string | null }
export interface MilestonePatch { title?: string; description?: string; dueDate?: string | null; status?: "open" | "closed" }

/** The task in an approval answer, when the portal sends one back (`{task}`). */
const taskIn = (r: unknown): Task | null => {
  const t = (r as { task?: Task } | null | undefined)?.task;
  return t && typeof t === "object" && typeof t.id === "string" ? t : null;
};

/** Where a board setting is stored: the whole organisation, one workspace, or one project. */
export interface LevelTarget { level: SettingsLevel; workspaceId?: string; projectId?: string }
export interface ApplyOptions extends LevelTarget { moveTasks?: boolean; resetBelow?: boolean; dryRun?: boolean }
export interface ApplyResult {
  applied?: { template: string; level: SettingsLevel };
  moves?: unknown[];
  dryRun?: boolean;
  overridesCleared?: number;
  config?: { values: Record<string, unknown> };
}
/** A 409 `columns_in_use` from the portal: tasks that would be left in columns the new setup does not have. */
export interface ColumnsInUse { reason: "columns_in_use"; boards?: { board: string; column: string; firstColumn: string; tasks: number }[]; columns?: { id?: string; name: string; tasks?: number }[] }
export function columnsInUse(e: unknown): ColumnsInUse | null {
  const d = (e as { detail?: ColumnsInUse } | null)?.detail;
  return d && d.reason === "columns_in_use" ? d : null;
}

export class NoBoardError extends Error {
  code = "invalid_input";
  constructor() {
    super("Team board works in an organisation workspace. Switch to one in the sidebar first.");
  }
}

function orgOf(ctx: Ctx): string {
  const org = bare(ctx.org);
  if (!org) throw new NoBoardError();
  return org;
}

/** The config endpoint of a level. The workspace and project come from the board's own ids when given, else the context. */
export function levelPath(ctx: Ctx, t: LevelTarget): string {
  if (t.level === "org") return `/orgs/${enc(orgOf(ctx))}/apps/${APP_ID}/config`;
  if (t.level === "workspace") return `/workspaces/${enc(t.workspaceId || bare(ctx.workspace))}/apps/${APP_ID}/config`;
  return `/projects/${enc(t.projectId || bare(ctx.project))}/apps/${APP_ID}/config`;
}

/** The projects of the context's workspace, for a caller that names one (docs/PORTAL_API.md § Projects). */
export const workspaceProjects = (c: PortalClient, ctx: Ctx): Promise<{ id: string; name: string }[]> =>
  c.request<{ projects?: { id: string; name: string }[] }>("GET", `/workspaces/${enc(bare(ctx.workspace))}/projects`)
    .then((r) => (r.projects ?? []).map((p) => ({ id: p.id, name: p.name })));

export function boardApi(c: PortalClient, ctx: Ctx) {
  const base = () => {
    const b = scopeBase(ctx);
    if (!b) throw new NoBoardError();
    return b;
  };
  return {
    board: (f: ListFilter = {}) => c.request<BoardData>("GET", `${base()}/board${qs({ ...f })}`),
    createTask: (t: NewTask) => c.request<{ task: Task }>("POST", `${base()}/tasks`, t).then((r) => r.task),
    updateTask: (id: string, patch: TaskPatch) => c.request<{ task: Task }>("PATCH", `/tasks/${enc(id)}`, patch).then((r) => r.task),
    /** `moveTask(id, "doing", 2)` or `moveTask(id, { column: "doing", index: 2, force: true })`. */
    moveTask: (id: string, to: string | MoveArgs, index?: number) => {
      const a: MoveArgs = typeof to === "string" ? { column: to, index } : to;
      const body: MoveArgs = { column: a.column, index: a.index };
      if (a.force) body.force = true;
      return c.request<{ task: Task }>("POST", `/tasks/${enc(id)}/move`, body).then((r) => r.task);
    },
    /** Milestones of the board's project, or of its workspace. `doneTasks` counts tasks in the last column. */
    milestones: () => c.request<{ milestones: Milestone[] }>("GET", `${base()}/milestones`).then((r) => r.milestones ?? []),
    createMilestone: (m: MilestoneIn) => c.request<{ milestone: Milestone }>("POST", `${base()}/milestones`, m).then((r) => r.milestone),
    updateMilestone: (id: string, p: MilestonePatch) => c.request<{ milestone: Milestone }>("PATCH", `/milestones/${enc(id)}`, p).then((r) => r.milestone),
    deleteMilestone: (id: string) => c.request("DELETE", `/milestones/${enc(id)}`),
    /** Makes `dependsOnTaskId` a blocker of `id`. A loop is refused with `400 invalid_input` (`detail.reason: "dependency_cycle"`). */
    addDependency: (id: string, dependsOnTaskId: string) => c.request<{ task: Task }>("POST", `/tasks/${enc(id)}/dependencies`, { dependsOnTaskId }).then((r) => r.task),
    removeDependency: (id: string, depId: string) => c.request<{ task: Task }>("DELETE", `/tasks/${enc(id)}/dependencies/${enc(depId)}`).then((r) => r.task),
    /** Approval before an agent runs a high risk task. The portal answers with the task when it supports approvals. */
    requestApproval: (id: string) => c.request("POST", `/tasks/${enc(id)}/request-approval`, {}).then(taskIn),
    approveTask: (id: string) => c.request("POST", `/tasks/${enc(id)}/approve`, {}).then(taskIn),
    rejectTask: (id: string) => c.request("POST", `/tasks/${enc(id)}/reject`, {}).then(taskIn),
    deleteTask: (id: string) => c.request("DELETE", `/tasks/${enc(id)}`),
    task: (id: string) => c.request<{ task: Task; comments: Comment[] }>("GET", `/tasks/${enc(id)}`),
    comments: (id: string) => c.request<{ comments: Comment[] }>("GET", `/tasks/${enc(id)}/comments`).then((r) => r.comments),
    addComment: (id: string, body: string, via?: string, parentId?: string) => c.request<{ comment: Comment }>("POST", `/tasks/${enc(id)}/comments`, { body, via, ...(parentId ? {parentId} : {}) }).then((r) => r.comment),
    /** A decision task's record: the version that applies now, every version, and the work reviewed under it (docs/PORTAL_API.md § Decision records). */
    decision: (taskId: string) => c.request<DecisionRecord>("GET", `/tasks/${enc(taskId)}/decision`),
    /** Suggests a new version; `baseVersion` is the approved version the writer was looking at. A stale base answers 409. */
    suggestDecision: (taskId: string, v: DecisionVersionIn) => c.request("POST", `/tasks/${enc(taskId)}/decision/versions`, v),
    /** The decision's owner or a project manager approves (superseding the current version) or declines a suggestion. */
    decideDecision: (taskId: string, version: number, verdict: "approve" | "decline") => c.request("POST", `/tasks/${enc(taskId)}/decision/versions/${version}/${verdict}`, {}),
    /** Records that a task or snapshot was reviewed under the decision's current version. */
    recordDecisionReview: (taskId: string, kind: DecisionLinkKind, id: string) => c.request("POST", `/tasks/${enc(taskId)}/decision/reviews`, { kind, id }),
    /** The decisions this task was reviewed under, with the version that applied then and the one that applies now. */
    taskDecisions: (taskId: string) => c.request<{ decisions: WorkDecision[] }>("GET", `/tasks/${enc(taskId)}/decisions`).then((r) => r.decisions),
    /** The board's effective setup (`values`), where each key comes from (`sources`) and what each level stores (`layers`). */
    config: () => c.request<{ values: Record<string, unknown>; sources: Record<string, string>; layers: Record<string, Record<string, unknown>> }>("GET", `${base()}/apps/${APP_ID}/config`),
    /** Writes (or, with `null`, clears) settings at one level. Unchanged keys are no-ops. */
    putConfig: (t: LevelTarget, values: Record<string, unknown>) => c.request("PUT", levelPath(ctx, t), { values }),
    templates: () => c.request<{ templates: Template[] }>("GET", `/orgs/${enc(orgOf(ctx))}/board-templates`).then((r) => r.templates),
    saveTemplate: (name: string, description: string | undefined, from: { workspaceId?: string; projectId?: string }) =>
      c.request<{ template: Template }>("POST", `/orgs/${enc(orgOf(ctx))}/board-templates`, { name, description, ...from }).then((r) => r.template),
    deleteTemplate: (id: string) => c.request("DELETE", `/orgs/${enc(orgOf(ctx))}/board-templates/${enc(id)}`),
    applyTemplate: (id: string, o: ApplyOptions) => c.request<ApplyResult>("POST", `/orgs/${enc(orgOf(ctx))}/board-templates/${enc(id)}/apply`, o),
    /** Shares a read-only picture of the board as filtered (docs/PORTAL_API.md § Shared snapshots). A secret in it is refused with `400 secret_detected`. */
    createSnapshot: (s: SnapshotRequest) => c.request<{ snapshot: { id: string; title: string } }>("POST", `/orgs/${enc(orgOf(ctx))}/snapshots`, s).then((r) => r.snapshot),
    /** Registered bots the caller may assign: their own, and others' whose work starts on its own for the caller. */
    botMembers: () => c.request<{ bots: BotMember[] }>("GET", `/orgs/${enc(orgOf(ctx))}/bots/members`).then((r) => r.bots ?? []),
    /** Tasks across the org's boards that the caller can read (the My tasks panel). */
    orgTasks: (f: ListFilter = {}) => {
      const org = bare(ctx.org);
      if (!org) throw new NoBoardError();
      return c.request<{ tasks: MyTask[] }>("GET", `/orgs/${enc(org)}/tasks${qs({ ...f })}`).then((r) => r.tasks);
    },
  };
}
export type BoardApi = ReturnType<typeof boardApi>;
