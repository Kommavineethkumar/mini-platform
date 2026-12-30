// The board's tasks on a calendar: which days a month or a week shows, what stands on each, and how a day is said. Days are calendar
// days (`YYYY-MM-DD`), so a clock change never moves one. Pure: CalendarView.tsx draws it.
import type { Column, Milestone, Task } from "./core";
import { addDays, dayLabel, isDay, shortDay } from "./plan";

export type CalendarMode = "month" | "week";
/** How a person has the calendar set up on this board. Left out: a month, with the tasks without a date in sight. */
export interface CalendarPrefs { mode?: "week"; /** The tasks without a date are folded away. */ folded?: true }

export interface CalendarDay {
  day: string;
  /** It is of the month that is looked at (always so in a week). */
  inside: boolean;
  today: boolean; past: boolean; weekend: boolean;
  /** What is still open first, then what is done, each in the board's own order. */
  tasks: Task[];
  open: number;
  milestones: Milestone[];
}
export interface CalendarPage { mode: CalendarMode; /** The first and the last day drawn. */ start: string; end: string; weeks: CalendarDay[][]; /** Without a date, what is open first. */ none: Task[] }
export interface CalendarInput {
  tasks: readonly Task[]; milestones: readonly Milestone[]; columns: readonly Column[]; doneColumn: string | undefined; today: string;
  mode: CalendarMode; /** A day of the month or the week to show. */ at: string;
  /** The first day of the person's week and their days off, 1 for Monday to 7 for Sunday. */
  week: { first: number; off: readonly number[] };
  /** The day a task stands on: its due date, or the one it is on its way to. */
  dueOf?: (t: Task) => string | null;
}

const partsOf = (day: string): [number, number, number] => { const [y = 0, m = 1, d = 1] = day.split("-").map(Number); return [y, m, d]; };
/** 1 for Monday to 7 for Sunday. */
export function weekdayOf(day: string): number {
  const [y, m, d] = partsOf(day);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
}
/** The first day of the week `day` is in. */
export const weekFrom = (day: string, first: number): string => addDays(day, -((weekdayOf(day) - first + 7) % 7));
export const monthStart = (day: string): string => `${day.slice(0, 7)}-01`;
const monthEnd = (day: string): string => { const [y, m] = partsOf(day); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
/** The same day `n` months on, or that month's last day when it is shorter. */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = partsOf(day), last = new Date(Date.UTC(y, m + n, 0));
  return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(d, last.getUTCDate()))).toISOString().slice(0, 10);
}
/** The same day a page on (`by` 1) or back. */
export const turn = (at: string, mode: CalendarMode, by: number): string => (mode === "week" ? addDays(at, 7 * by) : addMonths(at, by));

/** The first and the last day a page draws: whole weeks around a month, or one week. */
export function pageDays(at: string, mode: CalendarMode, first: number): { start: string; end: string } {
  if (mode === "week") { const start = weekFrom(at, first); return { start, end: addDays(start, 6) }; }
  return { start: weekFrom(monthStart(at), first), end: addDays(weekFrom(monthEnd(at), first), 6) };
}

export function layCalendar(i: CalendarInput): CalendarPage {
  const { start, end } = pageDays(i.at, i.mode, i.week.first), dueOf = i.dueOf ?? ((t: Task) => t.due);
  const place = new Map(i.columns.map((c, n) => [c.id, n]));
  const inOrder = [...i.tasks].sort((a, b) => Number(a.column === i.doneColumn) - Number(b.column === i.doneColumn) || (place.get(a.column) ?? 99) - (place.get(b.column) ?? 99) || a.order - b.order || a.createdAt - b.createdAt);
  const on = new Map<string, Task[]>(), none: Task[] = [], targets = new Map<string, Milestone[]>();
  for (const t of inOrder) {
    const due = dueOf(t);
    // A board from before dates were checked may hold a day that is not there, like Feb 31: it is on no page, so it is listed here.
    if (!isDay(due) || addDays(due, 0) !== due) none.push(t);
    else if (due >= start && due <= end) { const list = on.get(due); if (list) list.push(t); else on.set(due, [t]); }
  }
  for (const m of i.milestones) if (isDay(m.dueDate)) targets.set(m.dueDate, [...(targets.get(m.dueDate) ?? []), m]);
  const weeks: CalendarDay[][] = [], month = i.at.slice(0, 7);
  for (let from = start; from <= end; from = addDays(from, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, n): CalendarDay => {
      const day = addDays(from, n), tasks = on.get(day) ?? [];
      return { day, inside: i.mode === "week" || day.startsWith(month), today: day === i.today, past: day < i.today, weekend: i.week.off.includes(weekdayOf(day)), tasks, open: tasks.filter((t) => t.column !== i.doneColumn).length, milestones: targets.get(day) ?? [] };
    }));
  }
  return { mode: i.mode, start, end, weeks, none };
}

/** What a day draws with room for `lines`: its milestones, its first tasks, and how many more there are. A line goes to "N more". `keep`: a task that has to be seen. */
export function fitDay(d: Pick<CalendarDay, "tasks" | "milestones">, lines: number, keep?: string | null): { milestones: Milestone[]; tasks: Task[]; more: number } {
  const all = d.milestones.length + d.tasks.length;
  if (all <= lines) return { milestones: d.milestones, tasks: d.tasks, more: 0 };
  const room = Math.max(1, lines - 1), milestones = d.milestones.slice(0, d.tasks.length ? Math.max(1, room - 1) : room);
  let tasks = d.tasks.slice(0, Math.max(0, room - milestones.length));
  const kept = keep ? d.tasks.find((t) => t.id === keep) : undefined;
  if (kept && !tasks.includes(kept)) tasks = [...tasks.slice(0, Math.max(0, tasks.length - 1)), kept];
  return { milestones, tasks, more: all - milestones.length - tasks.length };
}

/** The day with a task or a milestone that is nearest to a page without any: the next one, else the last one before it. */
export function nearestDay(tasks: readonly Task[], milestones: readonly Milestone[], start: string, end: string): string | null {
  const days = [...tasks.map((t) => t.due), ...milestones.map((m) => m.dueDate)].filter(isDay).sort();
  return days.find((d) => d > end) ?? days.filter((d) => d < start).at(-1) ?? null;
}

/** The day an arrow, Home, End or a page key goes to, or null when the key is not a move. */
export function dayFor(key: string, at: string, mode: CalendarMode, first: number): string | null {
  switch (key) {
    case "ArrowLeft": return addDays(at, -1);
    case "ArrowRight": return addDays(at, 1);
    case "ArrowUp": return addDays(at, -7);
    case "ArrowDown": return addDays(at, 7);
    case "Home": return weekFrom(at, first);
    case "End": return addDays(weekFrom(at, first), 6);
    case "PageUp": return turn(at, mode, -1);
    case "PageDown": return turn(at, mode, 1);
    default: return null;
  }
}

// ---------------------------------------------------------------- words

const tasksWord = (n: number): string => `${n} ${n === 1 ? "task" : "tasks"}`;
/** "December 2026", or "Dec 21 to 27, 2026". */
export function pageName(at: string, mode: CalendarMode, first: number): string {
  if (mode === "month") return dayLabel(at, { month: "long", year: "numeric" });
  const { start, end } = pageDays(at, "week", first);
  return `${shortDay(start)} to ${start.slice(0, 7) === end.slice(0, 7) ? Number(end.slice(8)) : shortDay(end)}, ${end.slice(0, 4)}`;
}
/** "Thursday, December 24". */
export const dayName = (day: string): string => dayLabel(day, { weekday: "long", month: "long", day: "numeric" });
/** "Thu, Dec 24". */
export const dayShort = (day: string): string => dayLabel(day, { weekday: "short", month: "short", day: "numeric" });
/** What a screen reader hears of a day: "Thursday, December 24, today, 3 tasks, 1 done, milestone Beta". */
export function dayWords(d: CalendarDay): string {
  const done = d.tasks.length - d.open;
  return [dayName(d.day), d.today ? "today" : "", d.tasks.length ? tasksWord(d.tasks.length) : "no tasks", done ? `${done} done` : "", d.milestones.length ? `${d.milestones.length === 1 ? "milestone" : "milestones"} ${d.milestones.map((m) => m.title).join(", ")}` : ""].filter(Boolean).join(", ");
}
export const countWord = tasksWord;

// ---------------------------------------------------------------- what is kept

/** Whatever was stored, as a setup; undefined when it says nothing. */
export function readCalendar(raw: unknown): CalendarPrefs | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as { mode?: unknown; folded?: unknown }, out: CalendarPrefs = { ...(o.mode === "week" ? { mode: "week" as const } : {}), ...(o.folded === true ? { folded: true as const } : {}) };
  return out.mode || out.folded ? out : undefined;
}
