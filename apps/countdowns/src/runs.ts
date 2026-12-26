// Something that is counted up from and starts again: days without smoking, since the last haircut, since the filter was changed. Every
// time it ran is kept, so that this one can be seen beside the others: which was the longest, and how long it is on average. Pure.
import { addDays, daysBetween, isDay, plural, workingDays } from "./days";

/** One time it ran: from its day to the day it started again. */
export interface Run { from: string; to: string; note?: string }
/** As many as are kept: the latest ones, and the longest of all. Their Undo has to stay under 8 KB, in any script. */
export const RUNS_MAX = 30, RUN_NOTE_MAX = 60;

type Counted = { date: string; weekdays?: boolean; runs?: Run[] };
export const lengthOf = (from: string, to: string, weekdays?: boolean): number => (weekdays ? workingDays(from, to) : Math.max(0, daysBetween(from, to)));

/** The times as they are kept, the first one first. Anything that is not one is left out. */
export function runsOf(v: unknown): Run[] {
  if (!Array.isArray(v)) return [];
  const all = v.flatMap((x): Run[] => {
    const { from, to, note } = (x ?? {}) as Record<string, unknown>, words = typeof note === "string" ? note.replace(/\s+/g, " ").trim().slice(0, RUN_NOTE_MAX).replace(/[\ud800-\udbff]$/, "").trim() : "";
    return isDay(from) && isDay(to) && from < to ? [{ from, to, ...(words ? { note: words } : {}) }] : [];
  }).sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  if (all.length <= RUNS_MAX) return all;
  const late = all.slice(all.length - RUNS_MAX), longest = all.reduce((top, r) => (daysBetween(r.from, r.to) > daysBetween(top.from, top.to) ? r : top));
  return late.includes(longest) ? late : [longest, ...late.slice(1)];
}

export interface Standing {
  /** How long this time is so far. */ now: number;
  /** The longest of the times before. */ best: number;
  /** Of the times before, rounded. */ average: number;
  /** How many times it ran, this one too. */ times: number;
  /** The day this time gets as long as the longest, while it is shorter. */ day?: string;
  /** How this one is beside the others, in a line. */ line: string;
}
/** Null while there is nothing to stand beside. */
export function standingOf(c: Counted, today: string): Standing | null {
  if (!c.runs?.length) return null;
  const all = c.runs.map((r) => lengthOf(r.from, r.to, c.weekdays)), now = lengthOf(c.date, today, c.weekdays), best = Math.max(...all), left = best - now, unit = c.weekdays ? "working day" : "day";
  return {
    now, best, average: Math.round(all.reduce((n, x) => n + x, 0) / all.length), times: all.length + 1,
    // Working days fall on other days each time, so no day is named for them.
    ...(left > 0 && !c.weekdays ? { day: addDays(c.date, best) } : {}),
    line: left > 0 ? `${plural(left, unit)} until your longest, ${plural(best, unit)}` : left === 0 ? `As long as your longest, ${plural(best, unit)}` : `Your longest so far, past ${plural(best, unit)}`,
  };
}
