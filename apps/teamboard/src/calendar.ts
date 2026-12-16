// The Board's month calendar: which days a month shows and which tasks are due on each. Pure: no DOM and no host calls.
// Days are calendar days (`YYYY-MM-DD`) counted in UTC, so a clock change never moves one. Weeks start on Monday, as on the
// Timeline.
import type { Task } from "./core";
import { addDays, isDay, weekStart } from "./plan";
import { daysInMonth } from "./repeat";

/** The most tasks one day keeps for its list; a busier day says how many more there are. */
export const DAY_LIST_MAX = 50;
/** The most tasks a day's cell shows before "+N more". */
export const CELL_MAX = 3;

export interface CalendarDay { day: string; inMonth: boolean; today: boolean; /** At most {@link DAY_LIST_MAX}, open ones first. */ tasks: Task[]; /** How many are due that day. */ total: number }
export interface CalendarMonth { month: string; label: string; weeks: CalendarDay[][]; /** Tasks due in the month itself. */ inMonth: number; /** Tasks with no due date. */ undated: number }

const MONTH_RE = /^\d{4}-\d{2}$/;
/** `YYYY-MM` of a day; today's month when the day is not one. */
export const monthOf = (day: string): string => day.slice(0, 7);
/** The month `n` months after `month` (`YYYY-MM`). */
export function addMonths(month: string, n: number): string {
  const [y = 0, m = 1] = month.split("-").map(Number);
  const at = y * 12 + (m - 1) + n;
  return `${String(Math.floor(at / 12)).padStart(4, "0")}-${String((at % 12 + 12) % 12 + 1).padStart(2, "0")}`;
}
const utc = (day: string): Date => { const [y = 0, m = 1, d = 1] = day.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
/** "December 2026". */
export const monthLabel = (month: string): string => utc(`${month}-01`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
/** "Wednesday, December 16". */
export const longDay = (day: string): string => utc(day).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
export const WEEKDAYS: { short: string; long: string }[] = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((long) => ({ long, short: long.slice(0, 3) }));

/**
 * The weeks of `month`, Monday to Sunday, with the tasks due on each day. One pass over the tasks whatever their number; each
 * day keeps at most {@link DAY_LIST_MAX} of them (open ones first, in the order given) and its true count.
 */
export function buildMonth(o: { tasks: Task[]; month: string; today: string; doneColumn?: string }): CalendarMonth {
  const month = MONTH_RE.test(o.month) ? o.month : monthOf(o.today);
  const [y = 0, m = 1] = month.split("-").map(Number);
  const first = `${month}-01`, last = `${month}-${String(daysInMonth(y, m)).padStart(2, "0")}`;
  const start = weekStart(first), end = addDays(weekStart(last), 6);
  const open = new Map<string, Task[]>(), done = new Map<string, Task[]>(), count = new Map<string, number>();
  let undated = 0, inMonth = 0;
  for (const t of o.tasks) {
    if (!isDay(t.due)) { undated++; continue; }
    if (t.due < start || t.due > end) continue;
    if (t.due >= first && t.due <= last) inMonth++;
    count.set(t.due, (count.get(t.due) ?? 0) + 1);
    const into = o.doneColumn !== undefined && t.column === o.doneColumn ? done : open;
    const list = into.get(t.due);
    if (!list) into.set(t.due, [t]);
    else if (list.length < DAY_LIST_MAX) list.push(t);
  }
  const weeks: CalendarDay[][] = [];
  for (let day = start; day <= end; day = addDays(day, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i): CalendarDay => {
      const d = addDays(day, i);
      return { day: d, inMonth: d >= first && d <= last, today: d === o.today, tasks: [...(open.get(d) ?? []), ...(done.get(d) ?? [])].slice(0, DAY_LIST_MAX), total: count.get(d) ?? 0 };
    }));
  }
  return { month, label: monthLabel(month), weeks, inMonth, undated };
}
