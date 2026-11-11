// Project hub rollups: one pass over the org's tasks gives every project its progress, overdue count and health.
// Pure data, no UI imports (unit-tested in projects.test.ts).
import type { MeWorkspace, OrgTask, Project, ProjectHealth } from "./types";
import { bare } from "./util";

export const HEALTH: ProjectHealth[] = ["on_track", "at_risk", "off_track"];
export const HEALTH_LABEL: Record<ProjectHealth, string> = { on_track: "On track", at_risk: "At risk", off_track: "Off track" };
export const HEALTH_KIND: Record<ProjectHealth, "ok" | "warn" | "danger"> = { on_track: "ok", at_risk: "warn", off_track: "danger" };
export const isHealth = (x: unknown): x is ProjectHealth => typeof x === "string" && (HEALTH as string[]).includes(x);

/** Local calendar date as `YYYY-MM-DD` (task `due` dates are calendar dates, not instants). */
export function isoDay(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return isoDay(new Date(y!, m! - 1, d! + n));
}

export const isMine = (t: OrgTask, meId: string) => t.assignee?.kind === "user" && bare(t.assignee.id) === bare(meId);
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
  /** `portal` when the project carried its own health or status, otherwise worked out from the tasks. */
  healthFrom: "portal" | "tasks";
  targetDate: string | null;
  nextDue: string | null;
  description: string | null;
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

function roleLabel(projectRole: string | undefined, wsRole: string | undefined, orgAdmin: boolean): string {
  if (projectRole === "manager") return "Project manager";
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
  /** Extra project fields from `GET /workspaces/{ws}/projects`, by bare project id. */
  extra?: Map<string, Project>;
}

/** One row per project the caller can see, plus a row per workspace board that has tasks. One pass over the tasks. */
export function rollupProjects({ workspaces, tasks, meId, today, orgAdmin = false, extra }: RollupInput): ProjectRow[] {
  const rows = new Map<string, ProjectRow>();
  const blank = (o: Pick<ProjectRow, "key" | "kind" | "workspaceId" | "workspaceName" | "projectId" | "name" | "role" | "roleLabel" | "member" | "manages">): ProjectRow => ({
    ...o, total: 0, open: 0, done: 0, overdue: 0, dueSoon: 0, mine: 0, mineOpen: 0, unassigned: 0, agents: 0, blocked: 0, pct: 0,
    health: "on_track", healthFrom: "tasks", targetDate: null, nextDue: null, description: null,
  });
  const wsName = new Map<string, string>();
  const wsRole = new Map<string, string>();
  for (const w of workspaces) {
    const wid = bare(w.id);
    wsName.set(wid, w.name);
    if (w.role) wsRole.set(wid, w.role);
    for (const p of w.projects) {
      const pid = bare(p.id);
      rows.set(pid, blank({
        key: pid, kind: "project", workspaceId: wid, workspaceName: w.name, projectId: pid, name: p.name,
        role: p.role || w.role || null, roleLabel: roleLabel(p.role || undefined, w.role || undefined, orgAdmin),
        member: !!p.role, manages: orgAdmin || w.role === "admin" || p.role === "manager",
      }));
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
        ? { key, kind: "project", workspaceId: wid, workspaceName: wName, projectId: pid, name: t.scope?.project?.name ?? "Project", role: role ?? null, roleLabel: roleLabel(undefined, role, orgAdmin), member: false, manages: orgAdmin || role === "admin" }
        : { key, kind: "workspace", workspaceId: wid, workspaceName: wName, projectId: null, name: `${wName} board`, role: role ?? null, roleLabel: roleLabel(undefined, role, orgAdmin), member: !!role, manages: orgAdmin || role === "admin" });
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
      if (!t.assignee) r.unassigned++;
      else if (t.assignee.kind === "agent") r.agents++;
    }
    if (isMine(t, meId)) { r.mine++; if (!t.done) r.mineOpen++; }
  }
  for (const r of rows.values()) {
    r.pct = r.total ? Math.round((r.done / r.total) * 100) : 0;
    const p = r.projectId ? extra?.get(r.projectId) : undefined;
    if (p) {
      r.targetDate = typeof p.targetDate === "string" && p.targetDate ? p.targetDate : null;
      r.description = typeof p.description === "string" && p.description ? p.description : null;
    }
    const given = p?.health ?? p?.status;
    if (isHealth(given)) { r.health = given; r.healthFrom = "portal"; }
    else r.health = deriveHealth(r, today);
  }
  return [...rows.values()];
}

const HEALTH_ORDER: Record<ProjectHealth, number> = { off_track: 0, at_risk: 1, on_track: 2 };
export type RowSort = "attention" | "name" | "progress";
export function sortRows(rows: ProjectRow[], by: RowSort = "attention"): ProjectRow[] {
  const byName = (a: ProjectRow, b: ProjectRow) => a.workspaceName.localeCompare(b.workspaceName) || Number(a.kind === "workspace") - Number(b.kind === "workspace") || a.name.localeCompare(b.name);
  return [...rows].sort((a, b) => {
    if (by === "name") return byName(a, b);
    if (by === "progress") return a.pct - b.pct || byName(a, b);
    return HEALTH_ORDER[a.health] - HEALTH_ORDER[b.health] || b.overdue - a.overdue || b.mineOpen - a.mineOpen || byName(a, b);
  });
}

export type RowScope = "all" | "mine" | "attention";
export function filterRows(rows: ProjectRow[], f: { q?: string; workspace?: string; scope?: RowScope }): ProjectRow[] {
  const q = (f.q ?? "").trim().toLowerCase();
  return rows.filter((r) => {
    if (f.workspace && r.workspaceId !== bare(f.workspace)) return false;
    if (f.scope === "mine" && !r.member && r.mine === 0) return false;
    if (f.scope === "attention" && r.health === "on_track") return false;
    if (q && !`${r.name} ${r.workspaceName} ${r.description ?? ""}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

export interface PortfolioTotals { projects: number; open: number; done: number; overdue: number; mineOpen: number; attention: number }
export function totals(rows: ProjectRow[]): PortfolioTotals {
  const t: PortfolioTotals = { projects: 0, open: 0, done: 0, overdue: 0, mineOpen: 0, attention: 0 };
  for (const r of rows) {
    if (r.kind === "project") t.projects++;
    t.open += r.open; t.done += r.done; t.overdue += r.overdue; t.mineOpen += r.mineOpen;
    if (r.health !== "on_track") t.attention++;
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

/** "Due today", "2 days overdue", "Due in 3 days", "Due 14 Mar" for a `YYYY-MM-DD`. */
export function dueText(due: string, today: string): string {
  const days = Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  if (days < 0) return `${-days} day${days === -1 ? "" : "s"} overdue`;
  if (days <= 7) return `Due in ${days} days`;
  const d = new Date(`${due}T00:00:00`);
  return `Due ${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
}
