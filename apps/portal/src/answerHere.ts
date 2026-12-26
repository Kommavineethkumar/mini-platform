// Deciding on a task from "Needs you", and the rows that stay while they are answered. Answering (who may, what is said, one
// comment sent once) is shared with the bell: @mini/briefs/answer, given on from here. Pure: the caller passes the reads and the
// writes in. The Portal enforces every rule again; what is worked out here only decides which buttons are worth showing.
import { chars, rolesAt, taskAnswers, taskPath, unclear, type Me, type PortalRequest, type TaskRead as Read } from "@mini/briefs/answer";
import type { LookBoard } from "@mini/briefs/look-over";
import { toPortalError, type PortalError } from "./host";
import type { OrgTask, Person } from "./types";
import { bare } from "./util";

export { handed, handedWords, lookFor, mayStart, mayWriteIn, mayWriteMessages, mayWriteTasks, mentioned, readable, readersOf, replyBody, replyProblem, sendComment } from "@mini/briefs/answer";
export type { CommentPorts, Me, TaskComment } from "@mini/briefs/answer";
export type TaskRead = Read<OrgTask & { notes?: string; approvedBy?: string | null; fields?: unknown }>;

/** The task routes an answer uses, over any request function (portal.ts passes its own, bound to one account). */
export function answersApi(request: PortalRequest, normTask: (r: unknown) => OrgTask) {
  return {
    ...taskAnswers<TaskRead["task"]>(request, normTask),
    /** The columns of the board a task is on, with the one that means finished. The smallest read of a board there is. */
    columns: async (at: { workspaceId: string; projectId?: string | null }): Promise<LookBoard> => {
      const r = await request("GET", `/${at.projectId ? `projects/${encodeURIComponent(bare(at.projectId))}` : `workspaces/${encodeURIComponent(bare(at.workspaceId))}`}/board?assignee=me`) as
        { board?: { columns?: { id: string; name: string }[]; reviewWorkflow?: { doneColumn?: string } | null } } | null;
      const columns = r?.board?.columns;
      if (!Array.isArray(columns) || !columns.length) throw new Error("Mini could not read the board this task is on.");
      return { columns, doneColumn: r?.board?.reviewWorkflow?.doneColumn ?? columns.at(-1)?.id };
    },
    /** Moves a task, only while its column and its holder are still those of `task`: naming the holder it has changes nothing. */
    move: async (task: TaskRead["task"], column: string): Promise<TaskRead["task"]> =>
      normTask((await request("PATCH", taskPath(task.id), { column, assignee: task.assignee, base: task }) as { task?: unknown } | null)?.task),
    /** Changes the due date only while it is still `from`: the Portal refuses with a conflict when a teammate changed it. */
    setDue: async (id: string, due: string, from: string | null): Promise<TaskRead["task"]> =>
      normTask((await request("PATCH", taskPath(id), { due, base: { due: from } }) as { task?: unknown } | null)?.task),
    decide: async (id: string, verdict: Verdict, input: { note?: string; expectedUpdatedAt: number }): Promise<TaskRead["task"]> =>
      normTask((await request("POST", `${taskPath(id)}/${verdict === "approved" ? "approve" : "reject"}`, input) as { task?: unknown } | null)?.task),
  };
}
export type AnswersApi = ReturnType<typeof answersApi>;

/**
 * May approve or send back a high-risk task there: an organisation owner, admin or approver, or the workspace's admin or the
 * project's manager unless they are a guest (`can_decide_approval` in crates/mini-portal/src/tasks.rs).
 */
export function mayDecideTask(me: Me, workspaceId: string | null, projectId: string | null): boolean {
  if (["owner", "admin", "approver"].includes(me.role)) return true;
  const at = rolesAt(me, workspaceId, projectId);
  return !!at && me.role !== "guest" && (at.workspace === "admin" || at.project === "manager");
}

const REASON_LIMIT = 1000;
export { sentBackBody } from "@mini/briefs/handover";
export const reasonProblem = (why: string): string | undefined =>
  !why.trim() ? "Say why, so they know what to change."
    : chars(why.trim()) > REASON_LIMIT ? `Keep it under ${REASON_LIMIT.toLocaleString("en")} characters.` : undefined;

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
