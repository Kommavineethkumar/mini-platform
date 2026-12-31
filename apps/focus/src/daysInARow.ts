// Days in a row with a finished block. Focus keeps the latest 200 blocks, which is a month for whoever does seven a day, so the run
// of days that the older ones made is kept beside them: its first and last day, and nothing of the blocks. Pure; the worker keeps it.
import { addDays, isDate } from "./repeating";

/** The `storage.kv` key, one run per workspace on this device. */
export const RUN_KEY = "focus.daysInARow";
/** The last days in a row, both included, that had a block which has made room since. */
export interface Run { from: string; to: string }

export function readRun(v: unknown): Run | null {
  const o = (typeof v === "object" && v !== null ? v : {}) as Partial<Run>;
  return isDate(o.from) && isDate(o.to) && o.from <= o.to ? { from: o.from, to: o.to } : null;
}

/** The run with the days of the blocks that make room now. A gap before one of them begins another run. */
export function withPast(run: Run | null, days: readonly string[]): Run | null {
  let r = run;
  for (const day of [...days].sort()) {
    if (!r || day > addDays(r.to, 1)) r = { from: day, to: day };
    else if (day > r.to) r = { from: r.from, to: day };
  }
  return r;
}

/** Days in a row up to `today`, or up to yesterday while today has none yet: by the blocks there are, then by `run` where it goes on from them. */
export function daysInARow(seen: ReadonlySet<string>, today: string, run: Run | null = null): number {
  const on = (day: string) => seen.has(day) || (!!run && day >= run.from && day <= run.to);
  let day = on(today) ? today : addDays(today, -1), n = 0;
  while (on(day)) { n++; day = addDays(day, -1); }
  return n;
}
