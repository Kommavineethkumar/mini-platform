// This week by day: which seven days it is, what stands on each, and where an hour lands when it goes to another day. Pure.
import type { Row } from "./core";
import { dayHours, hourAt, minutesOf, toMinutes } from "./dayTime";
import { addDays, freeTime, overlapsHour, type Span } from "./planTimes";
import { dayOf } from "./todayGlanceModel";

/** The day a week starts on where this device is, 1 for Monday to 7 for Sunday. Monday where the device does not say. */
export function firstWeekday(language: string | undefined = globalThis.navigator?.language): number {
  try {
    const locale = new Intl.Locale(language ?? "en-GB") as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    return (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1;
  } catch { return 1; }
}

export interface WeekDay { date: string; hours: Row[] }

/** The seven days of the week `today` is in, each with its hours in clock order. */
export function weekOf(hours: readonly Row[], today: string, firstDay: number): WeekDay[] {
  const weekday = new Date(`${today}T12:00:00`).getDay() || 7;
  const start = addDays(today, -((weekday - firstDay + 7) % 7));
  return Array.from({ length: 7 }, (_, i) => { const date = addDays(start, i); return { date, hours: dayHours(hours, date) }; });
}

/** When an hour can start on another day: at its own time where that is free and still to come, else at the first free hour. `events` take time too (day/). Null when the day has none. */
export function slotOn(hours: readonly Row[], hour: Row, date: string, now: Date, events: readonly Span[] = []): string | null {
  const today = dayOf(now), own = toMinutes(hour.startTime);
  if (date < today) return null;
  if (own !== null && typeof hour.startTime === "string" && (date > today || own >= minutesOf(now)) && !hourAt(hours, date, hour.startTime, hour.id) && !events.some(e => overlapsHour(new Date(`${date}T${hour.startTime}:00`).getTime(), e))) return hour.startTime;
  return freeTime(hours, date, now, { except: hour.id, events });
}

/** "3 planned, 2 closed this week." */
export function weekWords(days: readonly WeekDay[]): string {
  const all = days.flatMap(d => d.hours), closed = all.filter(h => h.status === "completed").length;
  return all.length === 0 ? "Nothing on this week yet. Pick a day to plan its first hour." : `${all.length - closed} planned, ${closed} closed.`;
}
