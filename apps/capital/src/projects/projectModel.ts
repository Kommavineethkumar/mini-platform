// A project: hours and backlog items a person keeps together under a name of their own. An hour or an item only names its project
// (`projectId`), so nothing about it changes when it goes in or comes out, and a project that is deleted takes no hours with it.
// Pure: the pages draw it, and the worker answers the Agent from the same sums.
import type { Row } from "../core";
import { DAY, HOUR, minutesOf, toMinutes } from "../dayTime";
import { addDays, clockWord, dayInWords } from "../planTimes";
import { dayOf } from "../todayGlanceModel";
import { weekOf } from "../weekPlan";

export const COLORS = ["blue", "green", "amber", "violet", "teal", "pink", "orange", "red"] as const;
export type Color = (typeof COLORS)[number];
export const COLOR_NAMES: Record<Color, string> = { blue: "Blue", green: "Green", amber: "Amber", violet: "Purple", teal: "Teal", pink: "Pink", orange: "Orange", red: "Red" };
/** The signs a project can wear in place of its first letter: names of Mini's own icons. */
export const MARKS = ["doc", "book", "code", "wand", "chart", "globe", "users", "chat", "flag", "star", "zap", "map", "puzzle", "box"] as const;
export type Mark = (typeof MARKS)[number];
export const MARK_NAMES: Record<Mark, string> = { doc: "Page", book: "Book", code: "Code", wand: "Making", chart: "Numbers", globe: "World", users: "People", chat: "Talk", flag: "Goal", star: "Star", zap: "Fast", map: "Map", puzzle: "Puzzle", box: "Box" };

export const NAME_MAX = 80, GOAL_MAX = 1000, HOURS_MAX = 10_000;
/** The most projects one workspace keeps, and the most hours or items one call moves. */
export const PROJECTS_MAX = 500, PUT_MAX = 1000;

export interface Project extends Row {
  name: string; color: Color;
  /** "" for its first letter. */ mark: Mark | "";
  /** What done looks like, in the person's words. */ goal: string;
  /** The hours they expect, or null for no number. */ expectedHours: number | null;
  /** The day they want it done by, or "". */ due: string;
  /** When it was finished, or "" while it is open. */ finishedAt: string;
}

const text = (v: unknown): string => (typeof v === "string" ? v : "");
export const isDate = (v: unknown): v is string => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T12:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
export const isColor = (v: unknown): v is Color => (COLORS as readonly unknown[]).includes(v);
export const isMark = (v: unknown): v is Mark => (MARKS as readonly unknown[]).includes(v);
export const isHours = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= HOURS_MAX;
/** A name as it is kept: on one line. */
export const cleanName = (v: unknown): string => text(v).replace(/\s+/g, " ").trim();
/** A colour that stays the same for one id, for a record that has none. */
const steady = (id: string): Color => COLORS[[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length] ?? "blue";

/** A stored project as the pages read it; null for a record that has no name. What Capital does not know stays with it. */
export function readProject(row: Row): Project | null {
  const name = cleanName(row.name);
  if (!name) return null;
  return { ...row, name, color: isColor(row.color) ? row.color : steady(row.id), mark: isMark(row.mark) ? row.mark : "", goal: text(row.goal), expectedHours: isHours(row.expectedHours) ? row.expectedHours : null, due: isDate(row.due) ? row.due : "", finishedAt: text(row.finishedAt) };
}
export const isOpen = (p: Project): boolean => p.finishedAt === "";
const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;
/** The project somebody means by its id or its name; an open one comes before a finished one of the same name. */
export function projectNamed(projects: readonly Project[], said: string): Project | undefined {
  const name = cleanName(said), alike = projects.filter(p => same(p.name, name));
  return projects.find(p => p.id === said) ?? alike.find(isOpen) ?? alike[0];
}
/** The colour the fewest open projects have, so a new one looks like none beside it. */
export function freeColor(projects: readonly Project[]): Color {
  const used = (c: Color) => projects.filter(p => isOpen(p) && p.color === c).length;
  return [...COLORS].sort((a, b) => used(a) - used(b))[0] ?? "blue";
}
export const projectIdOf = (row: Row): string => text(row.projectId);

// ---- What a project came to

const start = (h: Row) => `${text(h.date)} ${text(h.startTime)}`;
const byStart = (a: Row, b: Row) => start(a).localeCompare(start(b));
export interface ProjectWeek { from: string; closed: number; planned: number }
export interface ProjectFacts {
  /** Hours closed, the last first. */ closed: Row[];
  /** Hours still planned, the first one first. */ planned: Row[];
  /** Those of them whose time is over and nobody closed. */ late: Row[];
  /** The next one still to come. */ next: Row | null;
  /** Backlog items still open, and how many are done. */ items: Row[]; done: number;
  /** What was written at close-out, the last first. */ results: Row[];
  /** Every week from the first hour to the last, or to this one. */ weeks: ProjectWeek[];
  /** The last day anything of it stood on, "" for none. */ lastDay: string;
}
/** The most weeks the picture draws. Earlier ones are said in words. */
export const WEEKS_MAX = 12;
export function projectFacts(id: string, hours: readonly Row[], backlog: readonly Row[], now: Date, firstDay: number): ProjectFacts {
  const mine = hours.filter(h => projectIdOf(h) === id).sort(byStart), today = dayOf(now), minute = minutesOf(now);
  const closed = mine.filter(h => h.status === "completed"), planned = mine.filter(h => h.status !== "completed");
  const over = (h: Row) => text(h.date) < today || (h.date === today && Math.min(DAY, (toMinutes(h.startTime) ?? DAY) + HOUR) <= minute);
  const items = backlog.filter(b => projectIdOf(b) === id);
  const dates = mine.map(h => text(h.date)).filter(isDate);
  return {
    closed: [...closed].reverse(), planned, late: planned.filter(over), next: planned.find(h => !over(h)) ?? null,
    items: items.filter(b => b.status === "open"), done: items.filter(b => b.status === "completed").length,
    results: closed.filter(h => text(h.output).trim() !== "").reverse(),
    weeks: weeksOf(mine, dates, today, firstDay), lastDay: dates.at(-1) ?? "",
  };
}
function weeksOf(mine: readonly Row[], dates: readonly string[], today: string, firstDay: number): ProjectWeek[] {
  const first = dates[0], last = dates.at(-1);
  if (!first || !last) return [];
  const from = (day: string) => weekOf([], day, firstDay)[0]?.date ?? day;
  // A project left alone for a year ends where its hours end; one worked on lately goes on to this week.
  const recent = last >= addDays(today, -28), end = from(recent && today > last ? today : last), counts = new Map<string, ProjectWeek>();
  for (const h of mine) {
    if (!isDate(h.date)) continue;
    const week = from(h.date), held = counts.get(week) ?? { from: week, closed: 0, planned: 0 };
    if (h.status === "completed") held.closed++; else held.planned++;
    counts.set(week, held);
  }
  const weeks: ProjectWeek[] = [];
  for (let week = end, i = 0; week >= from(first) && i < 520; week = addDays(week, -7), i++) weeks.unshift(counts.get(week) ?? { from: week, closed: 0, planned: 0 });
  return weeks;
}

export interface Progress {
  /** Hours closed and planned, and what the whole line stands for. */ closed: number; planned: number; whole: number;
  /** Hours nobody planned yet. Null when no number was expected. */ left: number | null;
  /** Closed hours past the number expected. */ over: number;
}
export function progressOf(p: Project, f: Pick<ProjectFacts, "closed" | "planned">): Progress {
  const closed = f.closed.length, planned = f.planned.length, all = closed + planned;
  return { closed, planned, whole: Math.max(1, all, p.expectedHours ?? 0), left: p.expectedHours === null ? null : Math.max(0, p.expectedHours - all), over: p.expectedHours === null ? 0 : Math.max(0, closed - p.expectedHours) };
}

const hrs = (n: number) => `${n.toLocaleString()} ${n === 1 ? "hour" : "hours"}`;
export { hrs as hoursWord };
/** "12 of 20 hours", "12 hours" where no number was expected. */
export const spentWords = (p: Project, closed: number): string => (p.expectedHours === null ? hrs(closed) : `${closed.toLocaleString()} of ${hrs(p.expectedHours)}`);
/** What stands behind that number: "3 planned, 5 not planned yet". */
export function restWords(p: Progress): string {
  if (p.over) return `${hrs(p.over)} more than you expected${p.planned ? `, ${p.planned} still planned` : ""}`;
  return [p.planned ? `${p.planned} planned` : "", p.left ? `${p.left} not planned yet` : ""].filter(Boolean).join(", ");
}
const DAY_MS = 86_400_000;
const daysTo = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY_MS);
/** A date as this device writes it, with its year when that is not this one: "Jan 10". */
export const dateWord = (date: string, today: string): string => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(date.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
/** "By Jan 10, in 15 days". One that has passed is only said. */
export function dueWords(due: string, today: string): string {
  if (!due) return "";
  const n = daysTo(today, due);
  return n < 0 ? `The day you set was ${dateWord(due, today)}` : `By ${dateWord(due, today)}, ${n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`}`;
}
/** How the last weeks went, and what that would mean for the rest: "" when there is too little to go by. */
export function paceWords(p: Project, f: ProjectFacts, today: string): string {
  const full = f.weeks.filter(w => addDays(w.from, 6) < today).slice(-4), spent = full.reduce((n, w) => n + w.closed, 0);
  if (full.length < 2 || !spent) return "";
  const each = spent / full.length, about = each < 1.5 ? "about an hour" : `about ${Math.round(each)} hours`, rest = p.expectedHours === null ? 0 : p.expectedHours - f.closed.length;
  if (rest <= 0) return `Lately ${about} a week.`;
  const weeks = Math.ceil(rest / each);
  return `Lately ${about} a week. At that pace the rest takes ${weeks === 1 ? "about a week" : `about ${weeks} weeks`} more.`;
}
/** "Tomorrow at 10:00 AM" */
export const whenWords = (h: Row, today: string): string => `${dayInWords(text(h.date), today).replace(/^./, l => l.toUpperCase())} at ${clockWord(h.startTime)}`;

/** The projects as a list shows them: the one with the next hour first, then the one worked on last, then by name. */
export function inOrder(projects: readonly Project[], facts: ReadonlyMap<string, ProjectFacts>): Project[] {
  const next = (p: Project) => { const h = facts.get(p.id)?.next; return h ? start(h) : "9"; }, last = (p: Project) => facts.get(p.id)?.lastDay || text(p.createdAt).slice(0, 10);
  return [...projects].sort((a, b) => next(a).localeCompare(next(b)) || last(b).localeCompare(last(a)) || a.name.localeCompare(b.name));
}

/** Work a person comes back to and keeps in no project yet: a name to begin with, and the hours that already have it. */
export function ideas(hours: readonly Row[], projects: readonly Project[]): { name: string; hours: Row[] }[] {
  const found = new Map<string, { name: string; hours: Row[] }>();
  for (const h of hours) {
    const name = cleanName(h.intention), key = name.toLowerCase();
    if (!name || name.length > NAME_MAX || projects.some(p => p.id === projectIdOf(h))) continue;
    const held = found.get(key) ?? { name, hours: [] };
    held.hours.push(h);
    found.set(key, held);
  }
  return [...found.values()].filter(i => i.hours.length >= 3 && !projects.some(p => same(p.name, i.name))).sort((a, b) => b.hours.length - a.hours.length).slice(0, 3);
}

export interface ShareLine { project: Project | null; hours: number; before: number }
/** Where closed hours went by project, most first; the hours in no project come last. `before`: the same for the time before. */
export function sharesOf(now: readonly Row[], before: readonly Row[], projects: readonly Project[]): ShareLine[] {
  const count = (rows: readonly Row[], id: string | null) => rows.filter(h => h.status === "completed" && (id === null ? !projects.some(p => p.id === projectIdOf(h)) : projectIdOf(h) === id)).length;
  const lines = projects.map(project => ({ project, hours: count(now, project.id), before: count(before, project.id) })).filter(l => l.hours || l.before).sort((a, b) => b.hours - a.hours || b.before - a.before);
  const none = { project: null, hours: count(now, null), before: count(before, null) };
  return lines.length && (none.hours || none.before) ? [...lines, none] : lines;
}

/** A project as plain text, to paste into a note or a message. */
export function projectText(p: Project, f: ProjectFacts, today: string): string {
  const parts: string[][] = [[p.name, `${spentWords(p, f.closed.length)} spent${f.planned.length ? `, ${f.planned.length} planned` : ""}.`, ...(p.finishedAt ? [`Finished ${dateWord(dayOf(new Date(p.finishedAt)), today)}.`] : p.due ? [`${dueWords(p.due, today)}.`] : [])]];
  if (p.goal.trim()) parts.push(["What done looks like", p.goal.trim()]);
  if (f.results.length) parts.push(["Results", ...f.results.map(h => `- ${dateWord(text(h.date), today)}: ${text(h.output).trim()}`)]);
  if (f.planned.length || f.items.length) parts.push(["Still open", ...f.planned.map(h => `- ${text(h.intention)}, ${whenWords(h, today)}`), ...f.items.map(b => `- ${text(b.title)}`)]);
  return parts.map(x => x.join("\n")).join("\n\n");
}

/** `{ project: id }` opens a project, `{ projects: true }` the list of them. */
export function projectFromParams(params: unknown): { id: string | null } | undefined {
  const { project, projects } = params && typeof params === "object" ? (params as Record<string, unknown>) : {};
  return typeof project === "string" && project ? { id: project } : projects === true ? { id: null } : undefined;
}
