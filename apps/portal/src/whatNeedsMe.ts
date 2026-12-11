// Portal home's "What needs me" (PTL-01): one list of what waits on this person, built from records Home already reads —
// their tasks (`GET /orgs/{o}/tasks?assignee=me`), their unread inbox rows (`GET /orgs/{o}/notifications`) and the
// approvals count (only for someone who may open Approvals). Pure: Home turns each row's `target` into navigation.
import { notificationWords, type OrgNotification } from "@mini/types";
import { dueText, isDueSoon, isMine, isOverdue } from "./projects";
import type { OrgTask } from "./types";

export type NeedKind = "task" | "mention" | "review" | "approvals";
export type NeedTarget =
  | { to: "board"; workspaceId: string; projectId: string | null; task: string }
  | { to: "message"; conversationId: string; messageId: string }
  | { to: "approvals" };
export interface NeedRow { key: string; kind: NeedKind; label: string; title: string; sub: string; urgent: boolean; target: NeedTarget }
export interface NeedsInput {
  tasks: readonly OrgTask[];
  meId: string;
  today: string;
  /** The inbox rows; only unread ones count. */
  notifications: readonly OrgNotification[];
  /** Approvals waiting; `undefined` for someone who may not open Approvals. */
  approvals?: number | undefined;
}

/** How many rows the home shows; the total says how many there are. */
export const NEEDS_LIMIT = 6;

const LABEL: Record<NeedKind, string> = { task: "Task", mention: "Mention", review: "Review", approvals: "Approvals" };

function fromNotification(n: OrgNotification): NeedRow | null {
  const w = notificationWords(n);
  const title = `${w.who} ${w.action}${n.title ? ` ${n.title}` : ""}`;
  if (n.kind === "message") {
    return { key: `n:${n.id}`, kind: "mention", label: LABEL.mention, title, sub: n.body, urgent: false, target: { to: "message", conversationId: n.conversationId, messageId: n.messageId } };
  }
  // Every other row is about a task on a board; a row with no workspace cannot be opened, so it stays in the inbox below.
  if (!n.workspaceId) return null;
  const kind: NeedKind = n.kind === "task" ? "mention" : n.kind === "review_requested" ? "review" : "task";
  return { key: `n:${n.id}`, kind, label: LABEL[kind], title, sub: n.kind === "task" ? n.body : "", urgent: kind === "review", target: { to: "board", workspaceId: n.workspaceId, projectId: n.projectId, task: n.taskId } };
}

/**
 * Overdue and due-this-week tasks of this person (overdue first, then the earliest due), unread mentions and requests
 * (newest first), and one Approvals row when any wait. A task an unread row already points at is listed once, as the task.
 */
export function whatNeedsMe(input: NeedsInput): { rows: NeedRow[]; total: number } {
  const due = input.tasks
    .filter((t) => isMine(t, input.meId) && (isOverdue(t, input.today) || isDueSoon(t, input.today)))
    .sort((a, b) => (a.due ?? "").localeCompare(b.due ?? "") || a.title.localeCompare(b.title));
  const taskIds = new Set(due.map((t) => t.id));
  const taskRows: NeedRow[] = due.map((t) => ({
    key: `t:${t.id}`, kind: "task", label: LABEL.task, title: t.title, sub: dueText(t.due ?? input.today, input.today),
    urgent: isOverdue(t, input.today), target: { to: "board", workspaceId: t.workspaceId, projectId: t.projectId ?? null, task: t.id },
  }));
  const inbox = input.notifications
    .filter((n) => !n.readAt && !("taskId" in n && n.kind !== "task" && taskIds.has(n.taskId)))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(fromNotification)
    .filter((r): r is NeedRow => !!r);
  const approvals: NeedRow[] = input.approvals && input.approvals > 0
    ? [{ key: "approvals", kind: "approvals", label: LABEL.approvals, title: `${input.approvals} ${input.approvals === 1 ? "approval" : "approvals"} waiting`, sub: "For an approver to decide", urgent: false, target: { to: "approvals" } }]
    : [];
  // Approvals and overdue work first: they are what someone else waits on.
  const all = [...approvals, ...taskRows.filter((r) => r.urgent), ...inbox, ...taskRows.filter((r) => !r.urgent)];
  return { rows: all.slice(0, NEEDS_LIMIT), total: all.length };
}
