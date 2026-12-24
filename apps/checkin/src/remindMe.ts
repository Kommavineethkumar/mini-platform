// A reminder to write today's check-in, for a person on their own: a timer of the host's that runs this app's worker at the time
// they chose, on the days they chose. In a shared project the check-in days have one of their own (dayReminder.ts). As there, the
// timer is there or it is not: its days and time are the only place the choice is kept.
import { type Cap, readReminder, REMIND, type RemindInput, reminderId } from "./dayReminder";
import { isTime, type Plan } from "./checkinDays";
import type { Context, Update } from "./core";
import { isTimeZone, wallClock, zonedInstant, zoneOffsetMinutes } from "./zone";

/** Whom it is for: in one's own workspace there is only one person. */
export const ME = "me";
export const OWN_WORDS = "Check-ins: time to check in for today. What did you finish, and what is next?";
const MIN = 60_000;

/** The timer: it keeps a fixed offset from UTC, so it is set again after each run and whenever the page opens, in case the clocks changed. */
export function ownEntry(p: Plan, now: number): { daily: string; days: number[]; tzOffsetMinutes: number } {
  const hh = Number(p.time.slice(0, 2)), mm = Number(p.time.slice(3)), at = nextAt(p, now), then = wallClock(at, p.zone), today = wallClock(now, p.zone);
  // On the night the clocks jump over the time it comes later on the clock, by the offset from before the jump.
  const offset = zoneOffsetMinutes(p.zone, at) - Math.max(0, (then.hh - hh) * 60 + then.mm - mm);
  // Before the clocks go back, the offset of the next time would ring once more today, an hour after today's. With today's offset it
  // rings an hour early on the next day, says nothing (dueNow) and is set right.
  const again = Date.UTC(today.y, today.m - 1, today.d, hh, mm) - offset * MIN;
  return { daily: p.time, days: p.days, tzOffsetMinutes: again > now && again !== at ? zoneOffsetMinutes(p.zone, now) : offset };
}
/** The next moment it is due. */
function nextAt(p: Plan, now: number): number {
  const w = wallClock(now, p.zone), hh = Number(p.time.slice(0, 2)), mm = Number(p.time.slice(3));
  for (let i = 0; i <= 7; i++) {
    const d = new Date(Date.UTC(w.y, w.m - 1, w.d + i));
    if (!p.days.includes(d.getUTCDay())) continue;
    const at = zonedInstant(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), hh, mm, p.zone);
    if (at > now) return at;
  }
  return now;
}
export const setOwn = (cap: Cap, c: Context, plan: Plan, now: number): Promise<unknown> =>
  cap("schedule", "set", { id: reminderId(c, ME), action: REMIND, input: { who: ME, zone: plan.zone } satisfies RemindInput, label: "Your check-in reminder", enabled: true, ...ownEntry(plan, now) });

/** What the timer that is set says, or null when there is none that can be read. */
export async function readOwn(cap: Cap, c: Context): Promise<{ plan: Plan; stale: (zone: string, now: number) => boolean } | null> {
  const t = await readReminder(cap, c, ME), time = t?.spec?.at, all = t?.spec?.days, zone = t?.input?.zone;
  const days = Array.isArray(all) && all.length ? [...new Set(all.map(Number))].filter(d => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b) : [0, 1, 2, 3, 4, 5, 6];
  if (!t || !isTime(time) || !isTimeZone(zone) || !days.length) return null;
  const plan = { days, time, zone };
  // Somewhere else, or after the clocks changed, the same time of day is another moment.
  return { plan, stale: (here, now) => here !== zone || t.tzOffsetMinutes !== ownEntry(plan, now).tzOffsetMinutes };
}

/** Whether a run at `now` has something to say: on a chosen day, from the time on until that day is over, while nothing was posted that day. */
export function dueNow(p: Plan, feed: readonly Pick<Update, "createdAt">[], now: number): boolean {
  const w = wallClock(now, p.zone), at = zonedInstant(w.y, w.m, w.d, Number(p.time.slice(0, 2)), Number(p.time.slice(3)), p.zone);
  // A minute early, as the host's clock may be read a moment before this one.
  if (!p.days.includes(new Date(Date.UTC(w.y, w.m - 1, w.d)).getUTCDay()) || now < at - MIN) return false;
  const from = zonedInstant(w.y, w.m, w.d, 0, 0, p.zone);
  return !feed.some(u => u.createdAt >= from && u.createdAt <= now);
}
