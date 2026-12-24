// Stream's days: entries grouped by the local calendar day they were written, oldest day first, with a heading a person reads
// at a glance (Today, Yesterday, a weekday this week, else the date) and each entry's time of day.

/** The local calendar day of a time, as `YYYY-MM-DD`. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const startOfDay = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
/** Whole calendar days from `then` to `now` (DST safe: counts dates, not 24 hour spans). */
export function daysBetween(then: number, now: number): number {
  return Math.round((startOfDay(now) - startOfDay(then)) / 86_400_000);
}

/** The heading over a day: Today, Yesterday, the weekday within the last week, else the date (with the year when not this year). */
export function dayLabel(ms: number, now = Date.now(), locale?: string): string {
  const ago = daysBetween(ms, now);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  const d = new Date(ms);
  if (ago > 1 && ago < 7) return d.toLocaleDateString(locale, { weekday: "long" });
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "long", ...(sameYear ? {} : { year: "numeric" }) });
}

/** The time on an entry's right, in the person's own clock (12 or 24 hour, from the locale). */
export const timeLabel = (ms: number, locale?: string): string => new Date(ms).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });

/** When something was written, to follow "you wrote": "today at 9:00 AM", "on Monday at 9:00 AM", "on Tue, 3 November at …". */
export function writtenWhen(ms: number, now = Date.now(), locale?: string): string {
  const day = dayLabel(ms, now, locale);
  const time = timeLabel(ms, locale);
  return day === "Today" || day === "Yesterday" ? `${day.toLowerCase()} at ${time}` : `on ${day} at ${time}`;
}

export interface Day<T> {
  key: string;
  label: string;
  entries: T[];
}

/** Entries (already oldest first) as days, oldest day first. An entry out of order still lands in its own day. */
export function groupByDay<T extends { createdAt: number }>(entries: readonly T[], now = Date.now(), locale?: string): Day<T>[] {
  const days = new Map<string, Day<T>>();
  for (const e of entries) {
    const key = dayKey(e.createdAt);
    const day = days.get(key) ?? { key, label: dayLabel(e.createdAt, now, locale), entries: [] };
    days.set(key, day);
    day.entries.push(e);
  }
  return [...days.values()].sort((a, b) => a.key.localeCompare(b.key));
}
