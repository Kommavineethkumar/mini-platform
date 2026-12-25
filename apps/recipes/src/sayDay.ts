// A day said in words ("tomorrow", "next Friday", "4 January", "2027-01-04"), for what is typed in Mini's bar (typedFill.ts). Only
// the whole of the words, or a day at one end of them: anything else is no day. Pure: the clock is given.
import { DAY_NAMES, MONTH_NAMES } from "./calendar";
import { type Clock, dayField } from "./skip";

const DAY = 86_400_000;
const names = (list: readonly string[], least: number) => list.map((n) => n.toLowerCase()).map((n) => (n.length > least ? `${n.slice(0, least)}(?:${[...n.slice(least)].reduceRight((rest, c) => `${c}(?:${rest})?`, "")})?` : n));
const WEEKDAY = names(DAY_NAMES, 3).join("|"), MONTH = names(MONTH_NAMES, 3).join("|");
const SAID = new RegExp(`^(?:on |for |by )?(?:(today)|(tomorrow)|(yesterday)|in (\\d{1,3}) (day|week)s?|next week|(?:this |next )?(${WEEKDAY})|(\\d{4}-\\d{2}-\\d{2})|(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MONTH})|(${MONTH}) (\\d{1,2})(?:st|nd|rd|th)?)$`);

/** The day as a date field holds it, or null when the words are not exactly a day. A date without a year is the next one. */
export function sayDay(words: string, clock: Clock, now: number): string | null {
  const s = words.toLowerCase().replace(/[.,]/g, " ").replace(/\s+/g, " ").trim(), m = SAID.exec(s);
  if (!m) return null;
  const at = (days: number) => dayField(clock, now, days), today = at(0);
  if (m[1]) return today;
  if (m[2]) return at(1);
  if (m[3]) return at(-1);
  if (m[4]) return at(Number(m[4]) * (m[5] === "week" ? 7 : 1));
  if (m[6]) {
    const wanted = DAY_NAMES.findIndex((d) => d.toLowerCase().startsWith((m[6] ?? "").slice(0, 3))), is = new Date(`${today}T00:00:00Z`).getUTCDay();
    return at(((wanted - is + 6) % 7) + 1);
  }
  if (m[7]) return real(m[7]);
  const named = m[9] ?? m[10];
  if (!named) return at(7); // "next week"
  const month = MONTH_NAMES.findIndex((n) => n.toLowerCase().startsWith(named.slice(0, 3))), day = Number(m[8] ?? m[11]);
  const year = Number(today.slice(0, 4)), on = (y: number) => real(`${y}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
  const soon = on(year);
  return soon && soon >= today ? soon : on(year + 1);
}
const real = (field: string): string | null => { const t = Date.parse(`${field}T00:00:00Z`); return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== field ? null : field; };

/** The most words a day takes ("on 4th of January"). */
const MOST = 4;
/** A day at the end or the beginning of the words, and the words without it. Null when there is none, or nothing else is left. */
export function dayWithin(words: string, clock: Clock, now: number): { day: string; rest: string } | null {
  const parts = words.trim().split(/\s+/);
  for (let n = Math.min(MOST, parts.length - 1); n > 0; n--) {
    const end = sayDay(parts.slice(-n).join(" "), clock, now);
    if (end) return { day: end, rest: parts.slice(0, -n).join(" ") };
    const start = sayDay(parts.slice(0, n).join(" "), clock, now);
    if (start) return { day: start, rest: parts.slice(n).join(" ") };
  }
  return null;
}

/** Days from today, for a date field. */
export const daysTo = (field: string, clock: Clock, now: number): number => Math.round((Date.parse(field) - Date.parse(dayField(clock, now, 0))) / DAY);
