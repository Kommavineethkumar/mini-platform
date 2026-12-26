// Due dates ahead (Labs, Board's own `labsDueAhead` setting, off by default): how many open tasks are due on each of the
// next fourteen days. Pure: the days, the counts and their words. DueStrip.tsx draws them.
//
// A due date is a day without a time or a zone, so it is compared as a day with the reader's own today and every step from
// one day to the next is made on the calendar: a clock change never drops or repeats one.
import { homeDates } from "@mini/types/region";
import type { Task } from "./core";
import { addDays, isDay, shortDay } from "./plan";

/** Days on the strip, today included. */
export const AHEAD_DAYS = 14;
/** What the strip can show alone: one day, or everything whose day has gone by. */
export type DueOn = "past" | (string & {});
export interface AheadDay { day: string; count: number; today: boolean; weekend: boolean; /** The first of a week, a Monday. */ week: boolean }
export interface Ahead { past: number; days: AheadDay[]; /** Everything counted here. */ total: number }

const inWords = (day: string, opts: Intl.DateTimeFormatOptions): string => new Date(`${day}T00:00:00Z`).toLocaleDateString(homeDates() ?? "en-US", { ...opts, timeZone: "UTC" });
const weekday = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();

type Dated = Pick<Task, "due" | "column">;
const open = (t: Dated, doneColumn: string | undefined): boolean => isDay(t.due) && t.column !== doneColumn;

export function aheadOf(tasks: readonly Dated[], today: string, doneColumn: string | undefined): Ahead {
  const counts = new Map<string, number>();
  let past = 0;
  for (const t of tasks) {
    if (!open(t, doneColumn) || !t.due) continue;
    if (t.due < today) past++; else counts.set(t.due, (counts.get(t.due) ?? 0) + 1);
  }
  const days = Array.from({ length: AHEAD_DAYS }, (_, n): AheadDay => {
    const day = addDays(today, n), d = weekday(day);
    return { day, count: counts.get(day) ?? 0, today: n === 0, weekend: d === 0 || d === 6, week: d === 1 };
  });
  return { past, days, total: days.reduce((sum, d) => sum + d.count, past) };
}

/** A day that is no longer on the strip (midnight went by) shows nothing alone any more. */
export const onStrip = (on: DueOn, ahead: Ahead): boolean => on === "past" || ahead.days.some((d) => d.day === on);

export function applyDue(tasks: Task[], on: DueOn | null, today: string, doneColumn: string | undefined): Task[] {
  if (!on) return tasks;
  return tasks.filter((t) => open(t, doneColumn) && !!t.due && (on === "past" ? t.due < today : t.due === on));
}

const tasksWord = (n: number): string => `${n} ${n === 1 ? "task" : "tasks"}`;
/** "Thu" and "24", with the month where one starts. The first day of the strip says Today. */
export const dayTop = (d: AheadDay): string => (d.today ? "Today" : inWords(d.day, { weekday: "short" }));
export const dayNumber = (d: AheadDay): string => (d.day.endsWith("-01") ? shortDay(d.day) : String(Number(d.day.slice(8))));
/** For a screen reader: "Thursday, December 24, today: 5 tasks due". */
export function dayLabel(d: AheadDay): string {
  return `${inWords(d.day, { weekday: "long", month: "long", day: "numeric" })}${d.today ? ", today" : ""}: ${d.count ? `${tasksWord(d.count)} due` : "nothing due"}`;
}
export const pastLabel = (n: number): string => `${tasksWord(n)} past their date`.replace(/^1 task past their/, "1 task past its");
/** What the strip shows alone, for a shared snapshot. */
export const dueWords = (on: DueOn): string => (on === "past" ? "Past their date" : `Due ${shortDay(on)}`);

/** Fewer than this on one day is nothing to point out. */
const NOTABLE = 3;
/**
 * One sentence when a day stands out: at least three tasks, and twice as many as on any other day of the strip. `part` says
 * that the board is filtered, so the number is about the tasks in sight.
 */
export function standsOut(ahead: Ahead, part = false): string {
  const [top, next] = [...ahead.days].sort((a, b) => b.count - a.count);
  if (!top || top.count < NOTABLE || top.count < 2 * (next?.count ?? 0)) return "";
  const n = ahead.days.indexOf(top);
  const when = n === 0 ? "today" : n === 1 ? "tomorrow" : `on ${inWords(top.day, n < 7 ? { weekday: "long" } : { weekday: "long", month: "long", day: "numeric" })}`;
  return `${top.count}${part ? " of the tasks shown" : " tasks"} are due ${when}.`;
}

/** Milliseconds until the reader's own next day begins, on a day of 23, 24 or 25 hours. */
export function untilTomorrow(now: Date): number {
  return Math.max(1, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime());
}
