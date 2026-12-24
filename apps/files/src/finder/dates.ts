// Find a file (Labs): days, weeks and months where the person is. Pure: the clock, the locale and the first day of the week are handed in.

export interface Clock {
  now: number;
  /** 1 for Monday to 7 for Sunday, as `Intl.Locale` says it. */
  firstDay: number;
  /** The person's own locale; left out, the device's. */
  locale?: string;
}
/** From the first moment up to, and not with, the second. Either end may be open. */
export interface Span { from?: number; to?: number }

export const midnight = (at: number, days = 0): number => { const d = new Date(at); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime(); };
/** The start of a day, or nothing when there is no such day (31 April). Months count from 1. */
export function dayAt(year: number, month: number, day: number): number | undefined {
  const d = new Date(year, month - 1, day);
  return year >= 1970 && year < 10_000 && d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day ? d.getTime() : undefined;
}
/** What a date field holds, "2026-03-04", as the start of that day. */
export const dayOfField = (value: string | undefined): number | undefined => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  return m ? dayAt(Number(m[1]), Number(m[2]), Number(m[3])) : undefined;
};

export type Unit = "day" | "week" | "month" | "year";
/** The whole day, week, month or year that is `back` before the one now is in. */
export function unitSpan(unit: Unit, back: number, clock: Clock): Span {
  const d = new Date(clock.now), y = d.getFullYear(), m = d.getMonth();
  if (unit === "year") return { from: new Date(y - back, 0, 1).getTime(), to: new Date(y - back + 1, 0, 1).getTime() };
  if (unit === "month") return { from: new Date(y, m - back, 1).getTime(), to: new Date(y, m - back + 1, 1).getTime() };
  if (unit === "day") return { from: midnight(clock.now, -back), to: midnight(clock.now, 1 - back) };
  const into = (((d.getDay() || 7) - clock.firstDay) + 7) % 7;
  return { from: midnight(clock.now, -into - 7 * back), to: midnight(clock.now, 7 - into - 7 * back) };
}
/** The start of the day that is `n` days, weeks, months or years before today. */
export function backFrom(clock: Clock, n: number, unit: Unit): number {
  const d = new Date(clock.now);
  if (unit === "day" || unit === "week") return midnight(clock.now, -n * (unit === "week" ? 7 : 1));
  // A month back from 31 March is the last of February, not the third of March.
  const month = d.getMonth() - (unit === "month" ? n : 12 * n), last = new Date(d.getFullYear(), month + 1, 0).getDate();
  return new Date(d.getFullYear(), month, Math.min(d.getDate(), last)).getTime();
}

/** The first day of the week where the person is. */
export function firstDayOf(locale: string | undefined): number {
  try {
    const l = new Intl.Locale(locale || new Intl.DateTimeFormat().resolvedOptions().locale) as Intl.Locale & { weekInfo?: { firstDay?: number }; getWeekInfo?: () => { firstDay?: number } };
    const day = (l.getWeekInfo?.() ?? l.weekInfo)?.firstDay;
    return typeof day === "number" && day >= 1 && day <= 7 ? day : 1;
  } catch { return 1; }
}

/** Which way round a date is written there, such as "dmy". */
export function dateOrder(locale: string | undefined): string {
  try {
    const parts = new Intl.DateTimeFormat(locale, { year: "numeric", month: "numeric", day: "numeric" }).formatToParts(new Date(2024, 10, 22));
    const order = parts.flatMap((p) => p.type === "year" ? "y" : p.type === "month" ? "m" : p.type === "day" ? "d" : []).join("");
    return order.length === 3 ? order : "dmy";
  } catch { return "dmy"; }
}

/** "4 Mar", with the year when it is not this one. */
export function shortDay(at: number, clock: Clock): string {
  const same = new Date(at).getFullYear() === new Date(clock.now).getFullYear();
  return new Date(at).toLocaleDateString(clock.locale, { day: "numeric", month: "short", ...(same ? {} : { year: "numeric" }) });
}
/** What a span covers, in dates: "21 Dec to 27 Dec", "Since 1 Dec", "Before 3 Mar 2025". */
export function spanWords({ from, to }: Span, clock: Clock): string {
  if (from === undefined) return to === undefined ? "" : `Before ${shortDay(to, clock)}`;
  if (to === undefined || to > clock.now) return `Since ${shortDay(from, clock)}`;
  const last = midnight(to - 1);
  return last <= from ? shortDay(from, clock) : `${shortDay(from, clock)} to ${shortDay(last, clock)}`;
}
export const inSpan = (at: number, { from, to }: Span): boolean => (from === undefined || at >= from) && (to === undefined || at < to);
