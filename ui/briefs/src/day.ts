// The day some words name ("Fri 13 Mar", "tomorrow", "2026-03-05"), or none when it is not certain. Read by a pasted list in Board
// and by a conversation's brief.

const isDay = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s);
/** The day `n` days after `day` (`YYYY-MM-DD`), counted on the calendar, so daylight saving never shifts it. */
function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, (d ?? 1) + n)).toISOString().slice(0, 10);
}
/** The Monday on or before `day`. */
function weekStart(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const dow = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1)).getUTCDay(); // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** Which of `names` a word is, in full or cut to at least three letters ("Tue", "Tues", "Sept"); -1 for none. */
const nameIndex = (names: readonly string[], word: string): number => (word.length < 3 ? -1 : names.findIndex((n) => n.startsWith(word)));

function dayOf(y: number, m: number, d: number): string | null {
  const at = new Date(Date.UTC(y, m - 1, d));
  if (at.getUTCFullYear() !== y || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return null;
  return at.toISOString().slice(0, 10);
}
/** A day and month with no year: this year's, or next year's when that is more than half a year ago. */
function nearest(m: number, d: number, today: string): string | null {
  const y = Number(today.slice(0, 4));
  const here = dayOf(y, m, d);
  return here && here >= addDays(today, -182) ? here : dayOf(y + 1, m, d) ?? here;
}
function dated(m: number, d: number, year: string | undefined, today: string): string | null {
  if (!year) return nearest(m, d, today);
  return dayOf(year.length === 2 ? 2000 + Number(year) : Number(year), m, d);
}

/**
 * The day some words name, or null when they name none for certain: today, tomorrow, a weekday (the next one, today included),
 * "next Fri" (the one in the next week), 2026-03-05, 5 Mar, March 5th 2026, 13.3., 13/3. "5/3" is two days, so it is neither.
 */
export function parseDay(words: string, today: string): string | null {
  const s = words.toLowerCase().replace(/(\d)(?:st|nd|rd|th)\b/g, "$1").replace(/([a-z])\./g, "$1").replace(/,/g, " ").replace(/\s+/g, " ").trim();
  if (s === "today") return today;
  if (s === "tomorrow") return addDays(today, 1);
  if (isDay(s)) { const [y, m, d] = s.split("-").map(Number); return dayOf(y ?? 0, m ?? 0, d ?? 0); }
  const week = /^(?:(this|next) )?([a-z]+)$/.exec(s);
  const weekday = week ? nameIndex(WEEKDAYS, week[2] ?? "") : -1;
  if (weekday >= 0) {
    const day = addDays(weekStart(today), weekday);
    return week?.[1] === "next" || day < today ? addDays(day, 7) : day;
  }
  const lead = /^([a-z]+) (.*\d.*)$/.exec(s);
  if (lead?.[1] && lead[2] && nameIndex(WEEKDAYS, lead[1]) >= 0) return parseDay(lead[2], today);
  const dayFirst = /^(\d{1,2}) ([a-z]+)(?: (\d{4}))?$/.exec(s);
  if (dayFirst) { const m = nameIndex(MONTHS, dayFirst[2] ?? ""); return m < 0 ? null : dated(m + 1, Number(dayFirst[1]), dayFirst[3], today); }
  const monthFirst = /^([a-z]+) (\d{1,2})(?: (\d{4}))?$/.exec(s);
  if (monthFirst) { const m = nameIndex(MONTHS, monthFirst[1] ?? ""); return m < 0 ? null : dated(m + 1, Number(monthFirst[2]), monthFirst[3], today); }
  const dots = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}|\d{2})?)?$/.exec(s);
  if (dots) return dated(Number(dots[2]), Number(dots[1]), dots[3], today);
  const slashes = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?$/.exec(s);
  if (slashes) {
    const a = Number(slashes[1]), b = Number(slashes[2]);
    if (a > 12 || a === b) return dated(b, a, slashes[3], today);
    if (b > 12) return dated(a, b, slashes[3], today);
  }
  return null;
}
