// Project hub rollups: one pass over the org's tasks gives every project its progress, overdue count and health.
// Pure data, no UI imports (unit-tested in projects.test.ts).
import { addressParts } from "@mini/types";
import type { Context } from "@mini/types";
import type { MeWorkspace, Milestone, OrgTask, Project, ProjectHealth, ProjectStatus, ProjectSummary, ProjectUpdate } from "./types";
import { bare, fmtDate } from "./util";

export const HEALTH: ProjectHealth[] = ["on_track", "at_risk", "off_track"];
export const HEALTH_LABEL: Record<ProjectHealth, string> = { on_track: "On track", at_risk: "At risk", off_track: "Off track" };
export const HEALTH_KIND: Record<ProjectHealth, "ok" | "warn" | "danger"> = { on_track: "ok", at_risk: "warn", off_track: "danger" };
export const isHealth = (x: unknown): x is ProjectHealth => typeof x === "string" && (HEALTH as string[]).includes(x);

export const PROJECT_STATUSES: ProjectStatus[] = ["planned", "active", "at_risk", "paused", "completed", "archived"];
export const STATUS_LABEL: Record<ProjectStatus, string> = { planned: "Planned", active: "Active", at_risk: "At risk", paused: "Paused", completed: "Completed", archived: "Archived" };
export const STATUS_KIND: Record<ProjectStatus, "ok" | "warn" | "danger" | "progress" | "neutral"> = { planned: "neutral", active: "progress", at_risk: "warn", paused: "neutral", completed: "ok", archived: "neutral" };
export const isStatus = (x: unknown): x is ProjectStatus => typeof x === "string" && (PROJECT_STATUSES as string[]).includes(x);
/** Where a row's health came from, in words (health is never shown by colour alone). */
export const HEALTH_FROM_LABEL: Record<"portal" | "checkin" | "tasks", string> = {
  portal: "Set by a project manager",
  checkin: "From the latest check-in",
  tasks: "Worked out from overdue work and the target date",
};

/** Local calendar date as `YYYY-MM-DD` (task `due` dates are calendar dates, not instants). */
export function isoDay(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return isoDay(new Date(y, m - 1, d + n));
}

export const isMine = (t: OrgTask, meId: string) => {
  const p = t.assignee ? addressParts(t.assignee) : null;
  return p?.kind === "user" && p.host === null && p.id === bare(meId);
};
/** Assigned to a bot, or to a free-text agent from before bots had addresses. */
export const isBotTask = (t: OrgTask) => (t.assignee ? addressParts(t.assignee)?.kind === "bot" : !!t.assigneeLabel);
export const isOverdue = (t: OrgTask, today: string) => !t.done && !!t.due && t.due < today;
export const isDueSoon = (t: OrgTask, today: string, days = 7) => !t.done && !!t.due && t.due >= today && t.due <= addDays(today, days);

export interface ProjectRow {
  /** Project id, or `ws:<workspace id>` for tasks on the workspace's own board. */
  key: string;
  kind: "project" | "workspace";
  workspaceId: string;
  workspaceName: string;
  projectId: string | null;
  name: string;
  /** The workspace that owns it, when this row's only takes part in it. */
  sharedFrom: string | null;
  /** The workspaces that take part in it. */
  sharedWith: string[];
  /** The caller's own role here: project `manager`/`member`, workspace `admin`/`member`, or null when they see it through the org. */
  role: string | null;
  roleLabel: string;
  /** True when the caller is a member of the project (or of the workspace, for a workspace board). */
  member: boolean;
  /** May manage members of this project (project manager, workspace admin, org owner/admin). */
  manages: boolean;
  total: number; open: number; done: number; overdue: number; dueSoon: number; mine: number; mineOpen: number; unassigned: number; agents: number;
  /** Open tasks waiting on another task (`blockedBy`, when the portal sends it). */
  blocked: number;
  /** Done share, 0–100, rounded. */
  pct: number;
  health: ProjectHealth;
  /**
   * `portal` when a manager set the project's health directly (owner decision 3: it wins), `checkin` when it comes
   * from the latest check-in, otherwise worked out from the tasks.
   */
  healthFrom: "portal" | "checkin" | "tasks";
  targetDate: string | null;
  nextDue: string | null;
  description: string | null;
  /** Project status (`planned` … `archived`) when the portal sends one. */
  status: ProjectStatus | null;
  leadUserId: string | null;
  leadName: string | null;
  memberCount: number | null;
  milestonesOpen: number;
  /** Closed milestones, from the server's rollup; null when it did not say. */
  milestonesClosed: number | null;
  nextMilestone: string | null;
  latestUpdate: ProjectUpdate | null;
  /** `server` when the counts came from `GET …/projects/summary`, `tasks` when rolled up here from the org's tasks. */
  countsFrom: "server" | "tasks";
}

/** Health from the tasks when the portal does not send one. Past target date with open work, or a quarter of the open work overdue, is off track. */
export function deriveHealth(r: { open: number; overdue: number; targetDate?: string | null }, today: string): ProjectHealth {
  if (r.open === 0) return "on_track";
  if (r.targetDate && r.targetDate < today) return "off_track";
  if (r.overdue >= 5 || r.overdue / r.open >= 0.25) return "off_track";
  if (r.overdue > 0) return "at_risk";
  if (r.targetDate && r.targetDate <= addDays(today, 7) && r.open > 0) return "at_risk";
  return "on_track";
}

/** Only looking in the project or in the workspace around it means only looking, whatever the other role is, as the Portal has
 *  it. A project manager, a workspace admin and an org admin are above that. */
export const looksOnly = (projectRole: string | undefined, wsRole: string | undefined, orgAdmin: boolean): boolean =>
  !orgAdmin && wsRole !== "admin" && projectRole !== "manager" && (projectRole === "viewer" || wsRole === "viewer");

function roleLabel(projectRole: string | undefined, wsRole: string | undefined, orgAdmin: boolean): string {
  if (projectRole === "manager") return "Project manager";
  if (looksOnly(projectRole, wsRole, orgAdmin)) return projectRole ? "Project viewer" : "Viewer";
  if (projectRole) return "Project member";
  if (wsRole === "admin") return "Workspace admin";
  if (wsRole) return "Workspace member";
  return orgAdmin ? "Org admin" : "Viewer";
}

export interface RollupInput {
  workspaces: MeWorkspace[];
  tasks: OrgTask[];
  meId: string;
  today: string;
  orgAdmin?: boolean;
  orgRole?: string;
  /** Extra project fields from `GET /workspaces/{ws}/projects`, by bare project id. */
  extra?: Map<string, Project>;
  /** Server rollups from `GET /workspaces/{ws}/projects/summary`, by bare project id. Their counts win over the tasks'. */
  summaries?: Map<string, ProjectSummary>;
}

/** One row per project the caller can see, plus a row per workspace board that has tasks. One pass over the tasks. */
export function rollupProjects({ workspaces, tasks, meId, today, orgAdmin = false, orgRole, extra, summaries }: RollupInput): ProjectRow[] {
  const notGuest = orgRole !== "guest";
  const rows = new Map<string, ProjectRow>();
  const blank = (o: Pick<ProjectRow, "key" | "kind" | "workspaceId" | "workspaceName" | "projectId" | "name" | "role" | "roleLabel" | "member" | "manages">): ProjectRow => ({
    ...o, sharedFrom: null, sharedWith: [], total: 0, open: 0, done: 0, overdue: 0, dueSoon: 0, mine: 0, mineOpen: 0, unassigned: 0, agents: 0, blocked: 0, pct: 0,
    health: "on_track", healthFrom: "tasks", targetDate: null, nextDue: null, description: null,
    status: null, leadUserId: null, leadName: null, memberCount: null, milestonesOpen: 0, milestonesClosed: null, nextMilestone: null, latestUpdate: null, countsFrom: "tasks",
  });
  const wsName = new Map<string, string>();
  const wsRole = new Map<string, string>();
  for (const w of workspaces) {
    const wid = bare(w.id);
    wsName.set(wid, w.name);
    if (w.role) wsRole.set(wid, w.role);
    for (const p of w.projects) {
      const pid = bare(p.id), theirs = p.sharedFrom || null;
      // Looking after a workspace that takes part gives nothing in the project: only their own role in it counts there.
      const around = theirs ? undefined : w.role || undefined;
      rows.set(pid, { ...blank({
        key: pid, kind: "project", workspaceId: wid, workspaceName: w.name, projectId: pid, name: p.name,
        role: looksOnly(p.role || undefined, around, orgAdmin) ? "viewer" : p.role || around || null, roleLabel: notGuest ? roleLabel(p.role || undefined, around, orgAdmin) : "Guest",
        member: !!p.role, manages: notGuest && (orgAdmin || around === "admin" || p.role === "manager"),
      }), sharedFrom: theirs, sharedWith: p.sharedWith ?? [] });
    }
  }
  for (const t of tasks) {
    const wid = bare(t.workspaceId || t.scope?.workspace.id);
    const pid = bare(t.projectId ?? t.scope?.project?.id ?? null) || null;
    const key = pid ?? `ws:${wid}`;
    let r = rows.get(key);
    if (!r) {
      // A board the tree did not list (an org admin sees every board): name it from the task's scope.
      const wName = wsName.get(wid) ?? t.scope?.workspace.name ?? "Workspace";
      const role = wsRole.get(wid);
      r = blank(pid
        ? { key, kind: "project", workspaceId: wid, workspaceName: wName, projectId: pid, name: t.scope?.project?.name ?? "Project", role: role ?? null, roleLabel: notGuest ? roleLabel(undefined, role, orgAdmin) : "Guest", member: false, manages: notGuest && (orgAdmin || role === "admin") }
        : { key, kind: "workspace", workspaceId: wid, workspaceName: wName, projectId: null, name: `${wName} board`, role: role ?? null, roleLabel: notGuest ? roleLabel(undefined, role, orgAdmin) : "Guest", member: !!role, manages: notGuest && (orgAdmin || role === "admin") });
      rows.set(key, r);
    }
    r.total++;
    if (t.done) r.done++;
    else {
      r.open++;
      if (isOverdue(t, today)) r.overdue++;
      else if (isDueSoon(t, today)) r.dueSoon++;
      if (t.due && (!r.nextDue || t.due < r.nextDue)) r.nextDue = t.due;
      if (t.blockedBy?.length) r.blocked++;
      if (!t.assignee && !t.assigneeLabel) r.unassigned++;
      else if (isBotTask(t)) r.agents++;
    }
    if (isMine(t, meId)) { r.mine++; if (!t.done) r.mineOpen++; }
  }
  for (const r of rows.values()) {
    const sum = r.projectId ? summaries?.get(r.projectId) : undefined;
    if (sum) {
      // The server counts every task on the board, including ones this person's task read did not return.
      r.total = sum.tasks.total; r.open = sum.tasks.open; r.done = sum.tasks.done; r.overdue = sum.tasks.overdue; r.blocked = sum.tasks.blocked;
      r.memberCount = sum.memberCount; r.milestonesOpen = sum.milestones.open; r.milestonesClosed = sum.milestones.closed; r.nextMilestone = sum.milestones.nextDue;
      r.latestUpdate = sum.latestUpdate; r.countsFrom = "server";
      if (sum.lead) { r.leadUserId = bare(sum.lead.id); r.leadName = sum.lead.name || sum.lead.email || null; }
    }
    r.pct = r.total ? Math.round((r.done / r.total) * 100) : 0;
    const p: Project | undefined = (r.projectId ? extra?.get(r.projectId) : undefined) ?? sum?.project;
    if (p) {
      r.targetDate = typeof p.targetDate === "string" && p.targetDate ? p.targetDate : null;
      r.description = typeof p.description === "string" && p.description ? p.description : null;
      r.status = isStatus(p.status) ? p.status : null;
      const lead = p.leadUserId ?? (typeof p.lead === "string" ? p.lead : p.lead?.id);
      if (lead) r.leadUserId = bare(lead);
      if (!r.leadName && p.lead && typeof p.lead === "object") r.leadName = p.lead.name || null;
    }
    // Owner decision 3: a manager's direct health wins, then the latest check-in, then the tasks.
    const given = p?.health ?? (isHealth(p?.status) ? p?.status : undefined);
    if (isHealth(given)) { r.health = given; r.healthFrom = "portal"; }
    else if (isHealth(r.latestUpdate?.health)) { r.health = r.latestUpdate.health as ProjectHealth; r.healthFrom = "checkin"; }
    else r.health = deriveHealth(r, today);
  }
  return [...rows.values()];
}

/** Where it is, for a card or its page: its workspace, and the ones it is shared with or by. */
export const placeWords = (r: Pick<ProjectRow, "workspaceName" | "sharedFrom" | "sharedWith">): string =>
  r.sharedFrom ? `${r.workspaceName}, shared by ${r.sharedFrom}` : r.sharedWith.length ? `${r.workspaceName}, shared with ${r.sharedWith.length > 2 ? `${r.sharedWith.length} workspaces` : r.sharedWith.join(" and ")}` : r.workspaceName;

/** Summaries by bare project id, for `rollupProjects`. */
export const summaryMap = (list: ProjectSummary[]) => new Map(list.filter((x) => x.project?.id).map((x) => [bare(x.project.id), x]));

// ---------------------------------------------------------------- editing, check-ins and milestones (pure rules)

/** Project managers, workspace admins and org admins edit the project header (PORTAL_API § Project management). */
export const canEditProject = (r: Pick<ProjectRow, "kind" | "manages">) => r.kind === "project" && r.manages;
/** Non-guest project members may post a check-in; a manager may too even when not a listed member. Somebody who only looks may not. */
export const canPostUpdate = (r: Pick<ProjectRow, "kind" | "member" | "manages"> & Partial<Pick<ProjectRow, "role">>, orgRole: string) =>
  r.kind === "project" && orgRole !== "guest" && (r.manages || (r.member && r.role !== "viewer"));
/** The author, a project manager, a workspace admin or an org owner/admin may delete a check-in. */
export const canDeleteUpdate = (u: Pick<ProjectUpdate, "author" | "authorId">, meId: string, r: Pick<ProjectRow, "manages">) =>
  r.manages || bare(u.author?.id ?? u.authorId ?? "") === bare(meId);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar day `YYYY-MM-DD` (not 2026-02-30). */
export function isDay(s: string | null | undefined): s is string {
  if (!s || !DAY.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

export const UPDATE_MAX_TITLE = 200;
export const UPDATE_MAX_BODY = 8000;
export function updateErrors(d: { health: string; title: string; body: string }): Partial<Record<"health" | "title" | "body", string>> {
  const e: Partial<Record<"health" | "title" | "body", string>> = {};
  if (!isHealth(d.health)) e.health = "Pick on track, at risk or off track.";
  if (d.title.trim().length > UPDATE_MAX_TITLE) e.title = `Keep the title under ${UPDATE_MAX_TITLE} characters.`;
  if (!d.body.trim()) e.body = "Say what moved, what is next and what is in the way.";
  else if (d.body.length > UPDATE_MAX_BODY) e.body = `Keep the update under ${UPDATE_MAX_BODY} characters.`;
  return e;
}

export function milestoneErrors(d: { title: string; dueDate: string }): Partial<Record<"title" | "dueDate", string>> {
  const e: Partial<Record<"title" | "dueDate", string>> = {};
  if (!d.title.trim()) e.title = "Give the milestone a name.";
  else if (d.title.trim().length > 200) e.title = "Keep the name under 200 characters.";
  if (d.dueDate && !isDay(d.dueDate)) e.dueDate = "Use a real date.";
  return e;
}

/** Done share of a milestone's tasks, 0–100. */
export const milestonePct = (m: Pick<Milestone, "doneTasks" | "totalTasks">) => (m.totalTasks > 0 ? Math.round((Math.min(m.doneTasks, m.totalTasks) / m.totalTasks) * 100) : 0);
export const milestoneOverdue = (m: Pick<Milestone, "dueDate" | "status">, today: string) => m.status !== "closed" && !!m.dueDate && m.dueDate < today;
/** Open milestones first by due date (undated last), then closed ones, most recent due first. */
export function sortMilestones<T extends Pick<Milestone, "dueDate" | "status" | "title">>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    if ((a.status === "closed") !== (b.status === "closed")) return a.status === "closed" ? 1 : -1;
    const ad = a.dueDate ?? "9999-12-31", bd = b.dueDate ?? "9999-12-31";
    return (a.status === "closed" ? bd.localeCompare(ad) : ad.localeCompare(bd)) || a.title.localeCompare(b.title);
  });
}

/**
 * The project header fields that changed, as a `PATCH /projects/{p}` body. `health: null` returns the project to
 * automatic health; `targetDate: null` and `leadUserId: null` clear them.
 */
export function projectPatch(before: { description: string | null; status: ProjectStatus | null; health: ProjectHealth | null; targetDate: string | null; leadUserId: string | null },
  after: { description: string; status: ProjectStatus | ""; health: ProjectHealth | ""; targetDate: string; leadUserId: string }) {
  const out: { description?: string | null; status?: ProjectStatus; health?: ProjectHealth | null; targetDate?: string | null; leadUserId?: string | null } = {};
  const desc = after.description.trim() || null;
  if (desc !== (before.description ?? null)) out.description = desc;
  if (after.status && after.status !== before.status) out.status = after.status;
  const health = after.health || null;
  if (health !== before.health) out.health = health;
  const target = after.targetDate || null;
  if (target !== before.targetDate) out.targetDate = target;
  const lead = after.leadUserId || null;
  if (lead !== (before.leadUserId ?? null)) out.leadUserId = lead;
  return out;
}

/**
 * Where "Open board" takes the person (owner decision 2): the Team board in the project's own workspace, so the shell
 * switches there first when it is not the active one. The shell checks it is one of the person's contexts.
 */
export function boardContext(account: string, orgId: string, workspaceId: string, projectId?: string | null): Context {
  const ws = bare(workspaceId);
  return { account, org: bare(orgId), workspace: account ? `${account}/${ws}` : ws, ...(projectId ? { project: bare(projectId) } : {}) };
}

/** A project someone marked completed or archived. Its old dates are history, not something to act on. */
export const isClosed = (r: Pick<ProjectRow, "status">) => r.status === "completed" || r.status === "archived";
/** At risk or off track, and still being worked on. */
export const needsAttention = (r: Pick<ProjectRow, "status" | "health">) => r.health !== "on_track" && !isClosed(r);

const HEALTH_ORDER: Record<ProjectHealth, number> = { off_track: 0, at_risk: 1, on_track: 2 };
/** The next day something is due here: the target date, a milestone or a task, whichever comes first. Null when nothing has a date or the project is closed. */
export const nextDate = (r: Pick<ProjectRow, "status" | "targetDate" | "nextMilestone" | "nextDue">): string | null =>
  isClosed(r) ? null : [r.targetDate, r.nextMilestone, r.nextDue].filter((d): d is string => !!d).sort()[0] ?? null;

export type RowSort = "attention" | "date" | "name" | "progress";
export function sortRows(rows: ProjectRow[], by: RowSort = "attention"): ProjectRow[] {
  const byName = (a: ProjectRow, b: ProjectRow) => a.workspaceName.localeCompare(b.workspaceName) || Number(a.kind === "workspace") - Number(b.kind === "workspace") || a.name.localeCompare(b.name);
  const attention = (r: ProjectRow) => HEALTH_ORDER[needsAttention(r) ? r.health : "on_track"];
  return [...rows].sort((a, b) => {
    if (by === "name") return byName(a, b);
    if (by === "date") return (nextDate(a) ?? "9999-12-31").localeCompare(nextDate(b) ?? "9999-12-31") || byName(a, b);
    if (by === "progress") return a.pct - b.pct || byName(a, b);
    // What is finished asks for nothing, so it stands after all that is still going on.
    return attention(a) - attention(b) || Number(isClosed(a)) - Number(isClosed(b)) || b.overdue - a.overdue || b.mineOpen - a.mineOpen || byName(a, b);
  });
}

export type RowScope = "all" | "mine" | "attention" | "overdue";
export function filterRows(rows: ProjectRow[], f: { q?: string; workspace?: string; scope?: RowScope }): ProjectRow[] {
  const q = (f.q ?? "").trim().toLowerCase();
  return rows.filter((r) => {
    if (f.workspace && r.workspaceId !== bare(f.workspace)) return false;
    if (f.scope === "mine" && !r.member && r.mine === 0) return false;
    if (f.scope === "attention" && !needsAttention(r)) return false;
    if (f.scope === "overdue" && (r.overdue === 0 || isClosed(r))) return false;
    if (q && !`${r.name} ${r.workspaceName} ${r.leadName ?? ""} ${r.description ?? ""}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

/** How many rows each scope would show with the same search and workspace: the counts on the chips. */
export function scopeCounts(rows: ProjectRow[], f: { q?: string; workspace?: string }): Record<RowScope, number> {
  const found = filterRows(rows, f);
  const count = (scope: RowScope) => filterRows(found, { scope }).length;
  return { all: found.length, mine: count("mine"), attention: count("attention"), overdue: count("overdue") };
}

export interface PortfolioTotals { projects: number; open: number; done: number; overdue: number; mineOpen: number; attention: number }
/** The figures over the list. Work left open in a completed or archived project is counted nowhere: nobody is going to do it. */
export function totals(rows: ProjectRow[]): PortfolioTotals {
  const t: PortfolioTotals = { projects: 0, open: 0, done: 0, overdue: 0, mineOpen: 0, attention: 0 };
  for (const r of rows) {
    if (r.kind === "project") t.projects++;
    if (isClosed(r)) continue;
    t.open += r.open; t.done += r.done; t.overdue += r.overdue; t.mineOpen += r.mineOpen;
    if (needsAttention(r)) t.attention++;
  }
  return t;
}

/** The caller's open work: counts and the next few tasks, soonest due first (undated last, most recently changed first). */
export function myWork(tasks: OrgTask[], meId: string, today: string, take = 5): { open: number; overdue: number; dueSoon: number; next: OrgTask[] } {
  const mine = tasks.filter((t) => !t.done && isMine(t, meId));
  const next = [...mine].sort((a, b) => {
    if (a.due && b.due) return a.due.localeCompare(b.due);
    if (a.due) return -1;
    if (b.due) return 1;
    return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
  }).slice(0, take);
  return { open: mine.length, overdue: mine.filter((t) => isOverdue(t, today)).length, dueSoon: mine.filter((t) => isDueSoon(t, today)).length, next };
}

/** Tasks of one row (a project, or a workspace's own board). */
export function tasksOf(row: Pick<ProjectRow, "projectId" | "workspaceId">, tasks: OrgTask[]): OrgTask[] {
  return tasks.filter((t) => (row.projectId ? bare(t.projectId) === row.projectId : !t.projectId && bare(t.workspaceId) === row.workspaceId));
}

/** Where a project stands, for a row that has room for a line: "Active · Target Dec 30". Empty when the portal knows
 *  neither. `late` is a target date that has passed on a project still going on. */
export function projectStanding(p: Pick<Project, "status" | "targetDate">, today: string): { text: string; late: boolean } {
  const status = isStatus(p.status) ? p.status : null, closed = !!status && isClosed({ status });
  const day = !closed && isDay(p.targetDate) ? p.targetDate : null, late = !!day && day < today;
  return { late, text: [status && STATUS_LABEL[status], day && `Target ${fmtDate(Date.parse(`${day}T00:00:00`))}${late ? ", passed" : ""}`].filter(Boolean).join(" · ") };
}

/** "Due today", "2 days overdue", "Due in 3 days", "Due 14 Mar" for a `YYYY-MM-DD`. */
/** What stands behind a project's target date once it is near or past: "3 days ago", "in 5 days". Nothing for a date further off, or for a project that is closed. */
export function targetAway(target: string, today: string, closed: boolean): { words: string; past: boolean } | undefined {
  const days = Math.round((Date.parse(`${target}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (closed || !Number.isFinite(days) || days > 14) return undefined;
  if (days === 0) return { words: "today", past: false };
  if (days === 1) return { words: "tomorrow", past: false };
  if (days === -1) return { words: "yesterday", past: true };
  return days < 0 ? { words: `${-days} days ago`, past: true } : { words: `in ${days} days`, past: false };
}

export function dueText(due: string, today: string): string {
  const days = Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  if (days < 0) return `${-days} day${days === -1 ? "" : "s"} overdue`;
  if (days <= 7) return `Due in ${days} days`;
  const d = new Date(`${due}T00:00:00`);
  return `Due ${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
}
