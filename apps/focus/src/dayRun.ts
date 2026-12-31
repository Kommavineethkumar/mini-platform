// Days in a row past the blocks Focus still has. It keeps the latest 200, so somebody who finishes ten a day would never read more than
// about 20 days, and the number would go down on a busy day. What is remembered is the run of days the blocks let go last were on. Pure.

/** The `storage.kv` key. Two days as `YYYY-MM-DD`, and nothing of what was done on them. */
export const DAY_RUN_KEY = "focus.dayRun";
export interface DayRun { from: string; to: string }

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The number of a day, one more for each on the calendar, whatever the clocks do. */
const nth = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

export function parseDayRun(v: unknown): DayRun | null {
  const o = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
  return typeof o.from === "string" && typeof o.to === "string" && DAY.test(o.from) && DAY.test(o.to) && nth(o.from) <= nth(o.to) ? { from: o.from, to: o.to } : null;
}

/** The run once a block of `day` is let go: longer by that day, or begun anew after a day without one. */
export function withDay(run: DayRun | null, day: string): DayRun {
  if (!run || nth(day) > nth(run.to) + 1) return { from: day, to: day };
  return nth(day) > nth(run.to) ? { from: run.from, to: day } : run;
}

/** How many days in a row came before `first`, the day of the oldest block that is left. */
export const daysBefore = (run: DayRun | null, first: string): number => (run && nth(run.to) >= nth(first) - 1 ? Math.max(0, nth(first) - nth(run.from)) : 0);
