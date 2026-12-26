// "Since you last looked" on a project: the small picture of it that is kept on this device, what is new against that picture,
// and in which words. Pure; sections/SinceLooked.tsx keeps, reads and draws it.
//
// It compares with what was there and never with `updatedAt`, so an edited note is not news: only tasks that were open and are
// finished, new tasks, new check-ins and closed milestones. A task that was only changed, and an item somebody shared, are in the
// project's own line (`movedSince`) and never in the count on its card. "New" is told by the portal's own times, not by this device's clock.
// The person's own new tasks and check-ins are left out; who finished a task or closed a milestone is not in the data, so those
// count for everybody and are never said to be anybody's.
import { bare } from "./util";
import type { ProjectRow } from "./projects";
import type { Milestone, OrgTask, ProjectUpdate, SnapshotMeta } from "./types";

/** Open tasks kept for one project; on a larger board the longest unchanged are left out and never claimed as finished. */
export const OPEN_CAP = 200;
/** Projects remembered for one person in one organisation: the ones looked at last. */
export const PROJECT_CAP = 40;
/** An older picture says nothing useful any more: almost everything would be news. */
export const STALE_MS = 90 * 86_400_000;

export interface Looked {
  v: 1;
  /** When the person last looked, on this device's clock. */
  at: number;
  /** The newest task's creation time, as the portal says it. */
  newest: number;
  open: readonly string[];
  /** The latest check-in's time (0: there was none), or null when the portal did not say. */
  checkin: number | null;
  /** How many milestones were closed, or null when the portal did not say. */
  closed: number | null;
}

type Row = Pick<ProjectRow, "latestUpdate" | "milestonesClosed" | "countsFrom">;

/** The project as it is now. What this read could not tell keeps what `before` knew. */
export function takeLooked(row: Row, tasks: readonly OrgTask[], now: number, before?: Looked | null): Looked {
  const open = tasks.filter((t) => !t.done);
  const kept = open.length > OPEN_CAP ? [...open].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, OPEN_CAP) : open;
  return {
    v: 1, at: now, open: kept.map((t) => t.id),
    newest: tasks.reduce((n, t) => Math.max(n, t.createdAt ?? 0), before?.newest ?? 0),
    checkin: row.latestUpdate ? Math.max(row.latestUpdate.createdAt, before?.checkin ?? 0) : row.countsFrom === "server" ? before?.checkin ?? 0 : before?.checkin ?? null,
    closed: row.milestonesClosed ?? before?.closed ?? null,
  };
}

const count = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
/** What was stored, or null when any of it is not what this file writes, or too old: then it is a first visit. */
export function parseLooked(raw: unknown, now: number): Looked | null {
  const o = raw as Partial<Looked> | null | undefined;
  if (!o || typeof o !== "object" || o.v !== 1 || !count(o.at) || !count(o.newest) || now - o.at > STALE_MS) return null;
  if (!Array.isArray(o.open) || o.open.length > OPEN_CAP || !o.open.every((id) => typeof id === "string")) return null;
  if (!(o.checkin === null || count(o.checkin)) || !(o.closed === null || count(o.closed))) return null;
  return o as Looked;
}

export interface ProjectNews {
  finished: OrgTask[];
  fresh: OrgTask[];
  /** The latest check-in when it is new and somebody else's. */
  checkin: ProjectUpdate | null;
  /** How many more milestones are closed. */
  closed: number;
  total: number;
}

export const byMe = (u: Pick<ProjectUpdate, "author" | "authorId">, meId: string) => bare(u.author?.id ?? u.authorId ?? "") === bare(meId);
/** Somebody posted since: the one case in which the project's check-ins are worth reading for a count. */
export const checkinsMoved = (seen: Looked, row: Row): boolean => seen.checkin !== null && !!row.latestUpdate && row.latestUpdate.createdAt > seen.checkin;
export const checkinsSince = ({ checkin }: Looked, list: readonly ProjectUpdate[], meId: string): ProjectUpdate[] =>
  checkin === null ? [] : list.filter((u) => u.createdAt > checkin && !byMe(u, meId));

export function projectNews(seen: Looked, row: Row, tasks: readonly OrgTask[], meId: string): ProjectNews {
  const was = new Set(seen.open), me = bare(meId);
  const isNew = (t: OrgTask) => (t.createdAt ?? 0) > seen.newest && !was.has(t.id);
  const newest = (a: OrgTask, b: OrgTask) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
  const finished = tasks.filter((t) => t.done && (was.has(t.id) || isNew(t))).sort(newest);
  const fresh = tasks.filter((t) => !t.done && isNew(t) && bare(t.createdBy?.id) !== me).sort(newest);
  const checkin = row.latestUpdate && checkinsMoved(seen, row) && !byMe(row.latestUpdate, meId) ? row.latestUpdate : null;
  const closed = seen.closed === null || row.milestonesClosed === null ? 0 : Math.max(0, row.milestonesClosed - seen.closed);
  return { finished, fresh, checkin, closed, total: finished.length + fresh.length + (checkin ? 1 : 0) + closed };
}

/** What the project's line says beside its news: open tasks changed since `seen`, the last changed first, and what others shared.
 *  The portal does not say who changed a task, so this holds the person's own changes too. */
export function movedSince(seen: Looked, tasks: readonly OrgTask[], shared: readonly SnapshotMeta[], meId: string): { changed: OrgTask[]; shared: SnapshotMeta[] } {
  const was = new Set(seen.open);
  return {
    changed: tasks.filter((t) => !t.done && (was.has(t.id) || (t.createdAt ?? 0) <= seen.newest) && (t.updatedAt ?? 0) > seen.at).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)),
    shared: shared.filter((m) => m.createdAt > seen.at && bare(m.authorId) !== bare(meId)),
  };
}

/** The milestones that `n` more closed ones most likely are: those changed last. */
export const closedLately = (list: readonly Milestone[], n: number): Milestone[] =>
  list.filter((m) => m.status === "closed").sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, n);

const some = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : "");
/** "3 tasks finished, 1 new check-in, 1 milestone closed". Empty when there is nothing new. */
export const newsWords = (n: ProjectNews, checkins = n.checkin ? 1 : 0, moved: { changed: readonly unknown[]; shared: readonly unknown[] } = { changed: [], shared: [] }): string => [
  some(n.finished.length, "task finished", "tasks finished"),
  some(n.fresh.length, "new task", "new tasks"),
  some(moved.changed.length, "task changed", "tasks changed"),
  some(checkins, "new check-in", "new check-ins"),
  some(n.closed, "milestone closed", "milestones closed"),
  some(moved.shared.length, "new shared item", "new shared items"),
].filter(Boolean).join(", ");

/** "Since today at 14:10", "Since yesterday", "Since Tuesday", "Since Mar 5" or "Since 5 Mar". */
export function sinceWords(at: number, now: number): string {
  const a = new Date(at), b = new Date(now);
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
  const days = day(b) - day(a);
  if (days <= 0) return `Since today at ${a.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  if (days === 1) return "Since yesterday";
  return `Since ${a.toLocaleDateString(undefined, days < 7 ? { weekday: "long" } : { month: "short", day: "numeric" })}`;
}

// ---------------------------------------------------------------- where it is kept

export interface LookedScope { account: string; user: string; org: string }
/** One entry for each project, so two windows never write over each other's other projects. */
export const lookedPrefix = (s: LookedScope): string => `portal.looked.${[s.account, bare(s.user), bare(s.org)].map(encodeURIComponent).join("/")}/`;
export const lookedKey = (s: LookedScope, project: string): string => lookedPrefix(s) + encodeURIComponent(bare(project));

/** What to forget: projects this person no longer sees (`visible`, when it is known), and the longest unvisited over the cap. */
export function toForget(all: ReadonlyMap<string, Looked>, visible?: ReadonlySet<string>): string[] {
  const gone = visible ? [...all.keys()].filter((id) => !visible.has(id)) : [];
  const left = [...all].filter(([id]) => !gone.includes(id)).sort(([, a], [, b]) => b.at - a.at);
  return [...gone, ...left.slice(PROJECT_CAP).map(([id]) => id)];
}
