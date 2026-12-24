// "Send back" on a task that waits for approval, with a reason: who asked, and one decision on the exact version the person
// read, whose end is always known or said to be unknown. Portal decides the same way (apps/portal/src/answerHere.ts). Pure:
// the caller passes the reads and the writes in. The portal checks again who may decide.
import type { OrgNotification } from "@mini/types";
import { askedNote, sentBackNote } from "@mini/briefs/handover";
import { bare } from "./core";
import type { Approver, Comment, Person, Task } from "./core";
import { approvalError } from "./plan";
import type { BoardApi } from "./portal";
import { mayHaveSaved } from "./severalTasks";

/** As long as the portal keeps with a decision. */
export const REASON_MAX = 1000;
/** Why it cannot go yet, in the words of Portal's own box. */
export const reasonProblem = (why: string): string | undefined => why.trim() ? undefined : "Say why, so they know what to change.";

type Name = Pick<Person, "id" | "name">;
/**
 * Who asked, as somebody of this board who can be told. The request names its asker without an id, so the name must belong to
 * one person: nobody is guessed. With no request a high risk task has waited since it was made, and its maker is told.
 */
export function askerOf(task: Pick<Task, "id" | "createdBy">, inbox: readonly OrgNotification[] | null, people: readonly Name[], meId: string): Name | undefined {
  const name = inbox?.find((n) => n.kind === "review_requested" && bare(n.taskId) === bare(task.id))?.sender;
  const found = name ? people.filter((p) => p.name === name) : people.filter((p) => p.id === task.createdBy?.id);
  return found.length === 1 && found[0] && found[0].id !== meId ? { id: found[0].id, name: found[0].name } : undefined;
}

export type Sent = { kind: "done"; task: Task } | { kind: "changed" } | { kind: "absent" } | { kind: "unclear" } | { kind: "refused"; error: string };
interface Decision { id: string; seen: number; meId: string; note?: string }
type Decide = Pick<BoardApi, "rejectTask" | "task">;

export async function sendBack(api: Decide, d: Decision): Promise<Sent> {
  try {
    const t = await api.rejectTask(d.id, d.seen, d.note?.trim() || undefined);
    if (t?.id === d.id && t.approvalStatus === "rejected" && Number.isSafeInteger(t.updatedAt) && t.updatedAt >= d.seen) return { kind: "done", task: t };
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    // Changed after it was opened, or no longer waiting for a decision.
    if (code === "conflict" || code === "invalid_input") return { kind: "changed" };
    if (!mayHaveSaved(e)) return { kind: "refused", error: approvalError(e, "reject") };
  }
  return checkSentBack(api, d);
}
const decider = (by: Approver | undefined): string => bare(typeof by === "string" ? by : by?.id);
/** After a lost answer the task itself says what happened. */
export async function checkSentBack(api: Pick<BoardApi, "task">, d: Decision): Promise<Sent> {
  try {
    const { task: t } = await api.task(d.id);
    if (t?.id !== d.id) return { kind: "unclear" };
    if (t.approvalStatus === "rejected" && decider(t.approvedBy) === d.meId) return { kind: "done", task: t };
    return t.approvalStatus === "pending" && t.updatedAt === d.seen ? { kind: "absent" } : { kind: "changed" };
  } catch { return { kind: "unclear" }; }
}

/** Somebody was faster: who, where the board says so, and what they decided. */
export function decidedAlready(task: Pick<Task, "approvalStatus" | "approvedBy">, people: readonly Name[], meId: string): string | undefined {
  if (task.approvalStatus !== "approved" && task.approvalStatus !== "rejected") return undefined;
  const id = decider(task.approvedBy), who = id && id === meId ? "You" : people.find((p) => p.id === id)?.name ?? "Someone";
  return task.approvalStatus === "approved" ? `${who} already approved this.` : `${who} already sent this back.`;
}

/** What was said with the request that waits, or with the decision that sent it back: the newest of the two, when it fits. */
export function saidWith(comments: readonly Comment[] | null, status: Task["approvalStatus"]): { words: string; by: string } | undefined {
  const last = (comments ?? []).filter((c) => askedNote(c) !== undefined || sentBackNote(c) !== undefined).sort((a, b) => a.createdAt - b.createdAt).at(-1);
  const words = last && (status === "pending" ? askedNote(last) : status === "rejected" ? sentBackNote(last) : undefined);
  return last && words ? { words, by: last.author.name } : undefined;
}
