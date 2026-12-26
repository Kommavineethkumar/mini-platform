// The week on the board (Labs, Board's own `labsWeekBoard` setting, off by default): the board's tasks by the day they are
// due, for one week. Pure: which task stands where, how full a day is, where a move by a day goes, how slipped tasks are
// spread, and the words. WeekBoard.tsx draws it; the dates change only through the board's own saves.
import { daysUntil } from "./core";
import type { Column, Task } from "./core";
import { addDays, dayLabel, isDay, shortDay, weekStart } from "./plan";
import { DAY_ENDS, DAY_STARTS, DEFAULT_LENGTH, LENGTHS, lengthWords } from "./todayPicks";
import type { Kept, Span } from "./todayPicks";

export const isWeekend = (day: string): boolean => weekStart(day) <= addDays(day, -5);

export interface WeekDay { day: string; today: boolean; past: boolean; weekend: boolean; open: Task[]; done: Task[] }
export interface Week {
  /** The Monday it starts on. */
  monday: string;
  now: "earlier" | "this" | "ahead";
  /** The days shown as columns, in order. */
  days: WeekDay[];
  /** The days of this week that are over: they hold only what was finished. Empty for any other week. */
  over: WeekDay[];
  /** Open tasks past their date, the longest first, but for those on a day shown. */
  slipped: Task[];
  /** Open tasks due between now and the first day shown, those due after the last one, and those with no date. */
  before: Task[]; later: Task[]; none: Task[];
}
export interface WeekInput {
  tasks: readonly Task[]; columns: readonly Column[]; doneColumn: string | undefined; today: string; monday: string;
  /** Whether Saturday and Sunday always show. They show anyway when they hold something. */
  weekend: boolean;
  /** The date a task has on screen, which may be on its way to the board. */
  dueOf: (t: Task) => string | null;
}

/** Every open task stands in exactly one place. What is done shows on the day it was due, and nowhere else. */
export function layWeek(i: WeekInput): Week {
  const place = new Map(i.columns.map((c, n) => [c.id, n])), here = weekStart(i.today);
  const now = i.monday < here ? "earlier" : i.monday > here ? "ahead" : "this";
  const all: WeekDay[] = Array.from({ length: 7 }, (_, n) => { const day = addDays(i.monday, n); return { day, today: day === i.today, past: day < i.today, weekend: n > 4, open: [], done: [] }; });
  const by = new Map(all.map((d) => [d.day, d])), last = addDays(i.monday, 6);
  const slipped: Task[] = [], before: Task[] = [], later: Task[] = [], none: Task[] = [], due = new Map<Task, string>();
  for (const t of i.tasks) {
    if (!place.has(t.column)) continue;
    const at = i.dueOf(t), day = isDay(at) ? at : null;
    if (day) due.set(t, day);
    if (t.column === i.doneColumn) { if (day) by.get(day)?.done.push(t); continue; }
    const on = day ? by.get(day) : undefined;
    if (!day) none.push(t);
    else if (on && (!on.past || now === "earlier")) on.open.push(t);
    else if (day < i.today) slipped.push(t);
    else (day > last ? later : before).push(t);
  }
  const board = (a: Task, b: Task) => (place.get(a.column) ?? 0) - (place.get(b.column) ?? 0) || a.order - b.order || a.createdAt - b.createdAt;
  const byDue = (a: Task, b: Task) => (due.get(a) ?? "").localeCompare(due.get(b) ?? "") || board(a, b);
  for (const d of all) { d.open.sort(board); d.done.sort(board); }
  slipped.sort(byDue); before.sort(byDue); later.sort(byDue); none.sort(board);
  const shown = all.filter((d) => !d.weekend || d.today || i.weekend || d.open.length + d.done.length > 0);
  return { monday: i.monday, now, days: shown.filter((d) => now !== "this" || !d.past), over: now === "this" ? shown.filter((d) => d.past) : [], slipped, before, later, none };
}

// ---------------------------------------------------------------- the words

/** "This week", "Next week", "Last week", else "Week of Jan 4". */
export function weekName(monday: string, today: string): string {
  const here = weekStart(today);
  if (monday === here) return "This week";
  if (monday === addDays(here, 7)) return "Next week";
  if (monday === addDays(here, -7)) return "Last week";
  return `Week of ${monday.slice(0, 4) === today.slice(0, 4) ? shortDay(monday) : dayLabel(monday, { month: "short", day: "numeric", year: "numeric" })}`;
}
/** "Dec 21 to 25", "Dec 28 to Jan 1". */
export const rangeWords = (from: string, to: string): string => `${shortDay(from)} to ${from.slice(0, 7) === to.slice(0, 7) ? Number(to.slice(8)) : shortDay(to)}`;
export const longDay = (day: string): string => dayLabel(day, { weekday: "long" });
/** In a sentence: "today", "tomorrow", "Friday", and with its date once it is further off. */
export function dayWords(day: string, today: string): string {
  const n = daysUntil(day, today);
  return n === 0 ? "today" : n === 1 ? "tomorrow" : n !== null && n > 1 && n < 7 ? longDay(day) : dayLabel(day, { weekday: "long", month: "short", day: "numeric" });
}
const onDay = (day: string, today: string): string => { const w = dayWords(day, today); return w === "today" || w === "tomorrow" ? w : `on ${w}`; };
export const tasksWord = (n: number): string => `${n} ${n === 1 ? "task" : "tasks"}`;

/** How long tasks take, as far as Plan today was told (the newest word on each). */
export function knownLengths(kept: Kept | null): Map<string, number> {
  const out = new Map<string, number>();
  for (const day of Object.keys(kept?.days ?? {}).sort()) for (const p of kept?.days[day]?.picks ?? []) out.set(p.id, p.minutes);
  return out;
}
const minutesOf = (tasks: readonly Task[], lengths: ReadonlyMap<string, number>): number => tasks.reduce((sum, t) => sum + (lengths.get(t.id) ?? 0), 0);
/** "3 tasks · 2 hr", "3 tasks · at least 1 hr" when only some have a length, "2 done". Empty when nothing is there. */
export function headWords(d: Pick<WeekDay, "open" | "done">, lengths: ReadonlyMap<string, number>): string {
  const minutes = minutesOf(d.open, lengths), all = d.open.every((t) => lengths.has(t.id));
  return [d.open.length ? tasksWord(d.open.length) : "", minutes ? `${all ? "" : "at least "}${lengthWords(minutes)}` : "", d.done.length ? `${d.done.length} done` : ""].filter(Boolean).join(" · ");
}

// ---------------------------------------------------------------- how full a day is

/** Minutes of the working day that `spans` cover, each minute once. */
export function takenMinutes(spans: readonly Span[]): number {
  let at = DAY_STARTS, sum = 0;
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    const from = Math.max(at, s.from), to = Math.min(s.to, DAY_ENDS);
    if (to > from) sum += to - from;
    at = Math.max(at, to);
  }
  return sum;
}
/** Working minutes a day still has: nobody's event is on them, and they are not over. `minute` is the time of the day now. */
export function openMinutes(day: string, today: string, minute: number, busy: readonly Span[]): number {
  if (day < today) return 0;
  return DAY_ENDS - DAY_STARTS - takenMinutes(day === today ? [...busy, { from: 0, to: minute }] : busy);
}
export function eventWords(taken: number): string {
  if (taken < 5) return "";
  return taken >= DAY_ENDS - DAY_STARTS ? "Events fill the working day" : `Events take ${lengthWords(taken - (taken % 5))}`;
}

/** What makes a day too full, by day. `open` is known only while Schedule says when the person is busy. */
export function fullWords(days: readonly WeekDay[], lengths: ReadonlyMap<string, number>, open: (day: string) => number | null): Map<string, string> {
  const out = new Map<string, string>(), ahead = days.filter((d) => !d.past);
  for (const d of ahead) {
    const left = open(d.day), minutes = minutesOf(d.open, lengths);
    if (left !== null && !d.weekend && minutes > left) out.set(d.day, left < 5 ? "No time left for these" : `More than the ${lengthWords(left - (left % 5))} left`);
  }
  // Clearly fuller: at least three tasks, two more than any other day, and twice what the others have on average.
  const counts = ahead.filter((d) => !d.weekend || d.open.length > 0), [most, second] = [...counts].sort((a, b) => b.open.length - a.open.length);
  if (most && second && !out.has(most.day)) {
    const n = most.open.length, rest = counts.reduce((sum, d) => sum + d.open.length, -n) / (counts.length - 1);
    if (n >= 3 && n >= second.open.length + 2 && n >= rest * 2) out.set(most.day, "Fuller than the other days");
  }
  return out;
}

// ---------------------------------------------------------------- moving by a day

/** Where Alt with an arrow takes a card that is due `from` (null: no date), or null when there is nowhere to go. */
export function dayBeside(from: string | null, dir: 1 | -1, week: Week, today: string): string | null {
  const shown = new Set(week.days.map((d) => d.day)), can = (day: string) => day >= today && (!isWeekend(day) || shown.has(day));
  const onShown = from !== null && shown.has(from);
  if (from !== null && from < today) {
    if (dir < 0) return null;
    for (let d = today; ; d = addDays(d, 1)) if (can(d)) return d;
  }
  // From the drawer at the end, the last day shown is the one beside it.
  if (!onShown) return dir > 0 ? null : week.days.filter((d) => !d.past).at(-1)?.day ?? null;
  for (let d = addDays(from, dir); d >= today; d = addDays(d, dir)) if (can(d)) return d;
  return null;
}

export interface MoveDay { day: string; label: string; sub: string }
/** The days "Move to" names: the days shown that are not over, today and tomorrow, and the Monday after. */
export function moveDays(week: Week, today: string): MoveDay[] {
  const tomorrow = addDays(today, 1), monday = addDays(weekStart(today), 7);
  const days = new Set([today, ...(isWeekend(tomorrow) ? [] : [tomorrow]), ...week.days.filter((d) => !d.past).map((d) => d.day), monday]);
  return [...days].sort().map((day) => ({
    day, label: day === today ? "Today" : day === tomorrow ? "Tomorrow" : day === monday && week.monday !== monday ? "Next week" : longDay(day),
    sub: dayLabel(day, { weekday: "short", month: "short", day: "numeric" }),
  }));
}

// ---------------------------------------------------------------- spreading what slipped

export interface Spread { monday: string; days: string[]; label: string }
/** The days slipped tasks go to: what is left of the working week shown, or the next one when that is hardly anything. */
export function spreadOver(monday: string, today: string, minute: number): Spread {
  const here = weekStart(today), next = addDays(here, 7), five = (from: string) => [0, 1, 2, 3, 4].map((n) => addDays(from, n));
  if (monday > here) return { monday, days: five(monday), label: monday === next ? "Spread over next week" : "Spread over these days" };
  const left = five(here).filter((d) => d > today || (d === today && minute <= DAY_ENDS - LENGTHS[0]));
  return left.length > 1 ? { monday: here, days: left, label: "Spread over this week" } : { monday: next, days: five(next), label: "Spread over next week" };
}

/** A day to put tasks on: the working minutes it has open, and how many of them its tasks take already. */
export interface Room { day: string; open: number; taken: number }
/** A task whose length nobody gave counts as the usual one. */
export const loadOf = (tasks: readonly Task[], lengths: ReadonlyMap<string, number>): number => tasks.reduce((sum, t) => sum + (lengths.get(t.id) ?? DEFAULT_LENGTH), 0);
/**
 * A day for each task, in the order given: the one that is least full by then for the time it has, and the soonest of those
 * that are the same. A day with no time left gets nothing, unless none has any.
 */
export function spreadTasks(tasks: readonly Task[], rooms: readonly Room[], lengths: ReadonlyMap<string, number>): Map<string, string> {
  const some = rooms.filter((r) => r.open >= LENGTHS[0]), use = (some.length ? some : rooms.map((r) => ({ ...r, open: DAY_ENDS - DAY_STARTS }))).map((r) => ({ ...r }));
  const out = new Map<string, string>();
  for (const t of tasks) {
    const to = use.reduce<Room | null>((best, r) => (best && best.taken / best.open <= r.taken / r.open ? best : r), null);
    if (!to) break;
    to.taken += loadOf([t], lengths);
    out.set(t.id, to.day);
  }
  return out;
}

/** "5 tasks would move: 2 today, 3 on Friday." */
export function planWords(days: readonly string[], today: string): string {
  if (!days.length) return "No task would move.";
  const by = new Map<string, number>();
  for (const d of [...days].sort()) by.set(d, (by.get(d) ?? 0) + 1);
  return `${tasksWord(days.length)} would move: ${[...by].map(([d, n]) => `${n} ${onDay(d, today)}`).join(", ")}.`;
}
/** What was done, in a line. */
export function spreadWords(moved: number, not: number): string {
  if (!moved) return "Nothing was moved.";
  return `${tasksWord(moved)} ${moved === 1 ? "has a new day" : "have a new day"} now.${not ? ` ${not} ${not === 1 ? "was" : "were"} left as ${not === 1 ? "it was" : "they were"}.` : ""}`;
}

/** What this device remembers of the week: whether the weekend always shows. */
export const WEEK_KEY = "teamboard.week";
export const readWeekend = (raw: unknown): boolean => typeof raw === "object" && raw !== null && (raw as { weekend?: unknown }).weekend === true;

/** What the board's own "adding" says while a task is added to a day, not to a column. */
export const addTo = (day: string): string => `day:${day}`;
export const addDayOf = (adding: string | null): string | null => (adding?.startsWith("day:") ? adding.slice(4) : null);
