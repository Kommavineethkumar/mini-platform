// The one place that knows the portal's Team board API (docs/PORTAL_API.md § Team board).
// It talks through a `PortalClient`: the view uses the host proxy (`mini.portal.request`), the worker uses the
// `portal.api` capability. Both reach the same portal as the signed-in person.
import { MiniApiError } from "@mini/sdk";
import { bare, scopeBase } from "./core";
import type { DeletedTask, ProjectMade } from "./personal";
import type { ProjectPlan } from "./projectPlan";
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

/** A task somebody deleted from the board, still kept (docs/PORTAL_API.md § Deleted tasks). */
export interface GoneTask { id: string; title: string; comments: number; deletedAt: number; deletedBy: { id: string; name: string }; column: string | null; /** The caller may delete it for good. */ canForget: boolean }
export interface TaskDeletionReview { taskId: string; title: string; commentCount: number; reviewedDeletion: string }

export const APP_ID = "dev.mini.teamboard";

export interface ListFilter { assignee?: string; column?: string; label?: string; q?: string; field?: string; milestone?: string; /** `orgTasks` only: the newest this many. */ limit?: number }
/** `fields` are keyed by field id or name; the portal checks every value against the field's type. */
/** `assigneeLabel` names a bot assignee (`bot:<owner>/<botId>`); the portal ignores it for anyone else. */
export interface NewTask { title: string; notes?: string; column?: string; assignee?: AssigneeIn | null; assigneeLabel?: string; due?: string | null; milestoneId?: string | null; risk?: Risk | null; labels?: string[]; fields?: Record<string, unknown>; via?: string; viaApp?: string }
/** `force` lets a blocked task leave the first column anyway (the portal answers `409 blocked_by_dependencies` without it). */
export type ProposalField = "title" | "notes";
export type ProposalChoice = "left" | "right" | "keep_current";
export interface ProposalMeta { id: string; createdBy: { id: string; name: string }; createdAt: number }
export interface ProposalPreview {
  taskId: string; left: ProposalMeta; right: ProposalMeta; mergeRevision: string;
  safePatch: Partial<Record<ProposalField, string>>;
  conflicts: Array<{ field: ProposalField; current: string; left: string; right: string }>;
}
export interface ProposalApproval { leftId: string; rightId: string; mergeRevision: string; choices: Partial<Record<ProposalField, ProposalChoice>>; requestId?: string }
export interface ProposalApplyReceipt { taskId: string; requestId: string; mergeRevision: string; applied: boolean; recordedAt: number }
export interface ProposalTools {
  list(id: string): Promise<{ proposals: ProposalMeta[]; applyReceipts?: boolean }>;
  preview(id: string, leftId: string, rightId: string): Promise<ProposalPreview>;
  apply(id: string, body: ProposalApproval): Promise<{ applied: boolean; task?: Task; receipt?: ProposalApplyReceipt }>;
  receipt(id: string, request: string): Promise<ProposalApplyReceipt>;
  current(id: string): Promise<Task>;
}
export type CompletionReference = { revision: string } & (
  { availability: "current"; item: { kind: "issue" | "pull_request"; number: number; title: string; state: string } }
  | { availability: "disconnected" | "stale" | "no_access" }
);
export interface CompletionAuthority { workflowRevision: string; canComplete: boolean }
export interface AssignedAgentReviewPlan { id: string; digest: string; output: string; supportsChangeRequests?: boolean }
export interface AssignedAgentPlanSignoffScope {
  taskId: string; resultId: string; reviewerId: string; planDigest: string; workflowRevision: string; reviewedRevision: string;
}
function exactAssignedAgentSignoff(reply: unknown, expected: AssignedAgentPlanSignoffScope): true {
  const value = reply as { kind?: unknown; receipt?: Partial<AssignedAgentPlanSignoffScope> & { recordedAt?: number } } | null;
  const r = value?.receipt;
  if (value?.kind !== "text-plan-only" || !r || r.taskId !== expected.taskId || r.resultId !== expected.resultId
      || r.reviewerId !== expected.reviewerId || r.planDigest !== expected.planDigest || r.workflowRevision !== expected.workflowRevision
      || r.reviewedRevision !== expected.reviewedRevision || !Number.isSafeInteger(r.recordedAt) || (r.recordedAt ?? 0) <= 0) {
    throw new Error("Portal did not confirm this exact plan sign-off.");
  }
  return true;
}

export function planFeedback(text: string): string | null {
  const clean = text.replace(/\r\n/g,"\n").trim();
  return clean && new TextEncoder().encode(clean).length <= 2000 &&
    ![...clean].some(ch => /\p{Cc}/u.test(ch) && ch !== "\n" && ch !== "\t") ? clean : null;
}
function exactAssignedAgentChange(reply: unknown, expected: AssignedAgentPlanSignoffScope): string {
  const value = reply as { kind?: unknown; receipt?: Partial<AssignedAgentPlanSignoffScope> & { recordedAt?: number; feedback?: string } } | null;
  const r = value?.receipt;
  if (value?.kind !== "text-plan-changes-requested" || !r || r.taskId !== expected.taskId || r.resultId !== expected.resultId ||
    r.reviewerId !== expected.reviewerId || r.planDigest !== expected.planDigest || r.workflowRevision !== expected.workflowRevision ||
    r.reviewedRevision !== expected.reviewedRevision || !Number.isSafeInteger(r.recordedAt) || (r.recordedAt ?? 0) <= 0 ||
    typeof r.feedback !== "string" || planFeedback(r.feedback) !== r.feedback) {
    throw new Error("Portal did not confirm this exact plan change request.");
  }
  return r.feedback;
}

async function exactAssignedAgentPlan(reply: unknown, id: string, workflow: string, revision: string): Promise<AssignedAgentReviewPlan> {
  const value = reply as { taskId?: unknown; workflowRevision?: unknown; reviewedRevision?: unknown; supportsChangeRequests?: unknown; plan?: Partial<AssignedAgentReviewPlan> } | null;
  const plan = value?.plan;
  const error = () => new Error("Portal did not confirm an Agent plan for this exact review.");
  if (value?.taskId !== id || value.workflowRevision !== workflow || value.reviewedRevision !== revision
      || !plan || typeof plan.id !== "string" || !/^[A-Za-z0-9_.-]{1,160}$/.test(plan.id)
      || typeof plan.digest !== "string" || !/^[a-f0-9]{64}$/.test(plan.digest)
      || typeof plan.output !== "string" || !plan.output.trim()) throw error();
  const bytes = new TextEncoder().encode(plan.output);
  if (bytes.length > 16000) throw error();
  const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  if (digest !== plan.digest) throw error();
  return { id: plan.id, digest, output: plan.output, ...(value.supportsChangeRequests === true ? { supportsChangeRequests: true } : {}) };
}
export interface PublishedAgentRevision extends AssignedAgentReviewPlan {
  originalResultId: string;
  version: 2;
  publishedAt: number;
  supportsRevisionDecision: boolean;
}

async function exactPublishedAgentRevision(reply: unknown, expected: AssignedAgentPlanSignoffScope): Promise<PublishedAgentRevision> {
  const value = reply as { originalResultId?: unknown; version?: unknown; publishedAt?: unknown; supportsRevisionDecision?: unknown } | null;
  if (value?.originalResultId !== expected.resultId || value.version !== 2 || typeof value.publishedAt !== "number" ||
    !Number.isSafeInteger(value.publishedAt) || value.publishedAt <= 0) throw new Error("Portal did not return the exact published revision.");
  const plan = await exactAssignedAgentPlan(reply,expected.taskId,expected.workflowRevision,expected.reviewedRevision);
  if (plan.id === expected.resultId || plan.digest === expected.planDigest)
    throw new Error("Portal returned the original plan instead of its revision.");
  return {...plan,originalResultId:expected.resultId,version:2,publishedAt:value.publishedAt,
    supportsRevisionDecision:value.supportsRevisionDecision === true};
}

export interface PublishedAgentSuccessor extends AssignedAgentReviewPlan {
  originalResultId: string;
  parentId: string;
  version: 3;
  publishedAt: number;
  supportsRevisionDecision: boolean;
}

async function exactPublishedAgentSuccessor(reply: unknown, expected: AssignedAgentPlanSignoffScope,
  parent: PublishedAgentRevision): Promise<PublishedAgentSuccessor> {
  const v = reply as {kind?:unknown;version?:unknown;parentVersion?:unknown;parentId?:unknown;originalResultId?:unknown;
    publishedAt?:unknown;supportsRevisionDecision?:unknown} | null;
  if (v?.kind !== "assigned-plan-published-successor" || v.version !== 3 || v.parentVersion !== 2 || v.parentId !== parent.id ||
      v.originalResultId !== expected.resultId || typeof v.publishedAt !== "number" ||
      !Number.isSafeInteger(v.publishedAt) || v.publishedAt <= 0)
    throw new Error("Portal did not return this published version 3.");
  const plan = await exactAssignedAgentPlan(reply,expected.taskId,expected.workflowRevision,expected.reviewedRevision);
  if (plan.id === parent.id || plan.id === expected.resultId || plan.digest === parent.digest)
    throw new Error("Portal returned a different plan instead of the successor.");
  return {...plan,version:3,parentId:parent.id,originalResultId:expected.resultId,publishedAt:v.publishedAt,
    supportsRevisionDecision:v.supportsRevisionDecision === true};
}

export type RevisedPlanChoice = { decision: "signed-off"; feedback?: never } | { decision: "changes-requested"; feedback: string };

function exactRevisedPlanDecision(reply: unknown, expected: AssignedAgentPlanSignoffScope, revised: PublishedAgentRevision | PublishedAgentSuccessor): RevisedPlanChoice {
  type DecisionReceipt = Partial<AssignedAgentPlanSignoffScope> & {
    originalResultId?: string; draftId?: string; decision?: string; feedback?: unknown; recordedAt?: number;
  };
  const value = reply as { kind?: unknown; version?: unknown; parentId?: unknown; receipt?: DecisionReceipt } | null;
  const r = value?.receipt;
  if ((revised.version === 3 ? value?.kind !== "assigned-plan-successor-decision" || value.version !== 3 || value.parentId !== revised.parentId
    : value?.kind !== "revised-text-plan-decision" || value.version !== 2) || !r || r.taskId !== expected.taskId ||
    r.originalResultId !== expected.resultId || r.draftId !== revised.id || r.planDigest !== revised.digest ||
    r.reviewerId !== expected.reviewerId || r.workflowRevision !== expected.workflowRevision ||
    r.reviewedRevision !== expected.reviewedRevision || !Number.isSafeInteger(r.recordedAt) || (r.recordedAt ?? 0) <= 0) {
    throw new Error("Portal did not return the exact revised decision.");
  }
  if (r.decision === "signed-off" && r.feedback === null) return {decision:r.decision};
  if (r.decision === "changes-requested" && typeof r.feedback === "string" && planFeedback(r.feedback) === r.feedback)
    return {decision:r.decision,feedback:r.feedback};
  throw new Error("Portal did not return a recognised revised decision.");
}

export type AssignedPlanCompletion =
  | { status: "awaiting-publication" | "awaiting-decision" | "changes-requested" }
  | { status: "signed-off"; reviewedRevision: string };
export interface TaskReview { task: Task; reviewedRevision?: string; completionReviewedRevision?: string;
  completionReference?: CompletionReference; completionAuthority?: CompletionAuthority; assignedPlanCompletion?: AssignedPlanCompletion }
function readAssignedPlanCompletion(value: unknown, base?: string): AssignedPlanCompletion | undefined {
  if (value === undefined) return;
  const v = value as { status?: unknown; reviewedRevision?: unknown } | null;
  if (base && v?.status === "signed-off" && typeof v.reviewedRevision === "string" &&
      /^[a-f0-9]{64}$/.test(v.reviewedRevision) && v.reviewedRevision !== base)
    return { status:v.status, reviewedRevision:v.reviewedRevision };
  if (base && (v?.status === "awaiting-publication" || v?.status === "awaiting-decision" || v?.status === "changes-requested")
      && v.reviewedRevision === undefined) return { status:v.status };
  throw new Error("Portal did not confirm the assigned plan's completion status.");
}

export type CoverageStatus = "offered" | "accepted" | "declined" | "withdrawn" | "expired" | "invalidated" | "completed";
export interface CoverageSubmission {
  toUserId: string; requestId: string; workflowRevision: string; reviewedTaskRevision: string;
}

export interface CoverageOffer {
  id: string; taskId: string; offeredBy: string; offeredTo: string; workflowRevision: string;
  expiresAt: number; status: CoverageStatus;
}

function coverageOffer(value: unknown, taskId: string, offerId?: string): CoverageOffer {
  if (!value || typeof value !== "object") throw new Error("Portal did not confirm the review offer.");
  const { id, taskId: task, offeredBy, offeredTo, workflowRevision, expiresAt, status } = value as CoverageOffer;
  if (typeof id !== "string" || !id || task !== taskId || (offerId !== undefined && id !== offerId)
      || typeof offeredBy !== "string" || !offeredBy || typeof offeredTo !== "string" || !offeredTo
      || typeof workflowRevision !== "string" || !workflowRevision || !Number.isFinite(expiresAt)
      || !["offered", "accepted", "declined", "withdrawn", "expired", "invalidated", "completed"].includes(status)) {
    throw new Error("Portal did not confirm the exact review offer.");
  }
  return { id, taskId: task, offeredBy, offeredTo, workflowRevision, expiresAt, status };
}

function readCompletionReference(value: unknown): CompletionReference | undefined {
  if (value === undefined) return undefined; // Older Portal or no reference on this task.
  const error = () => new Error("Portal did not confirm a readable linked review. Refresh before closing this task.");
  if (!value || typeof value !== "object") throw error();
  const { revision, availability, item } = value as Record<string, unknown>;
  if (typeof revision !== "string" || !/^[a-f0-9]{64}$/.test(revision)) throw error();
  if (availability === "disconnected" || availability === "stale" || availability === "no_access") {
    return { revision, availability };
  }
  if (availability !== "current" || !item || typeof item !== "object") throw error();
  const { kind, number, title, state } = item as Record<string, unknown>;
  if ((kind !== "issue" && kind !== "pull_request") || typeof number !== "number" || !Number.isSafeInteger(number) || number < 1
    || typeof title !== "string" || !title.trim() || title.length > 512
    || typeof state !== "string" || state.length > 64) throw error();
  return { revision, availability, item: { kind, number, title, state } };
}
export interface CompletionReceipt { column: string; receipt: { recordedAt: number } | null }
export interface TaskPatch { base?: Partial<Task> & { was?: number }; reviewedRevision?: string; title?: string; notes?: string; column?: string; workflowRevision?: string; index?: number; /** As on `MoveArgs`. */ above?: string; assignee?: AssigneeIn | null; assigneeLabel?: string; due?: string | null; milestoneId?: string | null; risk?: Risk | null; labels?: string[]; fields?: Record<string, unknown>; force?: boolean; via?: string; viaApp?: string }
export interface MoveArgs { column: string; index?: number; /** The task it was put right under. It says the place while it is in the column, `index` otherwise: a teammate may have changed the column since. */ above?: string; force?: boolean; workflowRevision?: string }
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
  applied?: { template: string; level: SettingsLevel; scopeId: string };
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
    super("Board works in a team workspace. Switch to one in the sidebar first.");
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

/** What was sent and never answered, by what it said: its own key, and when. The portal may well have it. */
const unanswered = new Map<string, { key: string; at: number }>();
const UNANSWERED_MS = 60 * 60_000, UNANSWERED_MAX = 50;
/**
 * Sends something new with a key of its own (`clientId`). Sent again word for word after an answer that was lost, it goes with the
 * key it had, so the portal answers with the one it made instead of making a second. An older portal takes no notice of it.
 */
async function once<T>(path: string, body: object, send: (body: object) => Promise<T>): Promise<T> {
  const what = `${path} ${JSON.stringify(body)}`, before = unanswered.get(what), now = Date.now();
  // Taken out while it is on its way: two of the same words sent on purpose, one beside the other, are two.
  unanswered.delete(what);
  const key = before && now - before.at < UNANSWERED_MS ? before.key : `tb-${now.toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  try { return await send({ ...body, clientId: key }); }
  catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    if (code === "upstream_error" || code === "network_error" || code === "timeout") {
      const [oldest] = unanswered.keys();
      if (unanswered.size >= UNANSWERED_MAX && oldest !== undefined) unanswered.delete(oldest);
      unanswered.set(what, { key, at: now });
    }
    throw e;
  }
}

export function boardApi(c: PortalClient, ctx: Ctx) {
  const base = () => {
    const b = scopeBase(ctx);
    if (!b) throw new NoBoardError();
    return b;
  };
  return {
    board: (f: ListFilter = {}) => c.request<BoardData>("GET", `${base()}/board${qs({ ...f })}`),
    createTask: async (t: NewTask) => { const path = `${base()}/tasks`; return (await once(path, t, (body) => c.request<{ task: Task }>("POST", path, body))).task; },
    proposals: {
      list: (id) => c.request<Awaited<ReturnType<ProposalTools["list"]>>>("GET", `/tasks/${enc(id)}/edit-proposals`),
      preview: (id, leftId, rightId) => c.request<ProposalPreview>("POST", `/tasks/${enc(id)}/edit-proposals/preview`, { leftId, rightId }),
      apply: (id, body) => c.request<Awaited<ReturnType<ProposalTools["apply"]>>>("POST", `/tasks/${enc(id)}/edit-proposals/apply`, body),
      receipt: (id, request) => c.request<ProposalApplyReceipt>("GET", `/tasks/${enc(id)}/edit-proposals/apply-receipts/${enc(request)}`),
      current: (id) => c.request<{ task: Task }>("GET", `/tasks/${enc(id)}`).then(r => r.task),
    } satisfies ProposalTools,
    reviewCoverage: {
      read: (id: string) => c.request<{ reviewCoverage?: number; offer?: unknown }>("GET", `/tasks/${enc(id)}/review-coverage`)
        .then(r => r?.reviewCoverage === 2 ? { offer:r.offer === null ? null : coverageOffer(r.offer, id) } : null),
      checkSent: async (id: string, sender: string, pending: CoverageSubmission): Promise<CoverageOffer | null> => {
        const missing = Symbol();
        const reply = await c.request<{ requestId?: string; reviewedTaskRevision?: string; offer?: unknown }>(
          "GET", `/tasks/${enc(id)}/review-coverage/requests/${enc(pending.requestId)}`).catch((error: unknown): typeof missing => {
          if (error instanceof MiniApiError && error.status === 404 && error.code === "not_found"
              && error.message === "Review coverage request not found.") return missing;
          throw error;
        });
        if (reply === missing) return null;
        const row = coverageOffer(reply?.offer, id);
        if (reply.requestId !== pending.requestId || reply.reviewedTaskRevision !== pending.reviewedTaskRevision
          || row.offeredBy !== sender || row.offeredTo !== pending.toUserId || row.workflowRevision !== pending.workflowRevision) {
          throw new Error("Portal did not confirm this exact sent offer.");
        }
        return row;
      },
      offer: (id: string, body: CoverageSubmission) =>
        c.request<{ offer: unknown }>("POST", `/tasks/${enc(id)}/review-coverage`, body)
          .then(r => coverageOffer(r?.offer, id)),
      withdraw: (id: string, offer: string) => c.request<{ offer: unknown }>(
        "POST", `/tasks/${enc(id)}/review-coverage/${enc(offer)}/decision`, { decision: "withdraw" })
        .then(r => coverageOffer(r?.offer, id, offer)),
      exact: (id: string, offer: string) => c.request<{ offer: unknown }>("GET", `/tasks/${enc(id)}/review-coverage/${enc(offer)}`)
        .then(r => coverageOffer(r?.offer, id, offer)),
      accept: (id: string, offer: string, reviewedTaskRevision: string) => c.request<{ offer: unknown }>(
        "POST", `/tasks/${enc(id)}/review-coverage/${enc(offer)}/accept`, { reviewedTaskRevision })
        .then(r => coverageOffer(r?.offer, id, offer)),
      decline: (id: string, offer: string) => c.request<{ offer: unknown }>(
        "POST", `/tasks/${enc(id)}/review-coverage/${enc(offer)}/decision`, { decision: "decline" })
        .then(r => coverageOffer(r?.offer, id, offer)),
    },
    readTaskReview: (id: string) => c.request<TaskReview>("GET", `/tasks/${enc(id)}`).then((reply) => {
      const completionReference = readCompletionReference(reply?.completionReference);
      const { task, reviewedRevision, completionReviewedRevision, completionAuthority } = reply;
      if (completionReviewedRevision !== undefined && (typeof completionReviewedRevision !== "string"
          || !/^[a-f0-9]{64}$/.test(completionReviewedRevision) || !completionAuthority)) {
        throw new Error("Portal did not confirm the exact version for completion.");
      }
      if (completionAuthority !== undefined && (!completionAuthority || typeof completionAuthority.canComplete !== "boolean"
          || typeof completionAuthority.workflowRevision !== "string" || !completionAuthority.workflowRevision)) {
        throw new Error("Portal did not confirm who can complete this review.");
      }
      const assignedPlanCompletion = readAssignedPlanCompletion(reply.assignedPlanCompletion,
        completionAuthority?.canComplete ? completionReviewedRevision : undefined);
      return { task, ...(assignedPlanCompletion ? { assignedPlanCompletion } : {}), ...(reviewedRevision !== undefined ? { reviewedRevision } : {}), ...(completionReference ? { completionReference } : {}),
        ...(completionAuthority ? { completionAuthority } : {}),
        ...(completionReviewedRevision !== undefined ? { completionReviewedRevision } : {}) };
    }),
    readAssignedAgentReviewPlan: (id: string, workflow: string, revision: string) =>
      c.request<unknown>("GET", `/tasks/${enc(id)}/assigned-agent/review-plan`)
        .then((reply) => exactAssignedAgentPlan(reply, id, workflow, revision),
          (error) => {
            if (error instanceof MiniApiError && error.status === 404) return null;
            throw error;
          }),
    assignedAgentPlanSignoff: (method: "GET" | "POST", scope: AssignedAgentPlanSignoffScope) =>
      c.request<unknown>(method, `/tasks/${enc(scope.taskId)}/assigned-agent/review-plan/${enc(scope.resultId)}/sign-off`,
        method === "POST" ? { acknowledgment: "text-plan-only", planDigest: scope.planDigest,
          workflowRevision: scope.workflowRevision, reviewedRevision: scope.reviewedRevision } : undefined)
        .then((reply) => exactAssignedAgentSignoff(reply, scope), (error) => {
          if (method === "GET" && error instanceof MiniApiError && error.status === 404) return false;
          throw error;
        }),
    assignedRevisedPlanDecision: (scope: AssignedAgentPlanSignoffScope, revised: PublishedAgentRevision, input?: RevisedPlanChoice) =>
      c.request<unknown>(input ? "POST" : "GET", `/tasks/${enc(scope.taskId)}/assigned-agent/review-plan/${enc(scope.resultId)}` +
        `/published-revision/${enc(revised.id)}/decision`, input ? {
          ...input, acknowledgment:input.decision === "signed-off" ? "revised-text-plan-only" : "revised-text-plan-changes",
          planDigest:revised.digest, workflowRevision:scope.workflowRevision, reviewedRevision:scope.reviewedRevision,
        } : undefined).then(reply => exactRevisedPlanDecision(reply,scope,revised), error => {
          if (!input && error instanceof MiniApiError && error.status === 404) return null;
          throw error;
        }),
    readPublishedAgentSuccessor: (scope: AssignedAgentPlanSignoffScope, parent: PublishedAgentRevision) =>
      c.request<unknown>("GET", `/tasks/${enc(scope.taskId)}/assigned-agent/review-plan/${enc(scope.resultId)}/published-revision/${enc(parent.id)}/successor`)
        .then(reply => exactPublishedAgentSuccessor(reply,scope,parent), error => {
          if (error instanceof MiniApiError && error.status === 404) return null;
          throw error;
        }),
    assignedSuccessorDecision: (scope: AssignedAgentPlanSignoffScope, successor: PublishedAgentSuccessor, input?: RevisedPlanChoice) =>
      c.request<unknown>(input ? "POST" : "GET", `/tasks/${enc(scope.taskId)}/assigned-agent/review-plan/${enc(scope.resultId)}` +
        `/published-revision/${enc(successor.parentId)}/successor/${enc(successor.id)}/decision`, input ? {
          ...input, acknowledgment: input.decision === "signed-off" ? "successor-text-plan-only" : "successor-text-plan-changes",
          planDigest:successor.digest,workflowRevision:scope.workflowRevision,reviewedRevision:scope.reviewedRevision,
        } : undefined).then(reply => exactRevisedPlanDecision(reply,scope,successor), error => {
          if (!input && error instanceof MiniApiError && error.status === 404) return null;
          throw error;
        }),
    readPublishedAgentRevision: (scope: AssignedAgentPlanSignoffScope) =>
      c.request<unknown>("GET", `/tasks/${enc(scope.taskId)}/assigned-agent/review-plan/${enc(scope.resultId)}/published-revision`)
        .then(reply => exactPublishedAgentRevision(reply,scope), error => {
          if (error instanceof MiniApiError && error.status === 404) return null;
          throw error;
        }),
    assignedAgentPlanChange: (method: "GET" | "POST", scope: AssignedAgentPlanSignoffScope, feedback?: string) =>
      c.request<unknown>(method, `/tasks/${enc(scope.taskId)}/assigned-agent/review-plan/${enc(scope.resultId)}/request-changes`,
        method === "POST" ? { acknowledgment:"text-plan-changes", feedback, planDigest:scope.planDigest,
          workflowRevision:scope.workflowRevision, reviewedRevision:scope.reviewedRevision } : undefined)
        .then(reply => exactAssignedAgentChange(reply,scope), error => {
          if (method === "GET" && error instanceof MiniApiError && error.status === 404) return null;
          throw error;
        }),
    readCompletionReceipt: (id: string, taskRevision: string, workflowRevision: string) =>
      c.request<CompletionReceipt>("GET", `/tasks/${enc(id)}/completion-receipt${qs({ taskRevision, workflowRevision })}`)
        .then((reply) => {
          if (typeof reply?.column !== "string" || !reply.column ||
              (reply.receipt !== null && !Number.isFinite(reply.receipt?.recordedAt))) {
            throw new Error("Portal did not return a completion receipt status.");
          }
          return reply;
        }),
    updateTask: async (id: string, patch: TaskPatch): Promise<Task> => {
      for (let p = patch, tries = 0; ; tries++) {
        try { return (await c.request<{ task: Task }>("PATCH", `/tasks/${enc(id)}`, p)).task; }
        catch (e) {
          // Labels are a set: what two people added or took away at once is joined, and nobody has to choose between two lists.
          const labels = tries < 3 && !patch.reviewedRevision ? labelsJoined(e, patch) : null;
          if (!labels) throw e;
          p = { ...patch, ...labels };
        }
      }
    },
    /** `moveTask(id, "doing", 2)` or `moveTask(id, { column: "doing", index: 2, force: true })`. */
    moveTask: (id: string, to: string | MoveArgs, index?: number) => {
      const a: MoveArgs = typeof to === "string" ? { column: to, index } : to;
      const body: MoveArgs = { column: a.column, index: a.index };
      if (a.above) body.above = a.above;
      if (a.force) body.force = true;
      if (a.workflowRevision) body.workflowRevision = a.workflowRevision;
      return c.request<{ task: Task }>("POST", `/tasks/${enc(id)}/move`, body).then((r) => r.task);
    },
    /** Milestones of the board's project, or of its workspace. `doneTasks` counts tasks in the last column. */
    milestones: () => c.request<{ milestones: Milestone[] }>("GET", `${base()}/milestones`).then((r) => r.milestones ?? []),
    createMilestone: (m: MilestoneIn) => c.request<{ milestone: Milestone }>("POST", `${base()}/milestones`, m).then((r) => r?.milestone),
    /** `base`: what was shown in the fields of `p`; one that a teammate changed since is refused (`newerValues`). */
    updateMilestone: (id: string, p: MilestonePatch, base?: MilestonePatch) => c.request<{ milestone: Milestone }>("PATCH", `/milestones/${enc(id)}`, base ? { ...p, base } : p).then((r) => r.milestone),
    deleteMilestone: (id: string) => c.request("DELETE", `/milestones/${enc(id)}`),
    /** Makes `dependsOnTaskId` a blocker of `id`. A loop is refused with `400 invalid_input` (`detail.reason: "dependency_cycle"`). */
    addDependency: (id: string, dependsOnTaskId: string) => c.request<{ task: Task }>("POST", `/tasks/${enc(id)}/dependencies`, { dependsOnTaskId }).then((r) => r.task),
    removeDependency: (id: string, depId: string) => c.request<{ task: Task }>("DELETE", `/tasks/${enc(id)}/dependencies/${enc(depId)}`).then((r) => r.task),
    /** Approval before an agent runs a high risk task. A note stays in the activity log. The portal answers with the task when it supports approvals. */
    requestApproval: (id: string, note?: string) => c.request("POST", `/tasks/${enc(id)}/request-approval`, { ...(note ? { note } : {}) }).then(taskIn),
    approveTask: (id: string, expectedUpdatedAt?: number) => c.request("POST", `/tasks/${enc(id)}/approve`, { expectedUpdatedAt }).then(taskIn),
    rejectTask: (id: string, expectedUpdatedAt?: number, note?: string) => c.request("POST", `/tasks/${enc(id)}/reject`, { expectedUpdatedAt, ...(note ? { note } : {}) }).then(taskIn),
    deleteTask: (id: string) => c.request("DELETE", `/tasks/${enc(id)}`),
    previewDeletion: async (id: string): Promise<TaskDeletionReview> => {
      const preview = await c.request<TaskDeletionReview>("GET", `/tasks/${enc(id)}/deletion-review`);
      if (preview?.taskId !== id || typeof preview.title !== "string" || !preview.title.trim() ||
          !Number.isSafeInteger(preview.commentCount) || preview.commentCount < 0 ||
          typeof preview.reviewedDeletion !== "string" || !/^[a-f0-9]{64}$/.test(preview.reviewedDeletion)) {
        throw new Error("Portal did not confirm the exact task for deletion.");
      }
      return preview;
    },
    deleteReviewedTask: async (id: string, reviewedDeletion: string) => {
      const receipt = await c.request<{ ok?: boolean }>("POST", `/tasks/${enc(id)}/deletion-review`, { reviewedDeletion });
      if (receipt?.ok !== true) throw new Error("Portal did not confirm the deletion.");
    },
    /** What was deleted from this board in the last 30 days, newest first; only where the board says `can.restore`. */
    goneTasks: () => c.request<{ tasks: GoneTask[] }>("GET", `${base()}/board/deleted`).then((r) => r.tasks),
    /** Puts a deleted task back where it was, with its comments. */
    bringBackTask: (id: string) => c.request<{ task: Task }>("POST", `/tasks/${enc(id)}/restore`, {}).catch((e: unknown) => {
      if ((e as { code?: unknown } | null)?.code !== "not_found") throw e;
      // Not kept any more: a teammate may have brought it back a moment before, and then it is there.
      return c.request<{ task: Task }>("GET", `/tasks/${enc(id)}`).catch(() => { throw e; });
    }).then((r) => r.task),
    forgetTask: (id: string) => c.request("DELETE", `/tasks/${enc(id)}/deleted`),
    task: (id: string) => c.request<TaskReview & { comments: Comment[] }>("GET", `/tasks/${enc(id)}`),
    comments: (id: string) => c.request<{ comments: Comment[] }>("GET", `/tasks/${enc(id)}/comments`).then((r) => r.comments),
    /** Clears this person's inbox rows about the comments up to that one; a question or a hand-over stays there until it is answered. */
    readComments: (id: string, upTo: string) => c.request("POST", `/tasks/${enc(id)}/comments/read`, { upTo }),
    addComment: async (id: string, body: string, via?: string, parentId?: string) => { const path = `/tasks/${enc(id)}/comments`; return (await once(path, { body, via, ...(parentId ? {parentId} : {}) }, (said) => c.request<{ comment: Comment }>("POST", path, said))).comment; },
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
    /** Writes (or, with `null`, clears) settings at one level. Unchanged keys are no-ops. `base`: the values shown for them; a key that a teammate changed since is refused (`newerValues`). */
    putConfig: (t: LevelTarget, values: Record<string, unknown>, base?: Record<string, unknown>) => c.request("PUT", levelPath(ctx, t), { values, ...(base ? { base } : {}) }),
    templates: () => c.request<{ templates: Template[] }>("GET", `/orgs/${enc(orgOf(ctx))}/board-templates`).then((r) => r.templates),
    saveTemplate: (name: string, description: string | undefined, from: { workspaceId?: string; projectId?: string }) =>
      c.request<{ template: Template }>("POST", `/orgs/${enc(orgOf(ctx))}/board-templates`, { name, description, ...from }).then((r) => r.template),
    deleteTemplate: (id: string) => c.request("DELETE", `/orgs/${enc(orgOf(ctx))}/board-templates/${enc(id)}`),
    applyTemplate: (id: string, o: ApplyOptions) => c.request<ApplyResult>("POST", `/orgs/${enc(orgOf(ctx))}/board-templates/${enc(id)}/apply`, o),
    /** Shares a read-only picture of the board as filtered (docs/PORTAL_API.md § Shared snapshots). A secret in it is refused with `400 secret_detected`. */
    createSnapshot: (s: SnapshotRequest) => c.request<{ snapshot?: {
      id: string; title: string; kind: string; visibility: string; workspaceId: string | null; projectId: string | null;
    } }>("POST", `/orgs/${enc(orgOf(ctx))}/snapshots`, {
      title: s.title, kind: "report", visibility: "org", content: JSON.stringify(s.body),
      workspaceId: s.share.workspaceId, ...(s.share.projectId ? { projectId: s.share.projectId } : {}),
    }).then((r) => r?.snapshot),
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
/** A save that was refused because a teammate changed the labels too: the same change made to the labels there now. Null when it is something else. */
function labelsJoined(e: unknown, patch: TaskPatch): Pick<TaskPatch, "labels" | "base"> | null {
  const d = (e as { detail?: { reason?: unknown; field?: unknown; current?: unknown } } | null)?.detail, was = patch.base?.labels, mine = patch.labels;
  if (d?.reason !== "field_conflict" || d.field !== "labels" || !Array.isArray(d.current) || !was || !mine) return null;
  const now = d.current.filter((l): l is string => typeof l === "string"), has = (list: readonly string[], l: string) => list.some((x) => x.toLowerCase() === l.toLowerCase());
  const left = now.filter((l) => has(mine, l) || !has(was, l));
  return { labels: [...left, ...mine.filter((l) => !has(was, l) && !has(left, l))], base: { ...patch.base, labels: now } };
}
type SharedBoardApi = ReturnType<typeof boardApi>;
type PortalOnly = "readPublishedAgentSuccessor" | "assignedSuccessorDecision" | "assignedAgentPlanSignoff" | "assignedRevisedPlanDecision" | "readPublishedAgentRevision" | "assignedAgentPlanChange" | "readAssignedAgentReviewPlan" | "reviewCoverage" | "readTaskReview" | "readCompletionReceipt" | "proposals" | "previewDeletion" | "deleteReviewedTask" | "goneTasks" | "bringBackTask" | "forgetTask";
export type BoardApi = Omit<SharedBoardApi, PortalOnly> & Partial<Pick<SharedBoardApi, PortalOnly>> & {
  /** The personal board only: puts a task back as `deleteTask` answered it (`was`). A Portal keeps a deleted task itself: `bringBackTask`. */
  restoreTask?: (deleted: DeletedTask) => Promise<Task>;
  /** The personal board only: takes one of the person's own comments away, and puts it back. A bot's report stays. */
  removeComment?: (id: string, comment: string) => Promise<Task>;
  restoreComment?: (comment: Comment) => Promise<Task>;
  /** The personal board only: adds a whole plan in one change, in the place of the samples nobody touched (projectPlan.ts). */
  setUpProject?: (plan: ProjectPlan) => Promise<ProjectMade>;
  /** Takes that change back: the plan's tasks as long as they are as it made them, and the samples return. `kept` changed since. */
  undoProject?: (made: ProjectMade) => Promise<{ kept: number }>;
};
