// A new project, from nothing or like one there is ("New project", "Start another like this…"): what it takes over from an old one, the days its dates move, the words for
// it, and the making of it, which stops at the first failure and goes on later without making a thing twice. No UI imports:
// sections/StartLike.tsx reads, draws and sends. The Portal checks every step again.
//
// Taken over: milestones, tasks (title, notes, labels), the description and the board's own columns. People, comments, shared
// items, check-ins, discussions and access are never read here, so none of them can come along.
import { unclear } from "@mini/briefs/answer";
import { withoutAsked } from "@mini/briefs/handover";
import { isAdminRole } from "./perms";
import { addDays, isClosed, type ProjectRow } from "./projects";
import { inTurn } from "./teamItems";
import type { MeWorkspace, Milestone, Project } from "./types";
import type { BoardTask } from "./portal";
import { holdsSecret } from "./useShared";
import { bare, byWords, plural, slugify } from "./util";

export const TASKS_MAX = 200;
export const MILESTONES_MAX = 50;
/** Milestones or tasks made at the same time. */
const AT_ONCE = 3;
/** The Portal's own limits (docs/PORTAL_API.md § Team board, § Project management). */
const MAX = { name: 120, title: 200, text: 10_000, label: 24, labels: 8, column: 40, columns: 8 } as const;

// ---------------------------------------------------------------- where

export interface Place { id: string; name: string }
/** The workspaces where this person may create a project (docs/PORTAL_API.md: workspace admin, org owner or admin), this project's own first. */
export function placesToStart(role: string, workspaces: readonly MeWorkspace[], here: string): Place[] {
  if (role === "guest") return [];
  const own = (p: Place) => Number(p.id === bare(here));
  return workspaces.filter((w) => isAdminRole(role) || w.role === "admin").map((w) => ({ id: bare(w.id), name: w.name })).sort((a, b) => own(b) - own(a));
}

/** The projects a new one can start from, those still going first. A name used twice says its workspace too. */
export function projectsToLike(rows: readonly ProjectRow[]): { row: ProjectRow; id: string; label: string }[] {
  const named = rows.flatMap((row) => { const name = line(row.name, MAX.name); return row.projectId && name ? [{ row, id: row.projectId, name }] : []; });
  return named.map(({ row, id, name }) => {
    const twice = named.some((o) => o.id !== id && o.name.toLowerCase() === name.toLowerCase());
    return { row, id, label: twice ? `${name} (${line(row.workspaceName, MAX.name)})` : name };
  }).sort((a, b) => Number(isClosed(a.row)) - Number(isClosed(b.row)) || byWords(a.label, b.label));
}

// ---------------------------------------------------------------- dates

/** A real calendar day the Portal takes, or undefined. */
function realDay(v: unknown): string | undefined {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || v < "1970-01-01" || v > "2200-12-31") return undefined;
  const at = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(v) ? v : undefined;
}
const daysFrom = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

// ---------------------------------------------------------------- what comes along

const chars = (s: string, max: number) => (s.length > max ? Array.from(s).slice(0, max).join("") : s);
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what the Portal refuses.
const line = (v: unknown, max: number) => (typeof v === "string" ? chars(v.replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, " ").trim(), max).trim() : "");
// biome-ignore lint/suspicious/noControlCharactersInRegex: the same, but for line breaks and tabs.
const text = (v: unknown) => (typeof v === "string" ? chars(v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, ""), MAX.text).trimEnd() : "");
/** Steps ticked in the old task are still to do in the new one (Board keeps them in the notes as "- [x] text"). */
const unticked = (notes: string) => notes.replace(/^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]{1,4}\[)[xX](\])/gm, "$1 $2");

interface Stone { /** The old one's id, which its tasks name. */ key: string; title: string; description: string; due?: string | undefined }
interface Work { key: string; title: string; notes: string; labels: string[]; due?: string | undefined; milestone?: string | undefined }
export interface Bring {
  milestones: Stone[]; tasks: Work[]; columns: string[]; description: string;
  /** There were more than one project takes over. */
  cut: { milestones: boolean; tasks: boolean };
  /** Left out because they look like they hold a password or a key. */
  held: { milestones: number; milestoneNotes: number; tasks: number; taskNotes: number; description: boolean };
  /** The old day that dates are counted from: the target date, else the last milestone's. */
  from: { day: string; target: boolean } | null;
}

function labelsOf(v: unknown): string[] {
  const out: string[] = [];
  for (const l of Array.isArray(v) ? v : []) {
    const label = line(l, MAX.label);
    if (label && !out.some((x) => x.toLowerCase() === label.toLowerCase())) out.push(label);
  }
  return out.slice(0, MAX.labels);
}
/** The names as the Portal takes them, or none when they are not a board's columns: half of them would be another board. */
function columnsOf(names: readonly string[]): string[] {
  const out = names.map((n) => line(n, MAX.column));
  return out.length <= MAX.columns && out.every(Boolean) && new Set(out.map((n) => n.toLowerCase())).size === out.length && !out.some(holdsSecret) ? out : [];
}

/** What can come along from a project, each part checked: a teammate's Mini wrote it. */
export function bringFrom(old: { targetDate?: string | null | undefined; description?: string | null | undefined; milestones: readonly Milestone[]; tasks: readonly BoardTask[]; ownColumns: readonly string[] }): Bring {
  const held = { milestones: 0, milestoneNotes: 0, tasks: 0, taskNotes: 0, description: false };
  const by = (m: Stone) => m.due ?? "9999";
  const stones = old.milestones.flatMap((m): Stone[] => {
    // On one line: the Portal takes no line break in a new milestone's description.
    const one = { key: m.id, title: line(m.title, MAX.name), description: line(m.description, MAX.text), due: realDay(m.dueDate) };
    if (!one.key || !one.title) return [];
    if (holdsSecret(one.title)) { held.milestones++; return []; }
    return [one];
  }).sort((a, b) => by(a).localeCompare(by(b)));
  const works = old.tasks.flatMap((t): Work[] => {
    const one = { key: t.id, title: line(t.title, MAX.title), notes: unticked(withoutAsked(text(t.notes))), labels: labelsOf(t.labels), due: realDay(t.due), milestone: t.milestoneId ?? undefined };
    if (!one.key || !one.title) return [];
    if ([one.title, ...one.labels].some(holdsSecret)) { held.tasks++; return []; }
    return [one];
  });
  const milestones = stones.slice(0, MILESTONES_MAX), tasks = works.slice(0, TASKS_MAX);
  for (const m of milestones) if (holdsSecret(m.description)) { m.description = ""; held.milestoneNotes++; }
  for (const t of tasks) if (holdsSecret(t.notes)) { t.notes = ""; held.taskNotes++; }
  let description = text(old.description).trim();
  if (holdsSecret(description)) { held.description = true; description = ""; }
  const target = realDay(old.targetDate), last = stones.flatMap((m) => m.due ?? []).at(-1);
  return {
    milestones, tasks, columns: columnsOf(old.ownColumns), description, held,
    cut: { milestones: stones.length > MILESTONES_MAX, tasks: works.length > TASKS_MAX },
    from: target ? { day: target, target: true } : last ? { day: last, target: false } : null,
  };
}

/** Starting from nothing. */
export const NOTHING: Bring = bringFrom({ milestones: [], tasks: [], ownColumns: [] });

export interface Choice { name: string; workspace: string; targetDate: string; milestones: boolean; tasks: boolean; columns: boolean; description: boolean }

/** Why it cannot be started yet, or null. */
export function startProblem(c: Pick<Choice, "name" | "targetDate">): string | null {
  if (!c.name.trim()) return "Give it a name.";
  if (Array.from(c.name.trim()).length > MAX.name) return `A name is at most ${MAX.name} characters.`;
  return c.targetDate && !realDay(c.targetDate) ? "Pick a target date between 1970 and 2200." : null;
}

/** How many days everything moves; null when dates do not come along. */
const shiftOf = (b: Bring, targetDate: string): number | null => {
  const to = realDay(targetDate);
  return b.from && to ? daysFrom(b.from.day, to) : null;
};

export interface Plan {
  workspace: string; project: { name: string; description?: string; targetDate?: string }; columns: string[];
  milestones: { key: string; body: { title: string; description?: string; dueDate?: string } }[];
  tasks: { key: string; /** The old milestone, when that one comes along too. */ milestone?: string | undefined; body: { title: string; notes?: string; labels?: string[]; due?: string } }[];
}

export function planOf(b: Bring, c: Choice): Plan {
  const shift = shiftOf(b, c.targetDate), to = realDay(c.targetDate);
  const moved = (day: string | undefined) => (day && shift !== null ? realDay(addDays(day, shift)) : undefined);
  const milestones = c.milestones ? b.milestones.map((m) => {
    const dueDate = moved(m.due);
    return { key: m.key, body: { title: m.title, ...(m.description ? { description: m.description } : {}), ...(dueDate ? { dueDate } : {}) } };
  }) : [];
  const keys = new Set(milestones.map((m) => m.key));
  return {
    workspace: c.workspace,
    project: { name: c.name.trim(), ...(c.description && b.description ? { description: b.description } : {}), ...(to ? { targetDate: to } : {}) },
    columns: c.columns ? b.columns : [],
    milestones,
    tasks: c.tasks ? b.tasks.map((t) => {
      const due = moved(t.due);
      return {
        key: t.key, ...(t.milestone && keys.has(t.milestone) ? { milestone: t.milestone } : {}),
        body: { title: t.title, ...(t.notes ? { notes: t.notes } : {}), ...(t.labels.length ? { labels: t.labels } : {}), ...(due ? { due } : {}) },
      };
    }) : [],
  };
}

// ---------------------------------------------------------------- words

const first = (n: number, one: string, cut: boolean) => (cut ? `The first ${plural(n, one)}` : plural(n, one));
export const milestoneWords = (b: Bring) => first(b.milestones.length, "milestone", b.cut.milestones);
export const taskWords = (b: Bring) => first(b.tasks.length, "task", b.cut.tasks);

/** What the target date does to the dates that come along, in one line; nothing when none does. */
export function dateWords(b: Bring, c: Pick<Choice, "targetDate" | "milestones" | "tasks">, old: string): string {
  if (![...(c.milestones ? b.milestones : []), ...(c.tasks ? b.tasks : [])].some((one) => one.due)) return "";
  if (!b.from) return `${old} has no date to count from, so what you bring along comes without dates.`;
  const shift = shiftOf(b, c.targetDate);
  if (shift === null) return "Milestones and due dates move with it. Without one, they come along without dates.";
  const since = b.from.target ? "" : ", counted from the last milestone";
  return shift ? `Milestones and due dates move ${plural(Math.abs(shift), "day")} ${shift > 0 ? "later" : "earlier"}${since}.` : "Milestones and due dates stay on the same days.";
}

const and = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0] ?? "");
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "2 notes are left behind because they look like they hold a password.", or nothing. */
export function heldWords(b: Bring, c: Pick<Choice, "milestones" | "tasks">): string {
  const notes = (c.tasks ? b.held.taskNotes : 0) + (c.milestones ? b.held.milestoneNotes : 0);
  const tasks = c.tasks ? b.held.tasks : 0, milestones = c.milestones ? b.held.milestones : 0;
  const n = notes + tasks + milestones + Number(b.held.description);
  if (!n) return "";
  const what = and([...(b.held.description ? ["the description"] : []), ...(milestones ? [plural(milestones, "milestone")] : []), ...(tasks ? [plural(tasks, "task")] : []), ...(notes ? [plural(notes, "note")] : [])]);
  return `${capital(what)} ${n > 1 ? "are" : "is"} left behind because ${n > 1 ? "they look like they hold" : "it looks like it holds"} a password.`;
}

const some = (n: number, all: number, one: string) => (n === all ? plural(all, one) : `${n} of ${plural(all, one)}`);
/** What is there after a stop. */
export function madeWords(plan: Plan, made: Made): string {
  if (!made.project) return "";
  return `Made so far: ${and(["the project", ...(plan.milestones.length ? [some(made.milestones.size, plan.milestones.length, "milestone")] : []), ...(plan.tasks.length ? [some(made.tasks.size, plan.tasks.length, "task")] : [])])}.`;
}

// ---------------------------------------------------------------- making it

/** What there is of the new project. Kept by the dialog, so that going on starts where it stopped. */
export interface Made {
  project?: string;
  /** The project was asked for and no clear answer came: how to know it, and the projects there were before. */
  trying?: { slug: string; before: ReadonlySet<string> };
  columns: boolean;
  /** Old id to new id. */
  milestones: Map<string, string>; tasks: Map<string, string>;
  /** Old ids of what was sent and not answered: looked for before it is sent again. */
  unsure: Set<string>;
}
export const nothingMade = (): Made => ({ columns: false, milestones: new Map(), tasks: new Map(), unsure: new Set() });
/** Something is there, or may be: from here on the choices stay as they are. */
export const begun = (m: Made) => !!m.project || !!m.trying;

interface Row { id: string; title?: string; due?: string | null; dueDate?: string | null; milestoneId?: string | null }
export interface Ports {
  /** The workspace's projects, read now. */
  projects(): Promise<Project[]>;
  createProject(body: Plan["project"] & { slug: string }): Promise<{ id?: string }>;
  putColumns(project: string, names: readonly string[]): Promise<unknown>;
  milestones(project: string): Promise<Row[]>;
  createMilestone(project: string, body: Plan["milestones"][number]["body"]): Promise<{ id?: string }>;
  tasks(project: string): Promise<Row[]>;
  createTask(project: string, body: Plan["tasks"][number]["body"] & { milestoneId?: string }): Promise<{ id?: string }>;
}

/** Whether what was sent is there could not be read either. */
export class NotSure extends Error {}
const NO_ANSWER = "The portal did not say whether it was made.";
/** An answer without an id says nothing about what was made, so it counts as none. */
const idOf = (r: { id?: string } | null | undefined): string => {
  const id = bare(r?.id);
  if (!id) throw new Error(NO_ANSWER);
  return id;
};
const look = async <T>(read: () => Promise<T>): Promise<T> => { try { return await read(); } catch { throw new NotSure(); } };

/** A short name nobody in the workspace has yet. A name with no Latin letters gives none of its own. */
function freeSlug(name: string, taken: ReadonlySet<string>): string {
  const base = slugify(name) || "project";
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  return slug;
}

async function makeProject(plan: Plan, made: Made, ports: Ports, meId: string): Promise<string> {
  const lost = async () => {
    const t = made.trying;
    const hit = t && (await look(ports.projects)).find((p) => {
      const by = (p as { createdBy?: unknown }).createdBy;
      return p.slug === t.slug && !t.before.has(bare(p.id)) && (typeof by !== "string" || bare(by) === bare(meId));
    });
    return hit ? bare(hit.id) : "";
  };
  const earlier = made.trying && await lost();
  if (earlier) return earlier;
  if (!made.trying) {
    const there = await ports.projects(), name = plan.project.name.toLowerCase();
    if (there.some((p) => line(p.name, MAX.name).toLowerCase() === name)) throw new Error("There is already a project with this name in the workspace. Give it another one.");
    made.trying = { slug: freeSlug(plan.project.name, new Set(there.map((p) => p.slug))), before: new Set(there.map((p) => bare(p.id))) };
  }
  try { return idOf(await ports.createProject({ ...plan.project, slug: made.trying.slug })); }
  catch (e) {
    if (!unclear(e)) { made.trying = undefined; throw e; }
    const arrived = await lost();
    if (arrived) return arrived;
    throw e;
  }
}

/** Makes what is not there yet, a few at a time. Stops at the first refusal, and at a lost answer that did not arrive. */
async function makeAll<T extends { key: string }>(items: readonly T[], ids: Map<string, string>, unsure: Set<string>, o: {
  create: (one: T) => Promise<{ id?: string }>; list: () => Promise<Row[]>; same: (one: T, row: Row) => boolean; step: () => void;
}): Promise<void> {
  const lost = () => items.filter((one) => unsure.has(one.key));
  // Each row stands for one item: two tasks may have the same title.
  const settle = async () => {
    if (!lost().length) return;
    const rows = await look(o.list), taken = new Set(ids.values());
    for (const one of lost()) {
      const row = rows.find((r) => bare(r.id) && !taken.has(bare(r.id)) && o.same(one, r));
      if (!row) continue;
      taken.add(bare(row.id)); ids.set(one.key, bare(row.id)); unsure.delete(one.key); o.step();
    }
  };
  await settle();
  for (;;) {
    let refused: unknown, unanswered: unknown;
    await inTurn(items.filter((one) => !ids.has(one.key)), AT_ONCE, async (one) => {
      try { ids.set(one.key, idOf(await o.create(one))); unsure.delete(one.key); o.step(); }
      catch (e) { if (unclear(e)) { unsure.add(one.key); unanswered ??= e; } else refused ??= e; }
    }, () => refused === undefined && unanswered === undefined);
    if (refused === undefined && unanswered === undefined) return;
    await settle();
    if (refused !== undefined) throw refused;
    if (lost().length) throw unanswered;
  }
}

/**
 * Makes the project, then its columns, its milestones and its tasks, noting each in `made`. It throws where it stops; called again
 * with the same plan and the same `made` it goes on from there.
 */
export async function makeLike(plan: Plan, made: Made, ports: Ports, meId: string, step: () => void = () => {}): Promise<string> {
  const project = made.project ?? await makeProject(plan, made, ports, meId);
  made.project = project;
  // Before any task is there, so sending the columns once more changes nothing.
  if (plan.columns.length && !made.columns) await ports.putColumns(project, plan.columns);
  made.columns = true;
  await makeAll(plan.milestones, made.milestones, made.unsure, {
    create: (m) => ports.createMilestone(project, m.body), list: () => ports.milestones(project), step,
    same: (m, r) => line(r.title, MAX.name) === m.body.title && (r.dueDate ?? "") === (m.body.dueDate ?? ""),
  });
  const milestoneOf = (t: Plan["tasks"][number]) => (t.milestone ? made.milestones.get(t.milestone) : undefined);
  await makeAll(plan.tasks, made.tasks, made.unsure, {
    create: (t) => { const milestoneId = milestoneOf(t); return ports.createTask(project, { ...t.body, ...(milestoneId ? { milestoneId } : {}) }); },
    list: () => ports.tasks(project), step,
    same: (t, r) => line(r.title, MAX.title) === t.body.title && (r.due ?? "") === (t.body.due ?? "") && bare(r.milestoneId) === (milestoneOf(t) ?? ""),
  });
  return project;
}
