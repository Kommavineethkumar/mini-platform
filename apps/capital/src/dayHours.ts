// "Plan my day in one go": a few common hours to tick, reword and add together, while nothing was ever planned. Pure.
import type { Category } from "./core";
import { dayAfter } from "./planTimes";
import { dayOf } from "./todayGlanceModel";

export interface DayRow { id: string; text: string; category: Category; on: boolean }
/** One hour as it will be planned. */
export interface DayHour { intention: string; category: Category; date: string; startTime: string }

/** Common hours, in an order that holds for most days: the hard one first, a break after the messages. */
export const DAY_ROWS: readonly DayRow[] = [
  { id: "deep", text: "The most important piece of work", category: "Work & Domain Depth", on: true },
  { id: "messages", text: "Messages and mail", category: "Work & Domain Depth", on: true },
  { id: "walk", text: "A walk, away from the screen", category: "Reflection & Optimization", on: true },
  { id: "admin", text: "Small tasks and paperwork", category: "Work & Domain Depth", on: true },
  { id: "learn", text: "Learn something new", category: "Learning", on: false },
];

/** Later than this there is no room for a day's hours: plan tomorrow. Earlier than `EARLY`, the day has not begun. */
const LATE = 18, EARLY = 6, MORNING = "09:00";
const pad = (n: number) => String(n).padStart(2, "0");

/** Which day to plan and where it starts: today from the next full hour, or tomorrow morning when today is nearly over. */
export function dayStart(now: Date): { date: string; start: string } {
  const next = now.getHours() + (now.getMinutes() || now.getSeconds() ? 1 : 0);
  const today = dayOf(now);
  if (next > LATE) return { date: dayAfter(today), start: MORNING };
  return { date: today, start: next < EARLY ? MORNING : `${pad(next)}:00` };
}

/** The time of each row: the ticked ones follow each other an hour apart. Null for one left out, or with no room before midnight. */
export function rowTimes(rows: readonly DayRow[], start: string): (string | null)[] {
  const m = /^(\d{2}):(\d{2})$/.exec(start);
  let hour = m ? Number(m[1]) : 24;
  return rows.map(r => (r.on && r.text.trim() && hour < 24 ? `${pad(hour++)}:${m?.[2]}` : null));
}

/** What Add plans. */
export function dayHours(rows: readonly DayRow[], start: string, date: string): DayHour[] {
  const times = rowTimes(rows, start);
  return rows.flatMap((r, i) => { const startTime = times[i]; return startTime ? [{ intention: r.text.trim(), category: r.category, date, startTime }] : []; });
}
