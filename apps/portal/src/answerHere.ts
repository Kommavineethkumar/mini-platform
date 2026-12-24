// Answering from "Needs you" without opening another app: who may write or decide where, what a hand-over says, what goes in
// a reply, and how one comment or decision is sent once and never twice. Pure: the caller passes the reads and the writes in.
// The Portal enforces every rule again; what is worked out here only decides which buttons are worth showing.
import { addressParts, capabilitiesFor, effectiveRole } from "@mini/types";
import { finishedNote, handoverState, type HandoverComment } from "@mini/briefs/handover";
import { toPortalError, type PortalError } from "./host";
import type { MeWorkspace, OrgTask, Person } from "./types";
import { bare } from "./util";

// ---------------------------------------------------------------- the task and its comments

export interface TaskComment extends HandoverComment { taskId?: string; fromName?: string | null }
export interface TaskRead { task: OrgTask & { notes?: string; approvedBy?: string | null; fields?: unknown }; comments: TaskComment[] }

type Request = (method: string, path: string, body?: unknown) => Promise<unknown>;
// biome-ignore lint/suspicious/noExplicitAny: a Portal answer, read field by field
type Raw = any;

const commentOf = (r: Raw): TaskComment => ({
  id: String(r?.id ?? ""), author: { id: String(r?.author?.id ?? ""), name: String(r?.author?.name || "Someone") },
  from: typeof r?.from === "string" ? r.from : null, fromName: typeof r?.fromName === "string" ? r.fromName : null,
  body: String(r?.body ?? ""), createdAt: Number(r?.createdAt) || 0, thread: r?.thread ?? null,
});
const commentsOf = (r: Raw): TaskComment[] => (Array.isArray(r?.comments) ? r.comments.map(commentOf).filter((c: TaskComment) => c.id) : []);

/** The task routes an answer uses, over any request function (portal.ts passes its own, bound to one account). */
export function answersApi(request: Request, normTask: (r: unknown) => OrgTask) {
  const at = (id: string) => `/tasks/${encodeURIComponent(bare(id))}`;
  return {
    read: async (id: string): Promise<TaskRead> => {
      const r: Raw = await request("GET", at(id));
      return { task: normTask(r?.task ?? r), comments: commentsOf(r) };
    },
    comments: async (id: string): Promise<TaskComment[]> => commentsOf(await request("GET", `${at(id)}/comments`)),
    comment: async (id: string, body: string, parentId?: string): Promise<TaskComment> =>
      commentOf((await request("POST", `${at(id)}/comments`, { body, ...(parentId ? { parentId } : {}) }) as Raw)?.comment),
    decide: async (id: string, verdict: Verdict, input: { note?: string; expectedUpdatedAt: number }): Promise<TaskRead["task"]> =>
      normTask((await request("POST", `${at(id)}/${verdict === "approved" ? "approve" : "reject"}`, input) as Raw)?.task),
  };
}
export type AnswersApi = ReturnType<typeof answersApi>;

// ---------------------------------------------------------------- who may

export interface Me { role: string; isOperator?: boolean; workspaces: readonly MeWorkspace[] }

function rolesAt(me: Me, workspaceId: string | null, projectId: string | null): { workspace: string; project: string } | undefined {
  const ws = workspaceId ? me.workspaces.find(w => bare(w.id) === bare(workspaceId)) : undefined;
  const project = projectId ? ws?.projects.find(p => bare(p.id) === bare(projectId)) : undefined;
  return ws && (!projectId || project) ? { workspace: ws.role || "", project: project?.role || "" } : undefined;
}

/** May comment on tasks there. Someone who only reads (a viewer, a guest), or who no longer sees the place, may not. */
export function mayWriteTasks(me: Me, workspaceId: string | null, projectId: string | null): boolean {
  const at = rolesAt(me, workspaceId, projectId);
  if (!at) return false;
  const kind = projectId ? "project" : "workspace";
  return !!me.isOperator || capabilitiesFor(effectiveRole({ org: me.role, ...at }, kind), kind).canWrite;
}

/** May write in a conversation kept there; whether they are in the conversation is read when they open the reply. */
export const mayWriteMessages = (me: Me, workspaceId: string | null, projectId: string | null): boolean =>
  workspaceId ? mayWriteTasks(me, workspaceId, projectId) : !!me.isOperator || me.role !== "guest";

/**
 * May approve or send back a high-risk task there: an organisation owner, admin or approver, or the workspace's admin or the
 * project's manager unless they are a guest (`can_decide_approval` in crates/mini-portal/src/tasks.rs).
 */
export function mayDecideTask(me: Me, workspaceId: string | null, projectId: string | null): boolean {
  if (["owner", "admin", "approver"].includes(me.role)) return true;
  const at = rolesAt(me, workspaceId, projectId);
  return !!at && me.role !== "guest" && (at.workspace === "admin" || at.project === "manager");
}

// ---------------------------------------------------------------- words

/** A comment as people read it: each `@{id}` as a name, never the id. */
export const readable = (body: string, nameOf: (id: string) => string | undefined): string =>
  body.replace(/@\{(?:user:)?([^{}\s]+)\}/g, (_, id: string) => `@${id.startsWith("bot:") ? "bot" : nameOf(id) ?? "teammate"}`);

/** The portal's own limit, in characters. */
export const COMMENT_LIMIT = 4000;
const REASON_LIMIT = 1000;
const chars = (s: string) => Array.from(s).length;

/** A comment that names `to`, so that they are told: a reply alone tells nobody. */
export const replyBody = (to: string | undefined, text: string): string => `${to ? `@{${to}} ` : ""}${text.trim()}`;
/** Why a task came back, told to whoever asked. */
export const sentBackBody = (to: string | undefined, why: string): string => `Sent back.${to ? ` @{${to}}` : ""}\n${why.trim()}`;

export const replyProblem = (body: string): string | undefined =>
  chars(body) > COMMENT_LIMIT ? `Keep it under ${COMMENT_LIMIT.toLocaleString("en")} characters.` : undefined;
export const reasonProblem = (why: string): string | undefined =>
  !why.trim() ? "Say why, so they know what to change."
    : chars(why.trim()) > REASON_LIMIT ? `Keep it under ${REASON_LIMIT.toLocaleString("en")} characters.` : undefined;

// ---------------------------------------------------------------- one comment, once

export interface Attempt { body: string; parentId?: string | undefined; /** The comments that were there before it was sent. */ known: string[] }
export type Sent = { kind: "sent"; at: number } | { kind: "absent" } | { kind: "unclear" } | { kind: "refused"; error: PortalError };
export interface CommentPorts { comments(): Promise<TaskComment[]>; comment(body: string, parentId?: string): Promise<TaskComment> }

/** The Portal may have done it all the same: no answer, a timeout, or a failure on its side. */
export function unclear(e: unknown): boolean {
  const { status } = toPortalError(e);
  return status === 0 || status === 408 || status >= 500;
}

/** Whether an earlier try did arrive, read from the task itself. */
export async function lookFor(ports: Pick<CommentPorts, "comments">, meId: string, a: Attempt): Promise<Sent> {
  let list: TaskComment[];
  try { list = await ports.comments(); } catch { return { kind: "unclear" }; }
  const hit = list.find(c => !a.known.includes(c.id) && !c.from && c.author.id === bare(meId) && c.body === a.body &&
    (!c.thread || (c.thread.parentId ?? undefined) === a.parentId));
  return hit ? { kind: "sent", at: hit.createdAt } : { kind: "absent" };
}

/**
 * Sends one comment. When the answer is lost it reads the task before saying anything, and `earlier`, a try that was not
 * found then, is looked for once more before anything new goes out: a slow one may have arrived since.
 */
export async function sendComment(ports: CommentPorts, meId: string, next: Attempt, earlier?: Attempt): Promise<Sent & { earlier?: boolean }> {
  if (earlier) {
    const found = await lookFor(ports, meId, earlier);
    if (found.kind !== "absent") return { ...found, earlier: true };
  }
  try {
    const c = await ports.comment(next.body, next.parentId);
    if (c.id && c.body === next.body) return { kind: "sent", at: c.createdAt };
  } catch (e) {
    if (!unclear(e)) return { kind: "refused", error: toPortalError(e) };
  }
  return lookFor(ports, meId, next);
}

// ---------------------------------------------------------------- a mention in a comment

export type Mentioned = { kind: "gone" } | {
  kind: "here"; comment: TaskComment;
  /** Who a reply tells; nobody when the writer is hidden from this reader or is the reader. */
  to?: { id: string; name: string } | undefined;
  /** The reader's own newest reply to it, from here or from Board. */
  mine?: string | undefined;
  known: string[];
};
export function mentioned(comments: readonly TaskComment[], commentId: string, meId: string): Mentioned {
  const comment = comments.find(c => c.id === commentId), me = bare(meId);
  if (!comment) return { kind: "gone" };
  const mine = comments.filter(c => c.author.id === me && !c.from && c.thread?.parentId === commentId).sort((a, b) => a.createdAt - b.createdAt).at(-1);
  return { kind: "here", comment, known: comments.map(c => c.id), ...(comment.author.id && comment.author.id !== me ? { to: comment.author } : {}), ...(mine ? { mine: mine.body } : {}) };
}

// ---------------------------------------------------------------- a task handed over

export type Handed =
  | { kind: "finished" }
  /** Somebody else has it now (`holder`), or nobody. */
  | { kind: "moved"; holder: string | null }
  | {
    kind: "yours";
    /** The person to tell. Missing when the task came from a bot or from the reader. */
    giver?: { id: string; name: string } | undefined;
    stands: string; next: string; know?: string | undefined;
    /** The hand-over note, which an answer replies to. */
    note?: string | undefined;
    /** The reader already said that they have it, since it was given. */
    taken: boolean; known: string[];
  };
export function handed({ task, comments }: TaskRead, o: { meId: string; sender: string; givenAt: number; done?: boolean }): Handed {
  const me = bare(o.meId), at = (a: unknown) => { const p = typeof a === "string" ? addressParts(a) : null; return p?.kind === "user" && p.host === null ? p.id : undefined; };
  if (at(task.assignee) !== me) return { kind: "moved", holder: task.assigneeLabel ?? null };
  if (o.done || comments.some(c => c.author.id === me && c.createdAt >= o.givenAt && finishedNote(c) !== undefined)) return { kind: "finished" };
  const state = handoverState(comments, me), by = at(task.assignedBy);
  // A note from an earlier round, by somebody other than whoever gave the task now, says nothing about this one.
  const note = state.handover && (!task.assignedBy || state.handover.by.id === by) ? state.handover : undefined;
  const id = note?.by.id ?? by;
  return {
    kind: "yours", stands: note?.stands ?? "", next: note?.next ?? "", ...(note?.know ? { know: note.know } : {}), known: comments.map(c => c.id),
    taken: state.answer === "taken" && (state.answeredAt ?? 0) >= o.givenAt,
    ...(note ? { note: note.id } : {}),
    ...(id && id !== me ? { giver: { id, name: note?.by.name ?? comments.find(c => c.author.id === id)?.author.name ?? o.sender } } : {}),
  };
}

// ---------------------------------------------------------------- a decision on a task

export type Verdict = "approved" | "rejected";
export type Decided = { kind: "done"; at: number } | { kind: "changed" } | { kind: "absent" } | { kind: "unclear" } | { kind: "refused"; error: PortalError };

/**
 * Records one decision on the exact version the person read. A task that changed or was decided meanwhile is never decided
 * again; after a lost answer the task itself says what happened.
 */
export async function decideTask(ports: { decide: AnswersApi["decide"]; read: AnswersApi["read"] }, o: { id: string; verdict: Verdict; seen: number; meId: string; note?: string }): Promise<Decided> {
  try {
    const t = await ports.decide(o.id, o.verdict, { ...(o.note?.trim() ? { note: o.note.trim() } : {}), expectedUpdatedAt: o.seen });
    if (t.id && t.approvalStatus === o.verdict) return { kind: "done", at: t.updatedAt ?? o.seen };
  } catch (e) {
    const error = toPortalError(e);
    // 409: it changed after it was opened. 400: it no longer waits for a decision.
    if (error.status === 409 || error.status === 400) return { kind: "changed" };
    if (!unclear(e)) return { kind: "refused", error };
  }
  return checkDecision(ports, o);
}
export async function checkDecision(ports: { read: AnswersApi["read"] }, o: { id: string; verdict: Verdict; seen: number; meId: string }): Promise<Decided> {
  try {
    const { task } = await ports.read(o.id);
    if (task.approvalStatus === o.verdict && bare(task.approvedBy) === bare(o.meId)) return { kind: "done", at: task.updatedAt ?? o.seen };
    return task.approvalStatus === "pending" && task.updatedAt === o.seen ? { kind: "absent" } : { kind: "changed" };
  } catch { return { kind: "unclear" }; }
}

/** Everything a person reads before they approve: when any of it changes, it is another request. */
export const underReview = (t: TaskRead["task"]): string => JSON.stringify([t.id, t.title, t.notes, t.assignee, t.assigneeLabel, t.due, t.labels, t.fields, t.updatedAt]);

/**
 * Who asked, as somebody who can be told. A request names its asker without an id, so the name must belong to exactly one
 * person of the organisation; without a directory, to one of the people on the task. Two people of one name: nobody is guessed.
 * Without a request, a high-risk task has waited since it was made, so whoever made it is told.
 */
export function askerOf(name: string | undefined, people: readonly Pick<Person, "userId" | "name">[] | null, { task, comments }: TaskRead, meId: string): { id: string; name: string } | undefined {
  if (!name) return task.createdBy?.id && task.createdBy.id !== bare(meId) ? { id: task.createdBy.id, name: task.createdBy.name } : undefined;
  const known = people?.map(p => ({ id: p.userId, name: p.name })) ?? [...(task.createdBy ? [task.createdBy] : []), ...comments.filter(c => !c.from).map(c => c.author)];
  const ids = [...new Set(known.filter(p => p.id && p.name === name).map(p => p.id))];
  return ids.length === 1 && ids[0] ? { id: ids[0], name } : undefined;
}

// ---------------------------------------------------------------- rows that stay while they are answered

export interface Kept<T> { item: T; index: number }
/** The list with the rows being answered where they were, also when the feed has moved or dropped them meanwhile. */
export function keepPlace<T extends { key: string }>(items: readonly T[], kept: ReadonlyMap<string, Kept<T>>): T[] {
  if (!kept.size) return [...items];
  const out = items.filter(i => !kept.has(i.key));
  for (const [key, k] of [...kept].sort((a, b) => a[1].index - b[1].index)) out.splice(Math.min(k.index, out.length), 0, items.find(i => i.key === key) ?? k.item);
  return out;
}
