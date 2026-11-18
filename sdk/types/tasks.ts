// Task assignment and the org inbox (docs/PORTAL_API.md § Team board, docs/design/company-and-federation.md § 1): the wire
// shapes of crates/mini-portal/src/tasks.rs that other apps read. Pure types and one parser.
import { parseAddress, type Address } from "./address";

/** Who a task is assigned to, as the portal sends it on a task. */
export interface TaskAssignee {
  /** A person or a bot on this portal; `null` when nobody is, or for a free-text agent from before addresses. */
  assignee: Address | null;
  /** What to call the assignee: a person's name, a bot's name (else its id), or a free-text agent's name. */
  assigneeLabel: string | null;
}

/** `data` of the org event `task.assigned` (the host's `portal.event` with `action: "task.assigned"`). */
export interface TaskAssignedData {
  title: string;
  assignee: Address;
  assigneeLabel: string | null;
  /** The user who answers for `assignee`: the person, or the bot's owner. */
  owner: string;
  workspaceId: string;
  projectId: string | null;
}

/** One row of `GET /orgs/{org}/notifications`. */
export type OrgNotification = OrgNotificationBase & (
  /** Mentioned in a task comment. */
  | { kind: "task"; taskId: string; commentId: string }
  /** Mentioned in a message. */
  | { kind: "message"; conversationId: string; messageId: string }
  /** A task was assigned to the reader, or to one of the reader's bots (`assignee`). */
  | { kind: "task_assigned"; taskId: string; assignee: Address }
  /** The bot the reader gave a task to finished it, failed, or waits for its owner (`state`). */
  | { kind: "task_work"; taskId: string; assignee: Address; state: WorkState }
);

export interface OrgNotificationBase {
  id: string;
  /** The comment, the message, or (for an assignment) the task's title. */
  body: string;
  /** The task's title, or the conversation's. */
  title: string | null;
  /** Who wrote or assigned it (their name). */
  sender: string;
  workspaceId: string | null;
  projectId: string | null;
  createdAt: number;
  readAt: number | null;
}

/** `data` of `task.assigned`, or `null` when it is not one. */
export function parseTaskAssigned(x: unknown): TaskAssignedData | null {
  if (typeof x !== "object" || x === null) return null;
  const d = x as Record<string, unknown>;
  const assignee = parseAddress(d.assignee);
  if (!assignee || typeof d.title !== "string" || typeof d.owner !== "string" || typeof d.workspaceId !== "string") return null;
  return {
    title: d.title, assignee, owner: d.owner, workspaceId: d.workspaceId,
    assigneeLabel: typeof d.assigneeLabel === "string" ? d.assigneeLabel : null,
    projectId: typeof d.projectId === "string" ? d.projectId : null,
  };
}

// ---------------------------------------------------------------- bot work (docs/design/company-and-federation.md § 2)

/** Where a bot's task is in its work: `queued → claimed → running → waiting_owner → done | failed`. */
export type WorkState = "queued" | "claimed" | "running" | "waiting_owner" | "done" | "failed";
export const WORK_STATES: readonly WorkState[] = ["queued", "claimed", "running", "waiting_owner", "done", "failed"];

/**
 * Every move work may make (the portal's `tasks::work::TRANSITIONS`; a personal board's local queue keeps the same). Leaving
 * `claimed` or `running` is the claiming host's alone; a stale claim may also be taken back (`→ claimed`).
 */
export const WORK_TRANSITIONS: readonly (readonly [WorkState, WorkState])[] = [
  ["queued", "claimed"],
  ["claimed", "running"], ["claimed", "waiting_owner"], ["claimed", "queued"], ["claimed", "failed"],
  ["running", "done"], ["running", "failed"], ["running", "waiting_owner"],
  ["waiting_owner", "claimed"], ["waiting_owner", "done"], ["waiting_owner", "failed"],
  ["failed", "queued"], ["done", "queued"],
];

export const workMoveAllowed = (from: WorkState, to: WorkState): boolean => WORK_TRANSITIONS.some(([a, b]) => a === from && b === to);
