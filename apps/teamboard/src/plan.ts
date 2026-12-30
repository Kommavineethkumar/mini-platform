// Planning logic of the Team board: milestones, blockers, the timeline and the approval gate for agent runs.
// Pure: no DOM and no host calls, so the views, the personal board and the tests share it.
import { homeDates } from "@mini/types/region";
import { daysUntil } from "./core";
import type { ApprovalStatus, Approver, BlockedBy, BoardCan, Column, Milestone, Person, Risk, Task } from "./core";
import { openBlockers } from "./triage";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (s: string | null | undefined): s is string => !!s && DATE_RE.test(s);

// ---------------------------------------------------------------- days

/** Whole days a timeline bar moved when dragged `dx` pixels on a grid `dayPx` wide per day (a small wobble is no move). */
export function dragDays(dx: number, dayPx: number): number {
  if (!(dayPx > 0) || !Number.isFinite(dx)) return 0;
  const n = Math.round(dx / dayPx);
  return n === 0 ? 0 : n; // never -0
}

/** The day `n` days after `day` (`YYYY-MM-DD`), counted on the calendar, so daylight saving never shifts it. */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
/** The Monday on or before `day`. */
export function weekStart(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}
const minDay = (a: string, b: string): string => (a < b ? a : b);
const maxDay = (a: string, b: string): string => (a > b ? a : b);

export function dayLabel(day: string, opts: Intl.DateTimeFormatOptions): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(homeDates(), { ...opts, timeZone: "UTC" });
}
/** "Dec 3". */
export const shortDay = (day: string): string => dayLabel(day, { month: "short", day: "numeric" });

// ---------------------------------------------------------------- milestones

export interface Progress { done: number; total: number }

/** Progress of a milestone: the portal's own count when it sends one, else counted among the given tasks (the last column is done). */
export function milestoneProgress(m: Milestone, tasks: Task[], doneColumn: string | undefined): Progress {
  if (typeof m.totalTasks === "number" && typeof m.doneTasks === "number") return { done: m.doneTasks, total: m.totalTasks };
  const mine = tasks.filter((t) => t.milestoneId === m.id);
  return { done: doneColumn ? mine.filter((t) => t.column === doneColumn).length : 0, total: mine.length };
}

/** Milestone counts right after a task moved, before the portal's next answer: one more done when it reached the last column, one fewer when it left. */
export function adjustProgress(list: Milestone[], task: Pick<Task, "milestoneId" | "column">, to: string, doneColumn: string | undefined): Milestone[] {
  if (!task.milestoneId || !doneColumn || task.column === to) return list;
  const delta = (to === doneColumn ? 1 : 0) - (task.column === doneColumn ? 1 : 0);
  if (!delta) return list;
  return list.map((m) => (m.id === task.milestoneId && typeof m.doneTasks === "number" ? { ...m, doneTasks: Math.max(0, m.doneTasks + delta) } : m));
}

/** The board's milestone filter: "" keeps everything, "none" keeps tasks without one, an id keeps that milestone's tasks. */
export function applyMilestone(tasks: Task[], want: string): Task[] {
  if (!want) return tasks;
  if (want === "none") return tasks.filter((t) => !t.milestoneId);
  return tasks.filter((t) => t.milestoneId === want);
}

/** Open milestones first (soonest target first, undated last), then closed ones. */
export function orderMilestones(list: Milestone[]): Milestone[] {
  const rank = (m: Milestone) => (m.status === "closed" ? 1 : 0);
  return [...list].sort((a, b) => rank(a) - rank(b) || (a.dueDate ?? "9999-99-99").localeCompare(b.dueDate ?? "9999-99-99") || a.title.localeCompare(b.title));
}

/** "Release 1.4 · 3/5" for a select option; one with no tasks yet says its name alone. */
export function milestoneOption(m: Milestone, p: Progress): string {
  return `${m.title}${m.status === "closed" ? " (closed)" : ""}${p.total ? ` · ${p.done}/${p.total}` : ""}`;
}

export const milestoneTitle = (list: Milestone[], id: string | null | undefined): string | null => (id ? list.find((m) => m.id === id)?.title ?? null : null);

// ---------------------------------------------------------------- blockers

/** What a `409 blocked_by_dependencies` carries: the unfinished blockers. Null for any other error. */
export function blockedGate(e: unknown): { blockers: BlockedBy[] } | null {
  const d = (e as { detail?: { reason?: string; blockers?: unknown } } | null)?.detail;
  if (d?.reason !== "blocked_by_dependencies") return null;
  const blockers: BlockedBy[] = [];
  for (const b of Array.isArray(d.blockers) ? d.blockers : []) {
    if (typeof b === "string") blockers.push({ id: b, title: b });
    else if (b && typeof b === "object") {
      const o = b as { id?: unknown; title?: unknown; done?: unknown };
      const id = typeof o.id === "string" ? o.id : "";
      blockers.push({ id, title: typeof o.title === "string" && o.title ? o.title : id || "Another task", ...(typeof o.done === "boolean" ? { done: o.done } : {}) });
    }
  }
  return { blockers: blockers.filter((b) => !b.done) };
}

/** Whether moving `task` to `to` is what the portal holds back: a blocked task leaving the first column. */
export function leavesFirstColumnBlocked(task: Pick<Task, "column" | "blocked" | "blockedBy">, columns: Column[], to: string): boolean {
  const first = columns[0]?.id;
  if (!first || task.column !== first || to === first) return false;
  return task.blocked === true || openBlockers(task).length > 0;
}

/** Match tasks which do not already depend on this task, directly or through visible board links. */
export function blockerCandidates(tasks: Task[], task: Pick<Task, "id" | "blockedBy">, query: string): Task[] {
  const have = new Set((task.blockedBy ?? []).map((b) => b.id));
  // Walk the visible graph backwards from this task. Completed blockers still have a dependency link.
  const dependents = new Map<string, string[]>();
  for (const t of tasks) for (const b of t.blockedBy ?? []) {
    const waiting = dependents.get(b.id);
    if (waiting) waiting.push(t.id); else dependents.set(b.id, [t.id]);
  }
  const wouldLoop = new Set([task.id]);
  const next = [task.id];
  while (next.length) {
    const current = next.pop();
    if (current === undefined) break;
    for (const id of dependents.get(current) ?? []) if (!wouldLoop.has(id)) {
      wouldLoop.add(id);
      next.push(id);
    }
  }
  // Portal still checks paths through unseen tasks, milestones and other projects when the change is saved.
  const ws = query.toLowerCase().split(/\s+/).filter(Boolean);
  return tasks.filter((t) => {
    if (have.has(t.id) || wouldLoop.has(t.id)) return false;
    const hay = t.title.toLowerCase();
    return ws.every((w) => hay.includes(w));
  });
}

export const MAX_DEPENDENCIES = 25;

// ---------------------------------------------------------------- risk and the approval gate

export const RISKS: { value: Risk; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];
export const riskLabel = (r: Risk | null | undefined): string => RISKS.find((x) => x.value === r)?.label ?? "";

export type AgentGate = "open" | "needs_request" | "pending" | "rejected";
/** Whether an agent may run the task: always on a personal board and for low and medium risk; a high risk task needs an approval first. */
export function agentGate(task: Pick<Task, "risk" | "approvalStatus">, personal: boolean): AgentGate {
  if (personal || task.risk !== "high") return "open";
  switch (task.approvalStatus) {
    case "approved": return "open";
    case "pending": return "pending";
    case "rejected": return "rejected";
    default: return "needs_request";
  }
}

export function approverName(a: Approver | undefined): string {
  if (!a) return "";
  return typeof a === "string" ? a : a.name || a.id;
}

/** Who sees "Approve for Agent": people who manage the board (admins and managers) and approvers. The portal decides in the end. */
export function canApproveRuns(can: Pick<BoardCan, "delete" | "columns" | "levels"> | undefined, me: Pick<Person, "role"> | undefined): boolean {
  if (!can) return false;
  if (can.delete || can.columns) return true;
  if (can.levels && (can.levels.org || can.levels.workspace || can.levels.project)) return true;
  return !!me && ["owner", "admin", "approver"].includes(me.role);
}

export function approvalLabel(s: ApprovalStatus | undefined): string {
  switch (s) {
    case "pending": return "Approval pending";
    case "approved": return "Approved for Agent";
    case "rejected": return "Sent back";
    default: return "";
  }
}

/** Plain words for a failed approval step. */
export function approvalError(e: unknown, step: "request" | "approve" | "reject"): string {
  const code = (e as { code?: string } | null)?.code;
  if (code === "forbidden") {
    return step === "request" ? "You can view this task but not change it, so you cannot ask for approval." : "Only an approver or an administrator can decide this. Ask one of them to open the task.";
  }
  if (code === "not_found") return "Approvals are not available on this portal yet, or the task no longer exists.";
  const msg = ((e as { message?: string } | null)?.message ?? "").trim();
  return msg || "The approval could not be recorded. Try again.";
}

// ---------------------------------------------------------------- the timeline

export type TimelineGroup = "milestone" | "status";
export interface TimelineItem { task: Task; offset: number; lane: number; done: boolean; overdue: boolean }
export interface TimelineMarker { milestone: Milestone; offset: number }
export interface TimelineRow {
  key: string;
  label: string;
  milestone: Milestone | null;
  /** The milestone's target day as an offset from the start, when this row is a milestone. */
  marker: TimelineMarker | null;
  items: TimelineItem[];
  lanes: number;
  total: number;
  done: number;
}
export interface TimelineWeek { date: string; offset: number; label: string }
export interface Timeline {
  start: string;
  end: string;
  days: number;
  weeks: TimelineWeek[];
  /** Today’s exact offset, or -1 when it is outside the drawn range. */
  todayOffset: number;
  rows: TimelineRow[];
  /** Every milestone target in range, for the status grouping's own row. */
  markers: TimelineMarker[];
  unscheduled: Task[];
  /** Finished tasks from before the first day drawn: they are only counted. */
  earlier: number;
}

/** The longest span drawn. Anything further ahead sits on the last day, and an open task from before it on the first. */
export const MAX_TIMELINE_DAYS = 52 * 7;
/** A pill is drawn this many days wide, so neighbours on nearby days move to their own lane. */
export const PILL_DAYS = 7;

export function buildTimeline(o: { tasks: Task[]; milestones: Milestone[]; columns: Column[]; today: string; group: TimelineGroup; doneColumn?: string }): Timeline {
  const doneColumn = o.doneColumn ?? o.columns[o.columns.length - 1]?.id;
  const scheduled = o.tasks.filter((t) => isDay(t.due));
  const unscheduled = o.tasks.filter((t) => !isDay(t.due));
  const targets = o.milestones.filter((m) => isDay(m.dueDate));

  let lo = addDays(o.today, -7);
  let hi = addDays(o.today, 27);
  for (const t of scheduled) { lo = minDay(lo, t.due!); hi = maxDay(hi, t.due!); }
  for (const m of targets) { lo = minDay(lo, m.dueDate!); hi = maxDay(hi, m.dueDate!); }
  let start = weekStart(lo);
  let end = addDays(weekStart(hi), 6);
  // A board that has been in use for longer: what is still to come goes first, then as much of the past as there is room for, and always today.
  if ((daysUntil(end, start) ?? 0) + 1 > MAX_TIMELINE_DAYS) {
    start = maxDay(start, minDay(weekStart(addDays(o.today, -7)), addDays(end, 1 - MAX_TIMELINE_DAYS)));
    end = minDay(end, addDays(start, MAX_TIMELINE_DAYS - 1));
  }
  const days = (daysUntil(end, start) ?? 0) + 1;
  const earlier = scheduled.filter((t) => t.column === doneColumn && (t.due as string) < start).length;

  const at = (day: string): number => Math.max(0, Math.min(days - 1, daysUntil(day, start) ?? 0));
  const todayOffset = daysUntil(o.today, start) ?? -1;
  const weeks: TimelineWeek[] = [];
  for (let off = 0; off < days; off += 7) { const date = addDays(start, off); weeks.push({ date, offset: off, label: shortDay(date) }); }

  const item = (t: Task): Omit<TimelineItem, "lane"> => ({ task: t, offset: at(t.due!), done: t.column === doneColumn, overdue: (daysUntil(t.due, o.today) ?? 0) < 0 && t.column !== doneColumn });
  const lay = (ts: Task[]): { items: TimelineItem[]; lanes: number } => {
    const sorted = ts.filter((t) => t.column !== doneColumn || (t.due as string) >= start).map(item).sort((a, b) => a.offset - b.offset || a.task.order - b.task.order || a.task.createdAt - b.task.createdAt);
    const free: number[] = []; // first free day per lane
    const items = sorted.map((it): TimelineItem => {
      let lane = free.findIndex((f) => f <= it.offset);
      if (lane < 0) lane = free.length;
      free[lane] = it.offset + PILL_DAYS;
      return { ...it, lane };
    });
    return { items, lanes: Math.max(1, free.length) };
  };
  const stats = (all: Task[]) => ({ total: all.length, done: all.filter((t) => t.column === doneColumn).length });
  const drawn = (m: Milestone) => isDay(m.dueDate) && (m.status !== "closed" || m.dueDate >= start);
  const marker = (m: Milestone): TimelineMarker | null => (drawn(m) && isDay(m.dueDate) ? { milestone: m, offset: at(m.dueDate) } : null);

  const rows: TimelineRow[] = [];
  if (o.group === "milestone") {
    const known = new Set(o.milestones.map((m) => m.id));
    for (const m of orderMilestones(o.milestones)) {
      const mine = o.tasks.filter((t) => t.milestoneId === m.id);
      rows.push({ key: m.id, label: m.title, milestone: m, marker: marker(m), ...lay(mine.filter((t) => isDay(t.due))), ...stats(mine) });
    }
    const loose = o.tasks.filter((t) => !t.milestoneId || !known.has(t.milestoneId));
    if (loose.length) rows.push({ key: "none", label: "No milestone", milestone: null, marker: null, ...lay(loose.filter((t) => isDay(t.due))), ...stats(loose) });
  } else {
    for (const c of o.columns) {
      const mine = o.tasks.filter((t) => t.column === c.id);
      if (mine.length) rows.push({ key: c.id, label: c.name, milestone: null, marker: null, ...lay(mine.filter((t) => isDay(t.due))), ...stats(mine) });
    }
  }
  return {
    start, end, days, weeks, todayOffset: todayOffset >= 0 && todayOffset < days ? todayOffset : -1, rows,
    earlier, markers: targets.filter(drawn).map((m) => ({ milestone: m, offset: at(m.dueDate!) })).sort((a, b) => a.offset - b.offset),
    unscheduled,
  };
}

// ---------------------------------------------------------------- the agenda (narrow panes)

export type AgendaEntry = { kind: "task"; task: Task; done: boolean } | { kind: "milestone"; milestone: Milestone };
export interface AgendaSection { key: string; label: string; tone: "overdue" | "today" | "plain"; entries: AgendaEntry[] }

/** Dated work in time order: what is overdue first, then each day with something on it. Unscheduled tasks are kept apart. */
export function buildAgenda(o: { tasks: Task[]; milestones: Milestone[]; today: string; doneColumn?: string }): AgendaSection[] {
  const byDay = new Map<string, AgendaEntry[]>();
  const push = (day: string, e: AgendaEntry) => byDay.set(day, [...(byDay.get(day) ?? []), e]);
  for (const m of o.milestones) if (isDay(m.dueDate)) push(m.dueDate, { kind: "milestone", milestone: m });
  const sorted = o.tasks.filter((t) => isDay(t.due)).sort((a, b) => a.due!.localeCompare(b.due!) || a.order - b.order || a.createdAt - b.createdAt);
  const overdue: AgendaEntry[] = [];
  for (const t of sorted) {
    const done = t.column === o.doneColumn;
    if (t.due! < o.today && !done) overdue.push({ kind: "task", task: t, done });
    else push(t.due!, { kind: "task", task: t, done });
  }
  const out: AgendaSection[] = [];
  if (overdue.length) out.push({ key: "overdue", label: "Overdue", tone: "overdue", entries: overdue });
  for (const day of [...byDay.keys()].sort()) {
    const diff = daysUntil(day, o.today) ?? 0;
    const when = dayLabel(day, { weekday: "short", month: "short", day: "numeric" });
    // a milestone target comes before the tasks due the same day
    const entries = byDay.get(day)!.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "milestone" ? -1 : 1));
    out.push({ key: day, label: diff === 0 ? `Today · ${when}` : diff === 1 ? `Tomorrow · ${when}` : when, tone: diff === 0 ? "today" : "plain", entries });
  }
  return out;
}
