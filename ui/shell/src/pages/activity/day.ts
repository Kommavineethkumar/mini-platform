// One day of the activity log, on this computer's own clock (pure, unit tested): which days there are, where each begins and
// ends, and the clock itself as the host reads it. A day is written `2026-12-24`; days are stepped on the calendar, never by 24
// hours, since the day the clocks change has 23 or 25.
import { dateWords } from "../../state/dateWords";
import type { RangeKey } from "./logic";

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const two = (n: number) => String(n).padStart(2, "0");

/** A day as written, or undefined for anything that is not a day of the calendar. */
export function readDay(v: unknown, now = Date.now()): string | undefined {
  if (v === "today") return dayKey(now);
  if (v === "yesterday") return stepDay(dayKey(now), -1);
  const m = typeof v === "string" ? DAY.exec(v) : null;
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return dayKey(d.getTime()) === v ? (v as string) : undefined;
}
/** The day a moment is in. */
export function dayKey(ms: number): string { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; }
/** The moment a day, or an hour of it, begins. */
export function dayStart(day: string, hour = 0): number {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d, hour).getTime();
}
export function stepDay(day: string, by: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return dayKey(new Date(y, m - 1, d + by).getTime());
}
/** The day in `day:2026-12-24`, or nothing for the other ranges. */
export const dayOf = (range: string): string | undefined => (range.startsWith("day:") ? readDay(range.slice(4)) : undefined);

/** A time range as a link or a saved view writes it. */
export function readRange(v: unknown): RangeKey | undefined {
  if (v === "today" || v === "7d" || v === "30d" || v === "90d") return v;
  const day = typeof v === "string" ? dayOf(v) : undefined;
  return day ? `day:${day}` : undefined;
}

const long = dateWords({ weekday: "long", day: "numeric", month: "long" });
const longYear = dateWords({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
const short = dateWords({ weekday: "short", day: "numeric", month: "short" });
const plain = dateWords({ day: "numeric", month: "long", year: "numeric" });
/** "Thursday, 24 December", with the year when it is another one. */
export const dayTitle = (day: string, now = Date.now()): string => (day.slice(0, 4) === dayKey(now).slice(0, 4) ? long : longYear)(dayStart(day));
/** "Thu, 24 Dec", for the range picker. */
export const dayShort = (day: string): string => short(dayStart(day));
/** "3 December 2026", in a sentence. */
export const dayPlain = (ms: number): string => plain(ms);

const hourWords = dateWords({ hour: "numeric", minute: "2-digit" }, true);
/** An hour of a day in this computer's words: "9:00 AM" or "09:00". 24 is midnight again. */
export const hourName = (hour: number): string => hourWords(new Date(2026, 0, 1, hour % 24).getTime());

const minutesEast = (ms: number) => -new Date(ms).getTimezoneOffset();
/**
 * This computer's clock from `since` to `now`, as `GET /activity/stats?tz=` reads it: minutes east of UTC, then each change of
 * the clock ("60,1774746000000:120"). The host knows no time zones by name, and a summer hour left out would put an hour of
 * every day before the change in the wrong day.
 */
export function clockParam(since: number, now = Date.now()): string {
  const out = [String(minutesEast(since))];
  const step = 86_400_000;
  for (let from = since; from < now; from += step) {
    const to = Math.min(from + step, now), after = minutesEast(to);
    if (minutesEast(from) === after) continue;
    let lo = from, hi = to;
    while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (minutesEast(mid) === after) hi = mid; else lo = mid; }
    out.push(`${hi}:${after}`);
  }
  return out.join(",");
}
