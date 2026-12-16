// Repeating tasks: a task with a due date can come round again every day, week, month or year. Finishing it adds the next one.
// Pure: no DOM and no host calls. Days are calendar days (`YYYY-MM-DD`) counted in UTC, so no clock change or time zone ever
// moves one; "today" is the day the person's own clock shows, passed in by the caller.
import { addDays, isDay, shortDay } from "./plan";

export const REPEATS = ["daily", "weekly", "monthly", "yearly"] as const;
export type RepeatEvery = (typeof REPEATS)[number];
/**
 * How a task repeats. `anchor` is the due date the series was set on: it keeps the day a monthly or yearly series aims for, so
 * one set on the 31st is due on the last day of a shorter month and on the 31st again after it.
 */
export interface TaskRepeat { every: RepeatEvery; anchor: string }

export const REPEAT_LABEL: Record<RepeatEvery, string> = { daily: "Every day", weekly: "Every week", monthly: "Every month", yearly: "Every year" };
export const isRepeatEvery = (v: unknown): v is RepeatEvery => typeof v === "string" && (REPEATS as readonly string[]).includes(v);
/** A stored repeat, read forgivingly: anything that is not a known rule with a real anchor day is no repeat. */
export function repeatOf(t: { repeat?: unknown } | null | undefined): TaskRepeat | null {
  const r = t?.repeat as Partial<TaskRepeat> | null | undefined;
  return r && typeof r === "object" && isRepeatEvery(r.every) && typeof r.anchor === "string" && isDay(r.anchor) ? { every: r.every, anchor: r.anchor } : null;
}

const parts = (day: string): [number, number, number] => { const [y = 0, m = 1, d = 1] = day.split("-").map(Number); return [y, m, d]; };
const pad = (n: number, w = 2) => String(n).padStart(w, "0");
/** Days in month `m` (1 to 12) of year `y`. */
export const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** The `day`th of a month given as months since year 0, or that month's last day when it is shorter. */
function clamped(months: number, day: number): string {
  const y = Math.floor(months / 12), m = (months % 12) + 1;
  return `${pad(y, 4)}-${pad(m)}-${pad(Math.min(day, daysInMonth(y, m)))}`;
}
const daysBetween = (a: string, b: string): number => { const [ay, am, ad] = parts(a), [by, bm, bd] = parts(b); return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000); };

/** No series runs past this: a date further out is not offered. */
const LAST_DAY = "9999-12-31";

/**
 * The due date of the next task in the series, when the one due on `due` is finished on `today`:
 * the next date of the series after `due`, and never one already past (a daily task finished three days late is next due
 * today, a weekly one on its next weekday from today). Monthly and yearly series keep the anchor's day of the month, or the
 * month's last day when it is shorter (the 31st: 28 or 29 February, 30 April; 29 February: 28 February outside leap years).
 * Null when there is no next date to give.
 */
export function nextDue(repeat: TaskRepeat, due: string, today: string): string | null {
  if (!isDay(due) || !isDay(today) || !isDay(repeat.anchor)) return null;
  const late = Math.max(0, daysBetween(due, today));
  let next: string;
  if (repeat.every === "daily") next = addDays(due, Math.max(1, late));
  else if (repeat.every === "weekly") next = addDays(due, 7 * Math.max(1, Math.ceil(late / 7)));
  else {
    const [y, m] = parts(due), [, am, ad] = parts(repeat.anchor);
    const stride = repeat.every === "monthly" ? 1 : 12;
    // a yearly series stays in the anchor's month
    let months = y * 12 + (repeat.every === "monthly" ? m - 1 : am - 1);
    next = clamped(months, ad);
    for (let i = 0; i < 12_000 && (next <= due || next < today); i++) { months += stride; next = clamped(months, ad); }
    if (next <= due || next < today) return null;
  }
  return isDay(next) && next <= LAST_DAY ? next : null;
}

/** "Every month" for a repeating task, else "". */
export const repeatSaid = (t: { repeat?: unknown }): string => { const r = repeatOf(t); return r ? REPEAT_LABEL[r.every] : ""; };

/** What the task says under its Repeat choice: what finishing it does, with the date the next one would get today. */
export function repeatHint(every: RepeatEvery, due: string, today: string): string {
  const next = nextDue({ every, anchor: due }, due, today);
  return next ? `When you finish it, the next one is added, due ${shortDay(next)}${next.slice(0, 4) === today.slice(0, 4) ? "" : `, ${next.slice(0, 4)}`}.` : "When you finish it, the next one is added.";
}
