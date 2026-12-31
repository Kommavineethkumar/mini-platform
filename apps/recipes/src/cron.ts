// A custom schedule, written as cron ("0 9 * * 1-5"): what is wrong with it in words, and the minutes of a day it names. It reads the
// same as the host's own (crates/mini-host/src/schedule.rs), so what the sheet shows is what runs. Pure: no clock, no zone.

export interface Cron {
  /** Minutes from midnight, in order. */
  times: readonly number[];
  /** Does it run on that day at all? `wd`: 0 is Sunday. */
  on: (m: number, d: number, wd: number) => boolean;
  /** It runs at every hour, so its hours cannot be the wrong ones. */
  everyHour: boolean;
}

const PARTS = [
  { name: "minute", lo: 0, hi: 59 },
  { name: "hour", lo: 0, hi: 23 },
  { name: "day of the month", lo: 1, hi: 31 },
  { name: "month", lo: 1, hi: 12 },
  { name: "weekday", lo: 0, hi: 7 },
] as const;
const LONGEST = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** The numbers one part names, or null when it can't be read. */
function read(part: string, lo: number, hi: number): Set<number> | null {
  const out = new Set<number>();
  for (const one of part.split(",")) {
    const m = /^(?:\*|(\d{1,4})(?:-(\d{1,4}))?)(?:\/(\d{1,4}))?$/.exec(one);
    if (!m) return null;
    const step = m[3] === undefined ? 1 : Number(m[3]);
    const from = m[1] === undefined ? lo : Number(m[1]);
    const to = m[1] === undefined ? hi : m[2] !== undefined ? Number(m[2]) : step > 1 ? hi : from;
    if (step < 1 || from < lo || to > hi || from > to) return null;
    for (let n = from; n <= to; n += step) out.add(n);
  }
  return out;
}

/** The schedule, or what to put right in it. */
export function readCron(expr: unknown): Cron | string {
  const fields = typeof expr === "string" ? expr.trim().split(/\s+/).filter(Boolean) : [];
  if (fields.length !== 5) return "Cron needs five fields: minute hour day month weekday.";
  const sets: Set<number>[] = [];
  for (const [i, { name, lo, hi }] of PARTS.entries()) {
    const said = fields[i] ?? "", set = read(said, lo, hi);
    if (!set) return `“${said.slice(0, 20)}” can’t be used as the ${name}. Use ${lo} to ${hi}${i === 4 ? " (0 and 7 are Sunday)" : ""}, or * for every one.`;
    sets.push(set);
  }
  const [minutes, hours, dates, months, weekdays] = sets as [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>];
  if (weekdays.has(7)) weekdays.add(0);
  const anyDate = fields[2] === "*", anyWeekday = fields[4] === "*";
  if (anyWeekday && ![...months].some((m) => Math.min(...dates) <= (LONGEST[m - 1] ?? 31))) return "No month chosen here has that day, so it would never run.";
  const up = (s: Set<number>) => [...s].sort((a, b) => a - b);
  return {
    times: up(hours).flatMap((h) => up(minutes).map((min) => h * 60 + min)),
    // As cron has it: with both a date and a weekday, either one is enough.
    on: (m, d, wd) => months.has(m) && (anyDate ? weekdays.has(wd) : anyWeekday ? dates.has(d) : dates.has(d) || weekdays.has(wd)),
    everyHour: hours.size === 24,
  };
}

/**
 * The most runs in a day for which the host is given exact dates instead of the cron itself (core.ts `hostSchedule`). A few dates
 * then reach over some days, also when Mini is closed for a while; one that runs every few minutes would be through them in an hour.
 */
export const MOST_DATED = 6;
