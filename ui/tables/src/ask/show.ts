// How a figure and a date are written in an answer: a number the way its own column writes them, a date in the order used where the person is.
import { sayDate } from "@mini/sdk/days";
import type { Column, Every, Period } from "../types";

export const DAY = 86_400_000;
export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** Weeks begin on Monday here: 0 is Monday, everywhere. */
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const SHORT = MONTH_NAMES.map((m) => m.slice(0, 3));

const CURRENCY = /\p{Sc}|\b[A-Z]{3}\b|^\s?(kr|zł|Rs\.?|lei|Ft|Kč)\s?$/u;
/** Money keeps its cents ("$1,204.50"); a plain number or "12 kg" does not grow a ".00". */
export const isMoney = (c: Column): boolean => c.kind === "number" && !c.look.percent && (!!c.look.prefix.trim() || CURRENCY.test(c.look.suffix));

const formats = new Map<string, Intl.NumberFormat>();
const format = (least: number, most: number, grouped: boolean, lakh = false): Intl.NumberFormat => {
  const name = `${least}/${most}/${grouped}/${lakh}`;
  let f = formats.get(name);
  if (!f) { f = new Intl.NumberFormat(lakh ? "en-IN" : "en-US", { minimumFractionDigits: least, maximumFractionDigits: most, useGrouping: grouped }); formats.set(name, f); }
  return f;
};

/** A plain count. */
export const showCount = (n: number): string => format(0, 0, true).format(n);

/** A number of a column's own kind. An average may need more digits than any one cell. */
export function showNumber(column: Column, value: number, average = false): string {
  const { prefix, suffix, decimals, usual = 0, percent, lakh } = column.look;
  const most = Math.min(Math.max(average ? Math.max(decimals, 2) : decimals, 0), 20);
  // "$12.5" is not how anyone writes an average price of whole dollars.
  const least = !isMoney(column) ? Math.min(usual, most) : average && !Number.isInteger(value) ? most : Math.min(decimals, most);
  // Years, ids and codes are never written "2,026".
  const text = format(least, most, column.adds || percent, lakh).format(Math.abs(value));
  return `${value < 0 && /[1-9]/.test(text) ? "−" : ""}${prefix}${text}${suffix}`;
}

/** A round number standing at the edge of a range, without the cents it does not have. */
export function showEdge(column: Column, value: number): string {
  const digits = Number.isInteger(value) ? 0 : isMoney(column) ? Math.max(column.look.decimals, 1) : 0;
  // Of 0.0000002 six digits leave nothing, and then every range is "0 to 0".
  const text = format(digits, Number(value.toFixed(6)) === value ? 6 : 20, column.adds || column.look.percent, column.look.lakh).format(Math.abs(value));
  return `${value < 0 ? "−" : ""}${column.look.prefix}${text}${column.look.suffix}`;
}

const dayText = (d: Date): string => sayDate(d.getUTCDate(), SHORT[d.getUTCMonth()] ?? "", d.getUTCFullYear());
const two = (n: number): string => String(n).padStart(2, "0");

/** "2 Mar 2026" ("Mar 2, 2026" where it is written so), or the step of time it is in: "Week of 2 Mar 2026", "Mar 2026", "Q1 2026", "2026". */
export function showDate(ms: number, every?: Every, timed?: boolean): string {
  if (!Number.isFinite(ms)) return "–";
  const d = new Date(every ? startOf(ms, every) : ms);
  if (Number.isNaN(d.getTime())) return "–";
  switch (every) {
    case "year": return String(d.getUTCFullYear());
    case "quarter": return `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${d.getUTCFullYear()}`;
    case "month": return `${SHORT[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    case "week": return `Week of ${dayText(d)}`;
    case "day": return dayText(d);
    case "weekday": return WEEKDAYS[weekdayOf(ms)];
    default: return timed ? `${dayText(d)}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}` : dayText(d);
  }
}

/** Which day of the week a moment is on, 0 for Monday. 1 Jan 1970 was a Thursday. */
export const weekdayOf = (ms: number): number => (((Math.floor(ms / DAY) + 3) % 7) + 7) % 7;

/** The whole year, quarter, month, week or day that a stretch of time is, if it is one. */
export function periodUnit({ from, to }: Period): Exclude<Every, "weekday"> | null {
  for (const every of ["year", "quarter", "month", "week", "day"] as const) if (startOf(from, every) === from && nextOf(from, every) - 1 === to) return every;
  return null;
}
/** A stretch of time by its shortest name: "Mar 2026", "Q1 2026", "2 Mar 2026", or else both its ends. */
export function showPeriod({ from, to }: Period): string {
  const every = periodUnit({ from, to });
  if (every) return showDate(from, every);
  const whole = from % DAY === 0 && (to + 1) % DAY === 0;
  return `${showDate(from, undefined, !whole)} to ${showDate(to, undefined, !whole)}`;
}

/** A part of a whole. Nothing that is there is ever "0%", and nothing short of everything "100%". */
export function showPart(part: number): string {
  if (part > 0 && part < 0.01) return "under 1%";
  if (part > 0.99 && part < 1) return "over 99%";
  return `${showCount(Math.round(part * 100))}%`;
}

/** The first moment of the day, week (from Monday), month, quarter or year a time is in. */
export function startOf(ms: number, every: Every): number {
  const day = Math.floor(ms / DAY);
  if (every === "day" || every === "weekday") return day * DAY;
  if (every === "week") return (day - weekdayOf(ms)) * DAY;
  const d = new Date(ms), y = d.getUTCFullYear(), m = d.getUTCMonth();
  return every === "month" ? monthStart(y, m) : every === "quarter" ? monthStart(y, m - (m % 3)) : monthStart(y, 0);
}
/** The first moment of the one after. `start` is itself such a first moment. */
export function nextOf(start: number, every: Every): number {
  if (every === "day" || every === "weekday") return start + DAY;
  if (every === "week") return start + 7 * DAY;
  const d = new Date(start);
  return monthStart(d.getUTCFullYear(), d.getUTCMonth() + (every === "month" ? 1 : every === "quarter" ? 3 : 12));
}
/** Date.UTC takes the years 0 to 99 for 1900 to 1999. */
export function monthStart(year: number, month: number, day = 1): number {
  const d = new Date(0);
  d.setUTCFullYear(year, month, day);
  return d.getTime();
}
