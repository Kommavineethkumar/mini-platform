// Task assignment and the org inbox (docs/PORTAL_API.md § Team board, docs/design/company-and-federation.md § 1): the wire
// shapes of crates/mini-portal/src/tasks.rs that other apps read. Pure types, one parser and how an inbox words a row.
import { addressParts, parseAddress, type Address } from "./address";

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
  /**
   * Mentioned in a message; with `why`, told without being named: it answers a message of the reader's (`reply`), or it is the
   * latest one of a direct message to them (`direct`, one row for each conversation). Two are about the reader's own list: a reminder
   * of a message they saved (`saved`), and one of theirs that could not go at its time (`unsent`; `messageId` is the id it waited under).
   * `thanks`: `sender` thanked the reader in a place called `title`; both ids are the thanks' own. `question`: it has answers to pick, and `body` holds them all (itemQuestion.ts).
   */
  | { kind: "message"; conversationId: string; messageId: string; why?: "reply" | "direct" | "saved" | "unsent" | "thanks"; question?: true }
  /** A task was assigned to the reader, or to one of the reader's bots (`assignee`). `via`: the agent, or the team's rule, that did it for `sender`. */
  | { kind: "task_assigned"; taskId: string; assignee: Address; via?: string }
  /**
   * Bot work the reader asked for came to `state`: a bot they gave a task to finished it, failed, or waits for its owner; or
   * the part of a task they gave someone, which that person handed to their own bot, finished or failed. `sender` is the
   * bot's owner.
   */
  | { kind: "task_work"; taskId: string; assignee: Address; state: WorkState }
  /** Someone asked for a high-risk task's approval and the reader may decide it. One row per task; gone once decided. */
  | { kind: "review_requested"; taskId: string }
  /** The exact current assigned Agent plan needs changes from its author. */
  | { kind: "assigned_plan_changes"; taskId: string }
  /** A revised assigned Agent plan is waiting for the current named reviewer. */
  | { kind: "assigned_plan_revision_ready"; taskId: string }
  /** The named reviewer recorded a decision on the author’s exact published revision. */
  | { kind: "assigned_plan_revision_decided"; taskId: string }
  | { kind: "assigned_plan_successor_ready" | "assigned_plan_successor_decided"; taskId: string }
);

/** Whether Mini's copy of a linked external review is up to date (Prompt 39). */
export type ExternalReviewState = "current" | "stale" | "no_access" | "disconnected";

/**
 * A pull request or issue linked to the Mini task that holds its review (Prompt 39). `item` is a read-only mirror of the
 * provider's fields (`mirrored`); the task's own fields (`miniOwned`) belong to Mini and a sync never changes them.
 */
export interface ExternalReview {
  id: string;
  taskId: string;
  projectId: string;
  source: { id: string; provider: string; scope: string; status: "active" | "no_access" | "disconnected" };
  item: { kind: "pull_request" | "issue"; number: number; title: string; url: string; state: string; author: string; updatedAt: number };
  state: ExternalReviewState;
  /** The last successful update. */
  lastSyncedAt: number;
  /** The last failed attempt, and why (cleared by the next success). */
  lastCheckAt: number | null;
  lastError: string | null;
  mirrored: string[];
  miniOwned: string[];
}

export interface OrgNotificationBase {
  /** Present when the row's task holds a linked external review. */
  externalReview?: ExternalReview;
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
  /** It gave the reader a task that is done or with somebody else now: read, and waiting on nobody. */
  settled?: true;
  /** The date of the row's task (`YYYY-MM-DD`), when it has one. */
  due?: string;
}

/**
 * A row about a shared app (docs/design/builder-share.md), given only to who asks for them (`?apps=1`): someone shared an app
 * with the reader, someone asks the reader to let one be shared, or the reader's own request was answered. `title` is the app's name.
 */
export interface AppListingNotification extends OrgNotificationBase {
  kind: "app_shared" | "app_review" | "app_decided";
  listingId: string;
  packageId: string;
  version: string;
  /** The listing now: `approved`, `pending`, `rejected` or `blocked`. */
  status: string;
}
/** An announcement to the reader (docs/PORTAL_API.md, "Announcements"), given only to who asks for them (`?news=1`). `title` is its title. */
export interface AnnouncementNotification extends OrgNotificationBase {
  kind: "announcement";
  announcementId: string;
  /** It asks the reader to confirm that they read it, and they have not yet. */
  confirm: boolean;
}
/** A question about covering for somebody who is away (docs/PORTAL_API.md, "Time away"), given only to who asks for them (`?away=1`). */
export interface AwayNotification extends OrgNotificationBase {
  kind: "time_away";
  /** `sender` asks the reader to cover; otherwise `sender` cannot cover the reader's own days. */
  asks: boolean;
  /** The first and the last day, `YYYY-MM-DD`. */
  from: string;
  until: string;
}
/** What a row about looking after a shared app says (docs/PORTAL_API.md, "Who looks after an app"). */
export const APP_KEEPING_KINDS = ["app_offer", "app_passed", "app_declined", "app_given", "app_alone", "app_retired"] as const;
/**
 * A row about who looks after a shared app, or that it was retired, given only to who asks for them (`?keeping=1`): the reader is
 * asked to look after it, somebody said yes or no, its owner left, or it is not used any more. `title` is the app's name.
 */
export interface AppKeepingNotification extends OrgNotificationBase {
  kind: (typeof APP_KEEPING_KINDS)[number];
  packageId: string;
  /** What to use from now on, when the app was retired for another one. */
  instead?: { packageId: string; name: string };
}
export const isKeepingNotification = (n: { kind?: unknown }): n is AppKeepingNotification => (APP_KEEPING_KINDS as readonly unknown[]).includes(n.kind);
const KEEPING_SAYS: Record<AppKeepingNotification["kind"], string> = {
  app_offer: "asks you to look after", app_passed: "now looks after", app_declined: "said no to looking after",
  app_given: "left, so you now look after", app_alone: "left, so who looks after", app_retired: "retired",
};
/** Somebody offers the reader's workspace a part in one project (docs/PORTAL_API.md, "Projects shared between workspaces"), given only to who asks for them (`?shares=1`). `title` is the project's name. */
export interface ProjectShareNotification extends OrgNotificationBase {
  kind: "project_share";
}
/** The rows that are not about work: a shared app, who looks after one, an announcement, time away, or a project offered. */
export type AppNotification = AppListingNotification | AppKeepingNotification | AnnouncementNotification | AwayNotification | ProjectShareNotification;
export const isAppNotification = (n: OrgNotification | AppNotification): n is AppNotification => n.kind === "app_shared" || n.kind === "app_review" || n.kind === "app_decided" || n.kind === "announcement" || n.kind === "time_away" || n.kind === "project_share" || isKeepingNotification(n);

/** {@link notificationWords} for a row about an app, an announcement or time away. */
export function appNotificationWords(n: AppNotification): { who: string; action: string } {
  if (n.kind === "time_away") return { who: n.sender, action: n.asks ? "asks you to cover" : "cannot cover for you" };
  if (n.kind === "project_share") return { who: n.sender, action: "asks your workspace to take part in" };
  if (n.kind === "announcement") return { who: n.sender, action: n.confirm ? "asks you to confirm you read" : "announced" };
  if (isKeepingNotification(n)) return { who: n.sender, action: KEEPING_SAYS[n.kind] };
  return { who: n.sender, action: n.kind === "app_shared" ? "shared an app with you" : n.kind === "app_review" ? "asks to share an app" : n.status === "approved" ? "said yes to sharing" : "said no to sharing" };
}

/** One about the reader's own list, not from anybody: a reminder of a message they saved, or one of theirs that could not go at its time. */
export const isOwnNotice = (n: { kind?: unknown; why?: unknown }): boolean => n.kind === "message" && (n.why === "saved" || n.why === "unsent");

/** Somebody thanked the reader. It asks for nothing. */
export const isThanks = (n: { kind?: unknown; why?: unknown }): boolean => n.kind === "message" && n.why === "thanks";

/**
 * How an inbox words a row: who did it (`who`, a person's name, or for bot work "<owner>'s bot") and what (`action`), shown
 * before the task's or the conversation's title. Bot work names the bot and what came of it, never "your task": it also
 * reaches someone who gave the task's parent to the bot's owner.
 */
export function notificationWords(n: OrgNotification): { who: string; action: string } {
  switch (n.kind) {
    case "task_assigned":
      return { who: n.sender, action: addressParts(n.assignee)?.kind === "bot" ? "assigned your bot" : "assigned you" };
    case "task_work":
      return { who: `${n.sender}'s bot`, action: n.state === "done" ? "finished" : n.state === "failed" ? "could not finish" : n.state === "waiting_owner" ? "is waiting for its owner on" : "is working on" };
    case "review_requested":
      return { who: n.sender, action: "asked you to review" };
    case "assigned_plan_changes":
      return { who: n.sender, action: "requested Agent plan changes for" };
    case "assigned_plan_revision_ready":
      return { who: n.sender, action: "published a revised Agent plan for" };
    case "assigned_plan_revision_decided":
      return { who: n.sender, action: "reviewed the revised Agent plan for" };
    case "assigned_plan_successor_ready":
      return { who: n.sender, action: "published version 3 of the Agent plan for" };
    case "assigned_plan_successor_decided":
      return { who: n.sender, action: "reviewed version 3 of the Agent plan for" };
    case "message":
      // About the reader's own list, not from anybody: a reminder of a message they saved, and one of theirs that could not go at its time.
      if (n.why === "saved") return { who: "You", action: n.sender ? `asked to come back to ${n.sender}'s message in` : "asked to come back to a message in" };
      if (n.why === "thanks") return { who: n.sender, action: "thanked you in" };
      if (n.why === "unsent") return { who: "Portal", action: "could not send your message to" };
      return { who: n.sender, action: n.why === "reply" ? "replied to you in" : n.why === "direct" ? "sent you" : "mentioned you in" };
    default:
      return { who: n.sender, action: "mentioned you in" };
  }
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
