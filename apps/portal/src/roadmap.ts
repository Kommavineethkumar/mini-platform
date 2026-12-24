// Roadmap: projects laid on a calendar by target date, with their milestones by due date. Pure (roadmap.test.ts);
// sections/Roadmap.tsx draws it as a timeline in wide panes and as a dated agenda in narrow ones.
import { isClosed, milestoneOverdue, milestonePct } from "./projects";
import type { ProjectRow } from "./projects";
import type { Milestone } from "./types";

export type Tone = "ok" | "warn" | "danger" | "progress" | "neutral";
const HEALTH_TONE: Record<ProjectRow["health"], Tone> = { on_track: "ok", at_risk: "warn", off_track: "danger" };

export interface RoadmapMark {
  id: string;
  kind: "target" | "milestone";
  day: string;
  title: string;
  /** The project row it belongs to. */
  key: string;
  project: string;
  overdue: boolean;
  closed: boolean;
  tone: Tone;
  /** Milestone progress, 0–100, and its counts (null for a target date). */
  pct: number | null;
  done: number;
  total: number;
}

export interface RoadmapLane {
  row: ProjectRow;
  tone: Tone;
  /** Marks on the calendar, earliest first. */
  marks: RoadmapMark[];
  /** The bar from the lane's first dated mark (or today) to its target date, as day numbers; null without a target date. */
  bar: { from: number; to: number } | null;
  /** Open milestones without a due date (listed, not placed). */
  undated: Milestone[];
}

export interface MonthTick { day: string; at: number; label: string; year: boolean }

export interface Roadmap {
  start: number;
  end: number;
  today: number;
  lanes: RoadmapLane[];
  /** Projects with no target date and no dated milestone. */
  unplaced: ProjectRow[];
  months: MonthTick[];
}

/** Days since 1970-01-01 for a `YYYY-MM-DD` (calendar days, no time zone). */
export function dayNum(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return Math.round(Date.UTC(y!, m! - 1, d!) / 86_400_000);
}
export function dayOf(n: number): string {
  return new Date(n * 86_400_000).toISOString().slice(0, 10);
}
const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
function nextMonth(day: string): string {
  const [y, m] = day.split("-").map(Number);
  return m === 12 ? `${y! + 1}-01-01` : `${y}-${String(m! + 1).padStart(2, "0")}-01`;
}

/** Position of a day across the window, 0–100. */
export const pctAt = (r: Pick<Roadmap, "start" | "end">, day: number) => (r.end > r.start ? Math.min(100, Math.max(0, ((day - r.start) / (r.end - r.start)) * 100)) : 0);

/**
 * Lanes for the rows that are projects (workspace boards have no target date). The window runs from the first of the
 * month two weeks before the earliest of today and every mark, to the end of the month after the latest one, and is at
 * least three months wide. Lanes keep the caller's order; marks are sorted by day.
 */
export function buildRoadmap(rows: ProjectRow[], milestones: Map<string, Milestone[]>, today: string, locale?: string): Roadmap {
  const lanes: RoadmapLane[] = [];
  const unplaced: ProjectRow[] = [];
  let lo = dayNum(today), hi = dayNum(today);
  for (const row of rows) {
    if (row.kind !== "project") continue;
    // A closed project's dates are history: nothing on its lane is late, whatever its last health was.
    const over = isClosed(row);
    const tone = row.status === "completed" ? "ok" : over ? "neutral" : HEALTH_TONE[row.health];
    const marks: RoadmapMark[] = [];
    const undated: Milestone[] = [];
    for (const m of milestones.get(row.key) ?? []) {
      if (!m.dueDate) { if (m.status !== "closed") undated.push(m); continue; }
      const overdue = !over && milestoneOverdue(m, today);
      const closed = m.status === "closed";
      marks.push({ id: m.id, kind: "milestone", day: m.dueDate, title: m.title, key: row.key, project: row.name, overdue, closed, tone: closed ? "ok" : overdue ? "danger" : over ? "neutral" : "progress", pct: milestonePct(m), done: m.doneTasks, total: m.totalTasks });
    }
    if (row.targetDate) {
      const overdue = row.targetDate < today && row.open > 0 && !over;
      marks.push({ id: `target:${row.key}`, kind: "target", day: row.targetDate, title: "Target date", key: row.key, project: row.name, overdue, closed: row.status === "completed", tone: overdue ? "danger" : tone, pct: null, done: row.done, total: row.total });
    }
    if (!marks.length) { unplaced.push(row); continue; }
    marks.sort((a, b) => a.day.localeCompare(b.day) || (a.kind === "target" ? 1 : -1));
    for (const m of marks) { const n = dayNum(m.day); lo = Math.min(lo, n); hi = Math.max(hi, n); }
    const bar = row.targetDate ? { from: Math.min(dayNum(today), dayNum(marks[0]!.day)), to: dayNum(row.targetDate) } : null;
    lanes.push({ row, tone, marks, bar, undated });
  }
  let startDay = monthStart(dayOf(lo - 14));
  let endDay = nextMonth(nextMonth(monthStart(dayOf(hi))));
  while (dayNum(endDay) - dayNum(startDay) < 90) endDay = nextMonth(endDay);
  const start = dayNum(startDay), end = dayNum(endDay);
  const months: MonthTick[] = [];
  for (let d = startDay; dayNum(d) < end; d = nextMonth(d)) {
    const at = new Date(`${d}T00:00:00Z`);
    const year = d.endsWith("-01-01") || months.length === 0;
    months.push({ day: d, at: dayNum(d), year, label: at.toLocaleDateString(locale, { month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }) });
  }
  return { start, end, today: dayNum(today), lanes, unplaced, months };
}

/** How far to scroll the timeline so today stands a quarter into the part beside the project names. `at` is today from the content's left edge. */
export const scrollToToday = (at: number, names: number, view: number) => Math.max(0, Math.round(at - names - Math.max(0, view - names) / 4));
/** Which way today lies when it is not on screen: behind the names (or further back), ahead, or null when it shows. */
export function todayOutside(at: number, names: number, view: number, scrolled: number): "earlier" | "later" | null {
  if (view <= 0) return null;
  const x = at - scrolled;
  return x < names ? "earlier" : x > view ? "later" : null;
}

export interface AgendaMonth { month: string; label: string; marks: RoadmapMark[] }

/** Every mark in date order, grouped by month: the narrow-pane roadmap. */
export function agenda(r: Roadmap, locale?: string): AgendaMonth[] {
  const all = r.lanes.flatMap((l) => l.marks).sort((a, b) => a.day.localeCompare(b.day) || a.project.localeCompare(b.project));
  const out: AgendaMonth[] = [];
  for (const m of all) {
    const month = m.day.slice(0, 7);
    let g = out[out.length - 1];
    if (!g || g.month !== month) {
      g = { month, label: new Date(`${month}-01T00:00:00Z`).toLocaleDateString(locale, { month: "long", year: "numeric", timeZone: "UTC" }), marks: [] };
      out.push(g);
    }
    g.marks.push(m);
  }
  return out;
}

/** Words for one mark, used as its accessible name and its tooltip. */
export function markWords(m: RoadmapMark, today: string, locale?: string): string {
  const when = new Date(`${m.day}T00:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const days = dayNum(m.day) - dayNum(today);
  const rel = m.closed ? (m.kind === "milestone" ? "closed" : "completed") : days === 0 ? "due today" : days < 0 ? (m.overdue ? `${-days} day${days === -1 ? "" : "s"} overdue` : "passed") : `in ${days} day${days === 1 ? "" : "s"}`;
  const progress = m.kind === "milestone" && m.total > 0 ? `, ${m.done} of ${m.total} tasks done` : "";
  return `${m.project}: ${m.kind === "target" ? "target date" : `milestone ${m.title}`}, ${when}, ${rel}${progress}`;
}

/** Keyboard movement over the timeline: left and right within a lane, up and down to the nearest mark in the next lane. */
export function moveFocus(r: Roadmap, at: { lane: number; mark: number }, key: string): { lane: number; mark: number } | null {
  const lane = r.lanes[at.lane];
  if (!lane) return null;
  if (key === "ArrowRight") return at.mark < lane.marks.length - 1 ? { lane: at.lane, mark: at.mark + 1 } : null;
  if (key === "ArrowLeft") return at.mark > 0 ? { lane: at.lane, mark: at.mark - 1 } : null;
  if (key === "Home") return { lane: at.lane, mark: 0 };
  if (key === "End") return { lane: at.lane, mark: lane.marks.length - 1 };
  if (key === "ArrowDown" || key === "ArrowUp") {
    const next = at.lane + (key === "ArrowDown" ? 1 : -1);
    const to = r.lanes[next];
    if (!to) return null;
    const day = dayNum(lane.marks[at.mark]?.day ?? dayOf(r.today));
    let best = 0;
    to.marks.forEach((m, i) => { if (Math.abs(dayNum(m.day) - day) < Math.abs(dayNum(to.marks[best]!.day) - day)) best = i; });
    return { lane: next, mark: best };
  }
  return null;
}
