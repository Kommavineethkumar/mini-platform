// Answering somebody without opening another app, shared by Portal's "Needs you" and the bell: who may write where, what a
// hand-over says, what goes in a reply, and how one comment is sent once and never twice. Pure: the caller passes the reads and
// the writes in. The Portal enforces every rule again; what is worked out here only decides which buttons are worth showing.
import { outsideHosts } from "@mini/sdk/conversations";
import { addressParts, capabilitiesFor, effectiveRole, type Conversation } from "@mini/types";
import { finishedNote, handoverState, type HandoverComment } from "./handover";

/** The last part of an id: a host may name it with the account in front. */
export const bareId = (id: string | null | undefined): string => (id ? id.slice(id.lastIndexOf("/") + 1) : "");

// ---------------------------------------------------------------- the task and its comments

export interface TaskComment extends HandoverComment { taskId?: string; fromName?: string | null }
/** The part of a task that says whose it is. */
export interface HandedTask { assignee?: unknown; assigneeLabel?: string | null; assignedBy?: string | null }
export interface TaskRead<T extends HandedTask = HandedTask> { task: T; comments: TaskComment[] }

export type PortalRequest = (method: string, path: string, body?: unknown) => Promise<unknown>;
// biome-ignore lint/suspicious/noExplicitAny: a Portal answer, read field by field
type Raw = any;

const commentOf = (r: Raw): TaskComment => ({
  id: String(r?.id ?? ""), author: { id: String(r?.author?.id ?? ""), name: String(r?.author?.name || "Someone") },
  from: typeof r?.from === "string" ? r.from : null, fromName: typeof r?.fromName === "string" ? r.fromName : null,
  body: String(r?.body ?? ""), createdAt: Number(r?.createdAt) || 0, thread: r?.thread ?? null,
});
const commentsOf = (r: Raw): TaskComment[] => (Array.isArray(r?.comments) ? r.comments.map(commentOf).filter((c: TaskComment) => c.id) : []);
export const taskPath = (id: string): string => `/tasks/${encodeURIComponent(bareId(id))}`;

/** The task routes an answer uses, over any request function bound to one account. `taskOf` reads the task itself. */
export function taskAnswers<T extends HandedTask>(request: PortalRequest, taskOf: (r: unknown) => T) {
  return {
    read: async (id: string): Promise<TaskRead<T>> => {
      const r: Raw = await request("GET", taskPath(id));
      return { task: taskOf(r?.task ?? r), comments: commentsOf(r) };
    },
    comments: async (id: string): Promise<TaskComment[]> => commentsOf(await request("GET", `${taskPath(id)}/comments`)),
    comment: async (id: string, body: string, parentId?: string): Promise<TaskComment> =>
      commentOf((await request("POST", `${taskPath(id)}/comments`, { body, ...(parentId ? { parentId } : {}) }) as Raw)?.comment),
  };
}

// ---------------------------------------------------------------- who may

/** This person's roles in one organisation, as the Portal or the host lists them. */
export interface Me { role: string; isOperator?: boolean; workspaces: readonly { id: string; role: string; projects: readonly { id: string; role: string; sharedFrom?: string }[] }[] }

export function rolesAt(me: Me, workspaceId: string | null, projectId: string | null): { workspace: string; project: string } | undefined {
  const its = (w: Me["workspaces"][number]) => w.projects.find(p => bareId(p.id) === bareId(projectId ?? ""));
  const ws = workspaceId ? me.workspaces.find(w => bareId(w.id) === bareId(workspaceId)) : undefined;
  // A project another workspace shares is listed in the person's own workspace, while what is written in it names the one that owns it.
  const holds = projectId && workspaceId && !(ws && its(ws)) ? me.workspaces.find(w => its(w)?.sharedFrom) : ws;
  const project = projectId && holds ? its(holds) : undefined;
  return holds && (!projectId || project) ? { workspace: project?.sharedFrom ? "" : holds.role || "", project: project?.role || "" } : undefined;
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

/** May they start a conversation with somebody? A guest reads what they are in, and the Portal takes nothing they write. */
export const mayStart = (me: Me): boolean => mayWriteMessages(me, null, null);

/**
 * Whether to offer the message box in a conversation kept there: not to a guest, nor to a viewer of the workspace or project
 * (`require_write` in crates/mini-portal/src/service/messages.rs). Unlike above, a place that is not in the person's list counts as
 * one they may write in: an organisation admin reads places they are not a member of, and no one loses the box over a stale list.
 */
export function mayWriteIn(me: Me, scope: Conversation["scope"]): boolean {
  if (scope.kind === "org" || !mayStart(me)) return mayStart(me);
  const at = scope.kind === "workspace" ? me.workspaces.find((w) => bareId(w.id) === bareId(scope.id))
    : me.workspaces.find((w) => w.projects.some((p) => bareId(p.id) === bareId(scope.id)));
  return !at || mayWriteMessages(me, at.id, scope.kind === "project" ? scope.id : null);
}

// ---------------------------------------------------------------- words

/** A comment as people read it: each `@{id}` as a name, never the id. */
export const readable = (body: string, nameOf: (id: string) => string | undefined): string =>
  body.replace(/@\{(?:user:)?([^{}\s]+)\}/g, (_, id: string) => `@${id.startsWith("bot:") ? "bot" : nameOf(id) ?? "teammate"}`);

/** The portal's own limit, in characters. */
export const COMMENT_LIMIT = 4000;
/** Characters as the Portal counts them: an emoji is one. */
export const chars = (s: string): number => Array.from(s).length;

/** A comment that names `to`, so that they are told: a reply alone tells nobody. */
export const replyBody = (to: string | undefined, text: string): string => `${to ? `@{${to}} ` : ""}${text.trim()}`;
export const replyProblem = (body: string): string | undefined =>
  chars(body) > COMMENT_LIMIT ? `Keep it under ${COMMENT_LIMIT.toLocaleString("en")} characters.` : undefined;
/** Somebody's own earlier words, short enough to stand in a sentence. */
export const clip = (text: string): string => { const c = Array.from(text.replace(/\s+/g, " ").trim()); return c.length > 140 ? `${c.slice(0, 140).join("")}…` : c.join(""); };

// ---------------------------------------------------------------- one comment, once

export interface Attempt { body: string; parentId?: string | undefined; /** The comments that were there before it was sent. */ known: string[] }
export type Sent = { kind: "sent"; at: number } | { kind: "absent" } | { kind: "unclear" } | { kind: "refused"; /** Why, in the words the caller's requests use. */ reason: string };
export interface CommentPorts {
  comments(): Promise<TaskComment[]>;
  comment(body: string, parentId?: string): Promise<TaskComment>;
  /** Says a failure in plain words. Left out where the requests already fail with a message for people. */
  reason?(e: unknown): string;
}
export const reasonOf = (e: unknown): string => (e instanceof Error && e.message) || "Something went wrong. Try again.";

/** The Portal may have done it all the same: no answer, a timeout, or a failure on its side. */
export function unclear(e: unknown): boolean {
  const status = Number((e as { status?: unknown } | null | undefined)?.status) || 0;
  return status === 0 || status === 408 || status >= 500;
}

/** Whether an earlier try did arrive, read from the task itself. */
export async function lookFor(ports: Pick<CommentPorts, "comments">, meId: string, a: Attempt): Promise<Sent> {
  let list: TaskComment[];
  try { list = await ports.comments(); } catch { return { kind: "unclear" }; }
  const hit = list.find(c => !a.known.includes(c.id) && !c.from && c.author.id === bareId(meId) && c.body === a.body &&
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
    if (!unclear(e)) return { kind: "refused", reason: (ports.reason ?? reasonOf)(e) };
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
  const comment = comments.find(c => c.id === commentId), me = bareId(meId);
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
  const me = bareId(o.meId), at = (a: unknown) => { const p = typeof a === "string" ? addressParts(a) : null; return p?.kind === "user" && p.host === null ? p.id : undefined; };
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
/** What a person reads about a task given to them: that it moved on, or who hears about "I have this". "" when there is nothing to say. */
export const handedWords = (now: Handed): string =>
  now.kind === "finished" ? "You finished this task."
    : now.kind === "moved" ? (now.holder ? `${now.holder} has this task now.` : "Nobody has this task now.")
      : now.taken ? "You already said that you have this."
        : now.giver ? `“I have this” tells ${now.giver.name}.` : "";

// ---------------------------------------------------------------- a message

/** Who reads a reply in this conversation, said before it goes. `sender`: who wrote the message it answers. */
export function readersOf(conv: Pick<Conversation, "kind" | "title" | "members">, sender: string): string {
  // A canvas keeps its chat in a channel named by the canvas's id, which is no name to read.
  const hosts = outsideHosts(conv.members), title = conv.title?.trim(), channel = !title ? "this channel" : title.startsWith("canvas:") ? "the canvas chat" : title;
  const who = conv.kind === "dm" ? `${sender} reads it in your direct messages.`
    : `Everyone in ${conv.kind === "mail" ? "this mail" : channel} can read it.`;
  return hosts.length ? `${who} It also goes to ${hosts.join(", ")}.` : who;
}
