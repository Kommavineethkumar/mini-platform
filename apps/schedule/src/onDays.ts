// The weekdays a weekly event is on, as the form and a typed line hold them: digits in one word, Sunday 0, so "24" is Tuesday and
// Thursday. How such an event is kept is in weekdays.ts.
import { localeWeekStart } from "./locale";
import type { WeekStart } from "./model";

export const weekdayOf = (ts: number): number => new Date(ts).getDay();

/** The seven weekdays from the one this person's week starts on. */
export const weekFrom = (weekStart: WeekStart): number[] => Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7);
/** The weekdays in a draft's `on`, each once, as digits in order: "24" is Tuesday and Thursday. */
export const onOf = (days: Iterable<number>): string => [...new Set(days)].filter((d) => d >= 0 && d < 7).sort((a, b) => a - b).join("");
export const daysIn = (on: string): number[] => [...on].map(Number);

/** `on` once the event starts on another weekday: that one comes in place of the old one, unless the event is on it already. */
export function onMoved(on: string, from: number, to: number): string {
  const days = daysIn(on);
  return days.length < 2 ? "" : days.includes(to) ? on : onOf([...days.filter((d) => d !== from), to]);
}

const namer = (weekday: "short" | "long") => { const f = new Intl.DateTimeFormat(undefined, { weekday }); return (d: number) => f.format(new Date(2024, 0, 7 + d)); };
export const shortDay = namer("short");
export const longDay = namer("long");
/** "Tue and Thu", "Mon, Wed and Fri", in the order of the week. */
export function daysSaid(on: string, weekStart: WeekStart = localeWeekStart()): string {
  const names = weekFrom(weekStart).filter((d) => on.includes(String(d))).map(shortDay);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
/** "Every Tue and Thu", "Every 2 weeks on Tue and Thu". */
export const everySaid = (on: string, every: number, weekStart: WeekStart = localeWeekStart()): string => (every > 1 ? `Every ${every} weeks on ${daysSaid(on, weekStart)}` : `Every ${daysSaid(on, weekStart)}`);
