// The person's own working hours ("My working hours" in Schedule, Labs), as the apps that offer them their own time read them:
// one question to Schedule (`schedule.hours.read.v1`, answered to a few of Mini's own apps and to the person), and one way to
// read the answer. Nobody but the person is shown anything from it.
//
// No Schedule here, an older one, the switch off, no hours set, or no answer: then nothing is known, and an app goes on by the
// common hours (or the weekend where the person is) exactly as it does without this.

export const WORKING_HOURS = "schedule.hours.read.v1";

/** The stretches worked on a day, in minutes of its clock (1440 is midnight), with lunch between two of them. None on a day off. */
export interface WorkingDay { off: boolean; parts: { from: number; to: number }[] }
/** By `YYYY-MM-DD`. A day that is not in it is not known. */
export type WorkingDays = ReadonlyMap<string, WorkingDay>;
export const NO_WORKING_DAYS: WorkingDays = new Map();

const DAY = 1440, MOST_DAYS = 31, MOST_PARTS = 8;
const rec = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null && !Array.isArray(x) ? x as Record<string, unknown> : {});

/** A local `YYYY-MM-DDTHH:mm` in minutes of `day`; the midnight that ends it is the next day's first minute. */
function minuteOf(stamp: unknown, day: string): number | null {
  const m = typeof stamp === "string" ? /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(stamp) : null;
  if (!m?.[1]) return null;
  return m[1] === day ? Number(m[2]) * 60 + Number(m[3]) : m[1] > day && m[2] === "00" && m[3] === "00" ? DAY : null;
}

/** What Schedule answered, as far as it is the person's own and makes sense; the common hours it falls back to say nothing here. */
export function readWorkingDays(out: unknown): WorkingDays {
  const { own, days } = rec(out);
  if (own !== true || !Array.isArray(days)) return NO_WORKING_DAYS;
  const known = new Map<string, WorkingDay>();
  for (const x of days.slice(0, MOST_DAYS)) {
    const { day, off, hours } = rec(x);
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !Array.isArray(hours)) continue;
    const parts = hours.slice(0, MOST_PARTS).flatMap((h) => {
      const { start, end } = rec(h), from = minuteOf(start, day), to = minuteOf(end, day);
      return from !== null && to !== null && to > from ? [{ from, to }] : [];
    }).sort((a, b) => a.from - b.from);
    // A day with hours none of which can be read is not a day off.
    if (off === true || parts.length > 0) known.set(day, off === true ? { off: true, parts: [] } : { off: false, parts });
  }
  return known;
}
