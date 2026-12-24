// Sharing the board as it is on screen: the payload for `POST /orgs/{org}/snapshots` (docs/PORTAL_API.md § Shared snapshots). Pure.
import { explain } from "./core";
import { dueWords } from "./dueAhead";
import type { DueOn } from "./dueAhead";
import type { Board, Filter, Milestone, Task } from "./core";
import type { KindFilter } from "./decisions";
import { QUICK_FILTERS } from "./triage";
import type { Quick } from "./triage";

/** The portal refuses a body over 256 KB; stay clear of it. */
export const SNAPSHOT_MAX_BYTES = 240 * 1024;
export const TITLE_MAX = 120;

export interface SnapshotFilter {
  who: Filter;
  query: string;
  quick: Quick[];
  field: { name: string; value: string } | null;
  kind?: Exclude<KindFilter, "all">;
  /** Gone quiet (Labs) is on: started cards with no change for this many days. */
  quiet?: number;
  /** Since you last looked (Labs) is on: tasks that changed since the sharer's last visit. */
  since?: true;
  /** Following is on: the tasks the sharer follows. */
  following?: true;
  /** Requests is on: the tasks that came from a request form. */
  requests?: true;
  /** A day pressed on Due dates ahead (Labs): that day, or "past" for tasks past their date. */
  due?: DueOn;
  milestone?: "none" | Pick<Milestone, "id" | "title">;
}
export interface SnapshotInput {
  board: Board;
  workspaceId: string;
  projectId?: string;
  filter: SnapshotFilter;
  /** The tasks on screen, after every filter. */
  shown: Task[];
  total: number;
  includeNotes?: boolean;
  title?: string;
  view?: "board" | "table";
}
export interface SnapshotRequest {
  kind: "board";
  title: string;
  share: { workspaceId: string; projectId?: string };
  body: { board: Record<string, unknown>; filter: Record<string, unknown>; counts: { shown: number; total: number }; view: string; tasks: Record<string, unknown>[] };
}

/** The filters in words, for the title and the confirmation: "Me, Overdue, “login”". Empty when nothing is filtered. */
export function describeFilter(f: SnapshotFilter): string {
  const parts: string[] = [];
  if (f.who === "me") parts.push("Assigned to me");
  else if (f.who === "agents") parts.push("Assigned to agents");
  if (f.kind === "tasks") parts.push("Tasks only");
  else if (f.kind === "decisions") parts.push("Decisions only");
  if (f.milestone === "none") parts.push("No milestone");
  else if (f.milestone) parts.push(`Milestone: ${f.milestone.title}`);
  for (const q of QUICK_FILTERS) if (f.quick.includes(q.id)) parts.push(q.label);
  if (f.quiet) parts.push(`Gone quiet for ${f.quiet} days`);
  if (f.since) parts.push("Changed since the last visit");
  if (f.following) parts.push("Followed by the sharer");
  if (f.requests) parts.push("Asked for with a form");
  if (f.due) parts.push(dueWords(f.due));
  if (f.field?.value) parts.push(`${f.field.name}: ${f.field.value}`);
  if (f.query.trim()) parts.push(`“${f.query.trim()}”`);
  return parts.join(", ");
}

export function snapshotTitle(board: Pick<Board, "workspace" | "project">, filter: SnapshotFilter, shown: number, total: number): string {
  const where = [board.workspace?.name, board.project?.name].filter(Boolean).join(" · ") || "Board";
  const f = describeFilter(filter);
  const t = f ? `${where} board: ${f} (${shown} of ${total})` : `${where} board (${total} ${total === 1 ? "task" : "tasks"})`;
  return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1)}…` : t;
}

function slim(t: Task, includeNotes: boolean): Record<string, unknown> {
  const o: Record<string, unknown> = {
    id: t.id, title: t.title, column: t.column, order: t.order, assignee: t.assignee, assigneeLabel: t.assigneeLabel, due: t.due, labels: t.labels, fields: t.fields ?? {},
    commentCount: t.commentCount, createdBy: t.createdBy, updatedAt: t.updatedAt,
  };
  if (includeNotes && t.notes) o.notes = t.notes.length > 2000 ? `${t.notes.slice(0, 2000)}…` : t.notes;
  if (t.blocked !== undefined) o.blocked = t.blocked;
  if (t.blockedBy?.length) o.blockedBy = t.blockedBy;
  return o;
}

const size = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;

/**
 * The request that shares the filtered board with the members of its workspace or project.
 * Default notes may be dropped to fit a snapshot. When the sharer explicitly requested notes, ask before omitting them.
 */
export function buildSnapshot(i: SnapshotInput): SnapshotRequest {
  const body = (notes: boolean): SnapshotRequest["body"] => ({
    board: {
      id: i.board.id, workspace: i.board.workspace, project: i.board.project, columns: i.board.columns,
      fields: i.board.fields, cardFields: i.board.cardFields, template: i.board.template ?? null,
    },
    filter: {
      who: i.filter.who, query: i.filter.query.trim(), quick: i.filter.quick, field: i.filter.field?.value ? i.filter.field : null,
      ...(i.filter.kind ? { kind: i.filter.kind } : {}),
      ...(i.filter.quiet ? { quiet: i.filter.quiet } : {}),
      ...(i.filter.since ? { since: true } : {}),
      ...(i.filter.following ? { following: true } : {}),
      ...(i.filter.requests ? { requests: true } : {}),
      ...(i.filter.due ? { due: i.filter.due } : {}),
      ...(i.filter.milestone ? { milestone: i.filter.milestone } : {}),
    },
    counts: { shown: i.shown.length, total: i.total },
    view: i.view ?? "board",
    tasks: i.shown.map((t) => slim(t, notes)),
  });
  let b = body(i.includeNotes !== false);
  if (size(b) > SNAPSHOT_MAX_BYTES) {
    const withoutNotes = i.includeNotes === false ? b : body(false);
    if (size(withoutNotes) > SNAPSHOT_MAX_BYTES) throw new Error("This view is too big to share. Filter the board to fewer tasks first.");
    if (i.includeNotes === true) throw new Error("This view is too big to share with task notes. Filter the board or uncheck Include task notes and try again.");
    b = withoutNotes;
  }
  const title = (i.title ?? "").trim().slice(0, TITLE_MAX) || snapshotTitle(i.board, i.filter, i.shown.length, i.total);
  return { kind: "board", title, share: i.projectId ? { workspaceId: i.workspaceId, projectId: i.projectId } : { workspaceId: i.workspaceId }, body: b };
}

/** The `body.tasks[n].notes` paths of a `400 secret_detected`, or null when the error is something else. */
export function secretPaths(e: unknown): string[] | null {
  const d = (e as { detail?: { reason?: string; paths?: unknown } } | null)?.detail;
  if (!d || d.reason !== "secret_detected") return null;
  return Array.isArray(d.paths) ? d.paths.map(String) : [];
}

/** A refusal in words, naming the tasks the portal found a secret in. Falls back to `explain` for any other error. */
export function snapshotError(e: unknown, req: Pick<SnapshotRequest, "body"> | null): string {
  const paths = secretPaths(e);
  if (!paths) return explain(e);
  const where = new Set<string>();
  for (const p of paths) {
    const m = /^body\.tasks\[(\d+)\]\.(\w+)/.exec(p);
    const task = m && req ? (req.body.tasks[Number(m[1])] as { title?: string } | undefined) : undefined;
    where.add(task?.title ? `“${task.title}” (${m![2]})` : p.startsWith("title") ? "the title" : p);
  }
  const list = [...where].slice(0, 3).join(", ");
  return `Not shared: the portal found what looks like a secret in ${list || "this view"}. Remove it, or share without notes.`;
}
