// The day a cell or a field of another tool's file names. Only what is certain: "tomorrow" was written on another day, and
// "every Monday" is not a day, so those are kept as words. Pure.
import { parseDay } from "@mini/briefs/day";
import { dayString } from "./core";

export interface ReadDay { day: string; /** It also named a time, which a task does not keep. */ timed: boolean }
export interface DayRules { today: string; /** How 03/04/2026 is read. */ dayFirst: boolean; /** A time with a zone is a moment, so its day is the one here. Otherwise the day is as written. */ moments?: boolean }

const two = (n: number): string => String(n).padStart(2, "0");
function dayOf(y: number, m: number, d: number): string | null {
  const at = new Date(Date.UTC(y, m - 1, d));
  if (y < 1970 || y > 2100 || at.getUTCFullYear() !== y || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return null;
  return `${y}-${two(m)}-${two(d)}`;
}
const yearOf = (words: string): number => (words.length === 2 ? 2000 + Number(words) : Number(words));

const YEAR_FIRST = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?:[T ,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i;
const NUMBERS = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?:[ ,T]+(\d{1,2}:\d{2}.*))?$/;
const DAY_MONTH = /^(?:[a-z]{3,9}\.?,?\s+)?(\d{1,2})(?:st|nd|rd|th)?[\s/-]+([a-z]{3,9})\.?,?[\s/-]+(\d{4}|\d{2})(?:[\s,]+(\d{1,2}:\d{2}.*))?$/i;
const MONTH_DAY = /^(?:[a-z]{3,9}\.?,?\s+)?([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?:[\s,]+(\d{1,2}:\d{2}.*))?$/i;
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const monthOf = (word: string): number => MONTHS.findIndex((m) => m.startsWith(word.toLowerCase())) + 1;
const isMidnight = (time: string | undefined): boolean => !time || /^0?0:00(:00)?$/.test(time.trim()) || /^12:00(:00)?\s*am$/i.test(time.trim());

export function readDay(raw: string, r: DayRules): ReadDay | null {
  const s = raw.trim();
  if (!s || s.length > 80) return null;
  const y = YEAR_FIRST.exec(s);
  if (y) {
    const written = dayOf(Number(y[1]), Number(y[3]), Number(y[4]));
    const timed = y[5] !== undefined && !(Number(y[5]) === 0 && Number(y[6]) === 0);
    if (!written || !r.moments || !y[8]) return written ? { day: written, timed } : null;
    const at = new Date(s);
    return Number.isNaN(at.getTime()) ? { day: written, timed } : { day: dayString(at), timed };
  }
  const n = NUMBERS.exec(s);
  if (n) {
    const a = Number(n[1]), b = Number(n[3]), year = yearOf(n[4] ?? "");
    // Dots are written day first everywhere. When one of the two can only be a day, it is the day.
    const first = n[2] === "." || a > 12 || (b <= 12 && r.dayFirst);
    const day = first ? dayOf(year, b, a) : dayOf(year, a, b);
    return day ? { day, timed: !isMidnight(n[5]) } : null;
  }
  const d = DAY_MONTH.exec(s), m = d ? null : MONTH_DAY.exec(s);
  const month = monthOf(d?.[2] ?? m?.[1] ?? "-");
  if (month) {
    const day = dayOf(yearOf(d?.[3] ?? m?.[3] ?? ""), month, Number(d?.[1] ?? m?.[2]));
    return day ? { day, timed: !isMidnight(d?.[4] ?? m?.[4]) } : null;
  }
  // "5 Mar" with no year is the nearest one. A weekday or "tomorrow" has no digits, and what repeats is not one day.
  if (/\d/.test(s) && /[a-z]{3}/i.test(s) && !/^(every|each|daily|weekly|monthly|yearly|in|after)\b/i.test(s)) {
    const day = parseDay(s, r.today);
    if (day) return { day, timed: false };
  }
  return null;
}

/** Whether the dates of one column say which number is the day. `unclear` is one that fits both ways, when none settles it. */
export function dayOrder(cells: readonly string[]): { dayFirst: boolean | null; unclear: string | null } {
  let unclear: string | null = null, days = 0, months = 0;
  for (const cell of cells) {
    const n = NUMBERS.exec(cell.trim());
    if (!n || n[2] === ".") continue;
    const a = Number(n[1]), b = Number(n[3]);
    if (a > 12 && b <= 12) days++;
    else if (b > 12 && a <= 12) months++;
    else if (a !== b) unclear ??= cell.trim();
  }
  return days || months ? { dayFirst: days >= months, unclear: null } : { dayFirst: null, unclear };
}
