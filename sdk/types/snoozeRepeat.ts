// A snooze that repeats: the page comes back at the same time on the days of a rule, such as every weekday at 9:00. One reading of
// the rule for the Browser, its worker, the sidebar's picker and the host's check (crates/mini-host/src/sidebar.rs).
//
// A rule is a time on the wall, not a moment: "every weekday at 9:00" is 9:00 where the person is. After a trip, or when the clocks
// change, the next return moves with the clock on the wall. A time that a clock change skips comes an hour later that day.
import { WEEKDAYS, daysSaid, readDays } from "./reminderDays";

export interface SnoozeRepeat {
  /** `HH:MM`, 24-hour, in the person's own time. */
  at: string;
  /** Days of the week, 0 is Sunday. None: every day. */
  days?: number[];
  /** Once a month on this day (1 to 31); a shorter month uses its last day. Never beside `days`. */
  monthDay?: number;
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const pad = (n: number) => String(n).padStart(2, "0");

/** A rule as it is kept, or null for anything that is not one. */
export function readRepeat(v: unknown): SnoozeRepeat | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const { at, days, monthDay } = v as Record<string, unknown>;
  if (typeof at !== "string" || !TIME.test(at)) return null;
  const hasDays = days !== undefined && days !== null, hasMonth = monthDay !== undefined && monthDay !== null;
  if (hasMonth) return !hasDays && typeof monthDay === "number" && Number.isInteger(monthDay) && monthDay >= 1 && monthDay <= 31 ? { at, monthDay } : null;
  if (!hasDays) return { at };
  if (!Array.isArray(days) || !days.length || !days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) return null;
  const some = readDays(days);
  return some ? { at, days: some } : { at };
}

export const sameRepeat = (a: SnoozeRepeat | null | undefined, b: SnoozeRepeat | null | undefined): boolean =>
  a === b || (!!a && !!b && a.at === b.at && a.monthDay === b.monthDay && (a.days ?? []).join() === (b.days ?? []).join());

/** The calendar day of a moment where the person is: `2026-12-28`. */
export function dayOf(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** That day at that time where the person is now, or null when either is not one. */
export function momentOf(day: string, at: string): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day), t = TIME.exec(at);
  if (!d || !t) return null;
  const [y, m, date] = [Number(d[1]), Number(d[2]), Number(d[3])];
  // Midday, so that no clock change can move the day that is checked.
  const real = new Date(y, m - 1, date, 12);
  if (real.getMonth() !== m - 1 || real.getDate() !== date) return null;
  return new Date(y, m - 1, date, Number(t[1]), Number(t[2]), 0, 0).getTime();
}

/** The first time of the rule after `after`. However many were missed meanwhile, there is one next time. */
export function nextRepeat(r: SnoozeRepeat, after: number): number {
  const from = new Date(after), y = from.getFullYear(), m = from.getMonth();
  const [h = 0, min = 0] = r.at.split(":").map(Number);
  if (r.monthDay !== undefined) {
    for (let i = 0; ; i++) {
      const last = new Date(y, m + i + 1, 0).getDate();
      const t = new Date(y, m + i, Math.min(r.monthDay, last), h, min, 0, 0).getTime();
      if (t > after) return t;
    }
  }
  for (let i = 0; ; i++) {
    const day = from.getDate() + i;
    if (r.days?.length && !r.days.includes(new Date(y, m, day, 12).getDay())) continue;
    const t = new Date(y, m, day, h, min, 0, 0).getTime();
    if (t > after) return t;
  }
}

const clock = (at: string): string => {
  const [h = 0, m = 0] = at.split(":").map(Number);
  return new Date(2026, 0, 5, h, m).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
};

/** "every weekday at 9:00 AM", "every Thursday at 9:00 AM", "every month on day 24 at 9:00 AM". */
export const repeatSaid = (r: SnoozeRepeat): string =>
  `${r.monthDay !== undefined ? `every month on day ${r.monthDay}` : `every ${daysSaid(r.days)}`} at ${clock(r.at)}`;

export const isWeekdays = (days: readonly number[] | undefined): boolean => days?.join() === WEEKDAYS.join();

/** The latest day a page that waits for a change is given when the person names none: thirty days on, at 9:00 where they are. */
export function latestAhead(now: number): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 30, 9).getTime();
}
