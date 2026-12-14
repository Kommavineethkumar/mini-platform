// A project's shared home (Prompt 21): "what are we working on, what needs me, and where is the evidence?"
// Pure functions over records the Portal already serves — the project's tasks from `GET /orgs/{o}/tasks` and the
// project's shared snapshots from `GET /orgs/{o}/snapshots?project=` — so the home is a view, never a second store.
// Personal boards have no project, and snapshots are filtered by the server's own scope check, so nothing private
// reaches this model; what two members of a project see here is the same apart from the "needs you" marks.
import { addressParts } from "@mini/types";
import type { OrgTask, SnapshotMeta } from "./types";
import { bare } from "./util";

/** How many of each list the home shows before pointing at the owning app for the rest. */
export const HOME_LIMIT = 5;

/** The column a bot leaves finished work in for a person to check — same rule as Team Board's `reviewColumn`. */
export const isReviewColumn = (name: string | undefined): boolean =>
  !!name && (/\b(review|verify|verification|qa)\b/i.test(name) || /review|verif/i.test(name));

export type ReviewKind = "approval" | "review";
export interface ReviewItem { task: OrgTask; kind: ReviewKind; needsMe: boolean }
export interface NextItem { task: OrgTask; mine: boolean; blocked: boolean; overdue: boolean }
export interface PinnedItem { snapshot: SnapshotMeta; pinned: boolean }

export interface ProjectHome {
  next: NextItem[]; nextTotal: number;
  reviews: ReviewItem[]; reviewTotal: number; reviewsForMe: number;
  pinned: PinnedItem[];
  /** What this portal cannot answer, in plain words, so an older deployment explains itself instead of looking empty. */
  missing: string[];
}

export interface HomeInput {
  /** The project this home is for. Rows of any other project are dropped here, not trusted to the caller or the server. */
  projectId: string;
  tasks: readonly OrgTask[];
  /** The project's live shared snapshots; `null` when this portal has no snapshots route at all. */
  snapshots: readonly SnapshotMeta[] | null;
  meId: string;
  today: string;
  /** May decide agent-run approvals and close reviews here (project manager, workspace admin, org admin). */
  manages: boolean;
}

const isUser = (a: string | null | undefined, me: string) => {
  const p = a ? addressParts(a) : null;
  return p?.kind === "user" && p.host === null && p.id === me;
};
const isMyBot = (a: string | null | undefined, me: string) => {
  const p = a ? addressParts(a) : null;
  return p?.kind === "bot" && p.host === null && p.owner === me;
};

/** Whether a review is the caller's to act on: their approval to decide, or work they (or their bot) handed off coming back. */
export function reviewNeedsMe(t: OrgTask, kind: ReviewKind, meId: string, manages: boolean): boolean {
  const me = bare(meId);
  if (kind === "approval") return manages;
  return isUser(t.assignedBy, me) || isMyBot(t.assignee, me) || isUser(t.assignee, me);
}

const due = (t: OrgTask) => t.due ?? "9999-12-31";
const byTitle = (a: OrgTask, b: OrgTask) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id);

/**
 * Only this project's records. The portal's snapshot list returns everything the caller may see
 * (org-wide notes, other projects) whatever `?project=` says, and older portals ignore it too.
 */
export function ofProject<T extends { projectId?: string | null }>(rows: readonly T[], projectId: string): T[] {
  const pid = bare(projectId);
  return pid ? rows.filter((r) => !!r.projectId && bare(r.projectId) === pid) : [];
}

export function projectHome(input: HomeInput): ProjectHome {
  const me = bare(input.meId);
  const open = ofProject(input.tasks, input.projectId).filter((t) => !t.done);
  const snapshots = input.snapshots === null ? null : ofProject(input.snapshots, input.projectId);
  const missing: string[] = [];

  const reviews: ReviewItem[] = [];
  const rest: OrgTask[] = [];
  for (const t of open) {
    const kind: ReviewKind | null = t.approvalStatus === "pending" ? "approval" : isReviewColumn(t.columnName) ? "review" : null;
    if (kind) reviews.push({ task: t, kind, needsMe: reviewNeedsMe(t, kind, me, input.manages) });
    else rest.push(t);
  }
  // Yours first, then the longest waiting: a review that sat all week is the one to clear.
  reviews.sort((a, b) => Number(b.needsMe) - Number(a.needsMe) || (a.task.updatedAt ?? 0) - (b.task.updatedAt ?? 0) || byTitle(a.task, b.task));

  const next: NextItem[] = rest
    .map((t) => ({ task: t, mine: isUser(t.assignee, me), blocked: !!t.blocked, overdue: !!t.due && t.due < input.today }))
    // Startable work first (a blocked card cannot be picked up), then yours, then the earliest due.
    .sort((a, b) => Number(a.blocked) - Number(b.blocked) || Number(b.mine) - Number(a.mine) || due(a.task).localeCompare(due(b.task)) || byTitle(a.task, b.task));

  if (open.length > 0 && !open.some((t) => "approvalStatus" in t)) {
    missing.push("This portal does not report approval requests, so reviews come from the board's Review column only.");
  }
  if (open.length > 0 && !open.some((t) => "blocked" in t)) {
    missing.push("This portal does not report task dependencies, so blocked tasks are not marked.");
  }

  let pinned: PinnedItem[] = [];
  if (snapshots === null) {
    missing.push("This portal cannot share snapshots, so there are no supporting items to show. Ask an admin to update it.");
  } else {
    const pins = snapshots.filter((s) => s.pinnedAt != null).sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0));
    const pinsKnown = snapshots.length === 0 || snapshots.some((s) => "pinnedAt" in s);
    if (!pinsKnown) {
      missing.push("This portal predates pinning, so the latest items shared to this project are shown instead.");
      pinned = [...snapshots].sort((a, b) => b.createdAt - a.createdAt).slice(0, HOME_LIMIT).map((s) => ({ snapshot: s, pinned: false }));
    } else {
      pinned = pins.slice(0, HOME_LIMIT).map((s) => ({ snapshot: s, pinned: true }));
    }
  }

  return {
    next: next.slice(0, HOME_LIMIT), nextTotal: next.length,
    reviews: reviews.slice(0, HOME_LIMIT), reviewTotal: reviews.length, reviewsForMe: reviews.filter((r) => r.needsMe).length,
    pinned, missing,
  };
}

/** Missing expiry metadata remains compatible with older Portal deployments. */
export function evidenceIsCurrent(item: Pick<SnapshotMeta, "expiresAt">, now = Date.now()): boolean {
  return item.expiresAt == null || item.expiresAt > now;
}

/** Shared items of this project that could be pinned: live, not yet pinned, newest first. */
export function pinCandidates(snapshots: readonly SnapshotMeta[]): SnapshotMeta[] {
  return snapshots.filter((s) => s.pinnedAt == null).sort((a, b) => b.createdAt - a.createdAt);
}

/** May pin or unpin: the person who shared it or a manager of the project — the server checks the same rule. */
export const canPin = (s: SnapshotMeta, meId: string, manages: boolean) => manages || bare(s.authorId) === bare(meId);
