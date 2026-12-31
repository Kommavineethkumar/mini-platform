// The "Projects" widget (CONTRACT § 3.7): how the projects of the organisation in front are going, the ones that need attention
// first. Whether a project is late or at risk is the Projects page's own rule (projects.ts), so a card never disagrees with it.
//
// Reads, GET only and with the person's own rights: their tree, one rollup for each workspace, and the organisation's tasks at
// most once, only when a row still needs them (a portal without rollups, or a project with no date of its own).
// Pure apart from the reads passed in. What teammates wrote is checked field by field and drawn as text.
import { deriveHealth, dueText, isClosed, isDay, isHealth, isStatus, isoDay, needsAttention, rollupProjects, HEALTH_KIND, HEALTH_LABEL, type ProjectRow } from "./projects";
import type { MeWorkspace, OrgTask, Project, ProjectSummary } from "./types";
import { bare, byWords, plural } from "./util";
import { notConnected, oneLine, section, type PortalWidget } from "./widgets";

export const PROJECTS_TITLE = "Projects";
/** Workspaces one refresh asks, and projects asked one by one for someone who is in a project but not in its workspace. */
export const WORKSPACE_READS = 6;
export const PROJECT_READS = 6;
const MAX_ROWS = 20;
const ID = /^[A-Za-z0-9_-]{1,100}$/;

/** GETs only. `null`: this person may not read that, or the portal does not have it. A real failure throws. */
export interface ProjectReads {
  me(): Promise<unknown>;
  summaries(workspace: string): Promise<unknown>;
  projects(workspace: string): Promise<unknown>;
  summary(project: string): Promise<unknown>;
  tasks(): Promise<unknown>;
}

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (raw: unknown, key: string): Record<string, unknown>[] => { const v = isRecord(raw) ? raw[key] : raw; return Array.isArray(v) ? v.filter(isRecord) : []; };
export const idOf = (v: unknown): string => { const id = typeof v === "string" ? bare(v) : ""; return ID.test(id) ? id : ""; };
export const whole = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
export const day = (v: unknown): string | null => (typeof v === "string" && isDay(v) ? v : null);

// ---------------------------------------------------------------- what the portal said

interface Tree { name: string; admin: boolean; workspaces: MeWorkspace[] }

/** The organisation as the person's own tree has it; null when they are not in it. */
export function projectTree(raw: unknown, org: string): Tree | null {
  const found = list(raw, "orgs").find((o) => idOf(o.id) === org);
  if (!found) return null;
  const workspaces = list(found, "workspaces").flatMap((w): MeWorkspace[] => {
    const id = idOf(w.id);
    const projects = list(w, "projects").flatMap((p) => {
      const pid = idOf(p.id);
      return pid ? [{ id: pid, name: oneLine(p.name, 90) || "A project", role: typeof p.role === "string" ? p.role : "" } as MeWorkspace["projects"][number]] : [];
    });
    return id && projects.length ? [{ id, name: "", role: "", projects }] : [];
  });
  // Only so many are asked, so the places where the person is on a project come first.
  const own = (w: MeWorkspace) => Number(w.projects.some((p) => p.role));
  return { name: oneLine(found.name, 60), admin: found.role === "owner" || found.role === "admin", workspaces: workspaces.sort((a, b) => own(b) - own(a)) };
}

export const detailsOf = (p: Record<string, unknown>, id: string): Project => ({
  id, slug: "", name: "", status: isStatus(p.status) ? p.status : null, health: isHealth(p.health) ? p.health : null, targetDate: day(p.targetDate),
});

/** What is known of each project: its own fields, and the portal's counts where it sent all of them. */
export interface Known { extra: Map<string, Project>; summaries: Map<string, ProjectSummary> }

/** One row of `…/projects/summary`. Counts that are not whole numbers are no counts: "No tasks yet" must never be a guess. */
function addSummary(raw: unknown, to: Known): void {
  if (!isRecord(raw) || !isRecord(raw.project)) return;
  const id = idOf(raw.project.id);
  if (!id) return;
  const project = detailsOf(raw.project, id);
  to.extra.set(id, project);
  const t = isRecord(raw.tasks) ? raw.tasks : {}, m = isRecord(raw.milestones) ? raw.milestones : {}, u = isRecord(raw.latestUpdate) ? raw.latestUpdate : null;
  if (!whole(t.total) || !whole(t.open) || !whole(t.done) || !whole(t.overdue)) return;
  to.summaries.set(id, {
    project, lead: null, memberCount: 0,
    tasks: { total: t.total, open: t.open, done: t.done, overdue: t.overdue, blocked: 0, byColumn: [] },
    milestones: { open: 0, closed: 0, nextDue: day(m.nextDue) },
    latestUpdate: u && isHealth(u.health) ? { id: "", health: u.health, body: "", createdAt: 0 } : null,
  });
}

/** Tasks of the projects shown, with only what the counts and dates are made of. */
function tasksOfProjects(raw: unknown, ids: ReadonlySet<string>): OrgTask[] {
  return list(raw, "tasks").flatMap((t): OrgTask[] => {
    const scope = isRecord(t.scope) && isRecord(t.scope.project) ? t.scope.project.id : undefined;
    const projectId = idOf(t.projectId ?? scope);
    return ids.has(projectId) ? [{ id: "", title: "", workspaceId: "", projectId, done: t.done === true, due: day(t.due) }] : [];
  });
}

// ---------------------------------------------------------------- the one fact of a row

type Tint = "warn" | "danger";
export interface Fact { text?: string; tint?: Tint; day?: string }

/** The target date or the next open milestone, whichever comes first from today on. */
function planned(r: ProjectRow, today: string): { day: string; text: string } | null {
  const target = r.targetDate && r.targetDate >= today ? r.targetDate : null, milestone = r.nextMilestone && r.nextMilestone >= today ? r.nextMilestone : null;
  if (target && (!milestone || target <= milestone)) return { day: target, text: dueText(target, today) };
  return milestone ? { day: milestone, text: `Milestone ${dueText(milestone, today).replace(/^Due/, "due")}` } : null;
}

/**
 * The one thing to say about a project, the most useful first: overdue tasks, the health its team set, a date that has passed,
 * the next date, how far it is. A tint is only for what is late or at risk. `counted` false: the tasks could not be read, so
 * nothing is said about them.
 */
export function projectFact(r: ProjectRow, today: string, counted = true): Fact {
  const next = planned(r, today), at = next ? { day: next.day } : {};
  if (r.overdue > 0) return { text: `${r.overdue} overdue`, tint: "danger", ...at };
  if (r.healthFrom !== "tasks" && needsAttention(r)) return { text: HEALTH_LABEL[r.health], tint: HEALTH_KIND[r.health] === "danger" ? "danger" : "warn", ...at };
  // A team that says "on track" still sees a target date that passed with work open.
  if (deriveHealth(r, today) === "off_track") return { text: "Past its target date", tint: "danger", ...at };
  if (next) return { ...next, ...(needsAttention(r) ? { tint: "warn" as const } : {}) };
  if (r.nextDue && r.nextDue >= today) return { text: `Next task ${dueText(r.nextDue, today).replace(/^Due/, "due")}`, day: r.nextDue };
  return counted ? { text: r.total ? `${r.done} of ${r.total} done` : "No tasks yet" } : {};
}

/** Whether the tasks would say more about a row than the portal's rollup did: there was none, or work is open and no date is known. */
const wantsTasks = (r: ProjectRow, today: string): boolean => r.countsFrom === "tasks" || (r.open > 0 && !projectFact(r, today).tint && !projectFact(r, today).day);

// ---------------------------------------------------------------- the widget

/** What the card may not claim to know: `unlisted` some projects are not in it, `uncounted` the tasks could not be read. */
export interface CardFacts { org: string; admin: boolean; unlisted: boolean; uncounted: boolean; closed: number; now: number }

/** The card for projects that are going on; `closed` is how many finished or archived ones were left out. */
export function projectsCard(rows: ProjectRow[], o: CardFacts): PortalWidget {
  const today = isoDay(new Date(o.now)), base = { title: PROJECTS_TITLE, updatedAt: o.now }, open = section("projects"), gap = o.unlisted || o.uncounted;
  const footer = { text: [o.unlisted ? "Some projects are not shown" : o.uncounted ? "Some tasks could not be read" : "Open projects", o.org].filter(Boolean).join(" · "), open };
  if (!rows.length) {
    const text = gap ? "Some projects are not shown. Open Projects to see them."
      : o.closed ? "No project is going on. Finished ones are in Projects."
      : o.admin ? "No projects yet. Open Projects to add the first one." : "You are not in a project yet. A workspace admin can add you.";
    return { ...base, kind: "empty", empty: { text }, footer: { text: "Open projects", open }, ...(gap ? {} : { glance: { text: "No projects", icon: "kanban" } }) };
  }
  const rank = (f: Fact) => (f.tint === "danger" ? 0 : f.tint ? 1 : 2);
  const found = rows.map((r) => ({ r, f: projectFact(r, today, r.countsFrom === "server" || !o.uncounted) }))
    .sort((a, b) => rank(a.f) - rank(b.f) || (a.f.day ?? "9999-12-31").localeCompare(b.f.day ?? "9999-12-31") || byWords(a.r.name, b.r.name));
  const tinted = found.filter((x) => x.f.tint), n = tinted.length;
  const items = found.slice(0, MAX_ROWS).map(({ r, f }) => ({
    id: r.key, title: r.name, ...(f.text ? { subtitle: f.text } : {}), ...(f.tint ? { tint: f.tint } : {}), icon: "folder", private: true, open: section("projects", { project: r.key }),
  }));
  // The figure is what needs attention. With nothing to name it counts the projects, and says "on track" only when all was read.
  const calm = gap ? (rows.length === 1 ? "project" : "projects") : rows.length === 1 ? "on track" : "all on track";
  return {
    ...base, kind: "list", items, footer,
    ...(n ? { value: n, unit: n === 1 ? "needs attention" : "need attention" } : { value: rows.length, subtitle: calm }),
    glance: n ? { text: `${n} ${n === 1 ? "needs" : "need"} attention`, icon: "kanban", tint: found[0]?.f.tint }
      : { text: gap ? plural(rows.length, "project") : `${rows.length} on track`, icon: "kanban", ...(gap ? {} : { tint: "ok" as const }) },
  };
}

/** `portal.widget.projects.v1` in the organisation `org`. A read that fails is never told as good news. */
export async function projectsWidget(org: string, read: ProjectReads, now = Date.now()): Promise<PortalWidget> {
  const tree = projectTree(await read.me(), org);
  if (!tree) return notConnected(PROJECTS_TITLE, "org", now);
  const known: Known = { extra: new Map(), summaries: new Map() };
  const failures: unknown[] = [];
  const attempt = async (p: Promise<unknown>): Promise<unknown> => { try { return await p; } catch (e) { failures.push(e); return undefined; } };

  const asked = tree.workspaces.slice(0, WORKSPACE_READS);
  const refused = (await Promise.all(asked.map(async (w) => {
    const sums = await attempt(read.summaries(w.id));
    if (sums !== null) { for (const s of list(sums, "projects")) addSummary(s, known); return []; }
    // A portal without rollups: the projects' own fields here, their counts from the tasks.
    const plain = await attempt(read.projects(w.id));
    for (const p of list(plain, "projects")) { const id = idOf(p.id); if (id) known.extra.set(id, detailsOf(p, id)); }
    return plain === null ? w.projects.map((p) => p.id) : [];
  }))).flat();
  // Someone who is only on a project may not list its workspace, but may read that project.
  await Promise.all(refused.slice(0, PROJECT_READS).map(async (id) => {
    const one = await attempt(read.summary(id));
    addSummary(isRecord(one) ? one.summary : null, known);
  }));
  if (failures.length && !known.extra.size) throw failures[0];

  // Whether a project is finished comes with its fields, so one that said nothing is left out and the card says that some are.
  const workspaces = tree.workspaces.map((w) => ({ ...w, projects: w.projects.filter((p) => known.extra.has(p.id)) }));
  const unlisted = tree.workspaces.some((w) => w.projects.some((p) => !known.extra.has(p.id)));
  const today = isoDay(new Date(now));
  const rollup = (tasks: OrgTask[]) => rollupProjects({ workspaces, tasks, meId: "", today, ...known });
  let all = rollup([]), uncounted = false;
  const going = all.filter((r) => !isClosed(r));
  if (going.some((r) => wantsTasks(r, today))) {
    const raw = await attempt(read.tasks());
    if (isRecord(raw) || Array.isArray(raw)) all = rollup(tasksOfProjects(raw, new Set(going.map((r) => r.key))));
    else uncounted = going.some((r) => r.countsFrom === "tasks");
  }
  const rows = all.filter((r) => !isClosed(r));
  return projectsCard(rows, { org: tree.name, admin: tree.admin, unlisted, uncounted, closed: all.length - rows.length, now });
}
