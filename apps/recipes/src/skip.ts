// "Skip runs": a routine that should not run next time, for a week, or until a date, and then goes on by itself, so nobody
// has to remember to resume it after a holiday. The person's choice is one time kept on the routine (`skipUntil`): a scheduled
// run due before it is skipped (worker.ts), and the one due at or after it runs. The host's schedule is not touched, so an
// interval keeps its rhythm and nothing needs putting back. Run now and events are the person's or an app's own, and still run.
// Pure: no DOM, no storage.
import { type Routine, type ScheduleForm, localParts, nextRuns, runsFrom, validZone, wallToInstant, zonedParts } from "./core";

export type SkipRoutine = Pick<Routine, "enabled" | "schedule" | "tzOffsetMinutes" | "skipUntil"> & Partial<Pick<Routine, "endsAt">> & { host?: { nextAt?: number | null }; /** All routines are paused (pauseAll.ts). */ held?: { until?: number } };

/** This device's clock, for the days the person chooses by: its zone when it can tell, else its offset. */
export interface Clock { zone?: string; tz: number }

/** Until when the routine's runs are being skipped, or undefined when they are not. */
export function skipping(r: Pick<Routine, "enabled" | "skipUntil">, now: number): number | undefined {
  return r.enabled && typeof r.skipUntil === "number" && r.skipUntil > now ? r.skipUntil : undefined;
}

/** Is a routine that was to run until a moment past it? */
export const ended = (r: Pick<Routine, "endsAt">, now: number): boolean => r.endsAt !== undefined && now >= r.endsAt;
/** A routine that is turned on by hand after its end is one like any other. */
export function withoutEnd<R extends Pick<Routine, "endsAt" | "cover">>(r: R): R {
  const { endsAt: _e, cover: _c, ...rest } = r;
  return rest as R;
}

const MINUTE = 60_000;
const stepOf = (f: ScheduleForm): number | undefined =>
  f.kind === "minutes" ? Number(f.every) * MINUTE : f.kind === "hours" ? Number(f.every) * 60 * MINUTE : undefined;
const known = (at: number | null | undefined): number | undefined => (typeof at === "number" && Number.isFinite(at) ? at : undefined);

/**
 * The first run at or after `from`. An interval is counted on from the host's own next run, which is where its rhythm is.
 * Undefined when it cannot be told: a custom schedule beyond the host's next run, or no next run known.
 */
export function runAt(r: SkipRoutine, from: number, now: number): number | undefined {
  if (r.schedule.kind === "event") return undefined; // the host's next look at Schedule is not a run
  const host = known(r.host?.nextAt);
  if (host !== undefined && host >= from) return host;
  const step = stepOf(r.schedule);
  if (step !== undefined) return host === undefined || !(step > 0) ? undefined : host + Math.ceil((from - host) / step) * step;
  return nextRuns(r.schedule, r.tzOffsetMinutes, runsFrom({ skipUntil: from }, now), 1)[0];
}

/** When the routine runs next, past what is being skipped and a pause of all routines; undefined when it is not known. */
export function nextRunOf(r: SkipRoutine, now: number): number | undefined {
  const next = plannedRun(r, now);
  return next !== undefined && r.endsAt !== undefined && next >= r.endsAt ? undefined : next;
}
function plannedRun(r: SkipRoutine, now: number): number | undefined {
  if (r.held && r.enabled && (r.held.until === undefined || r.held.until > now)) {
    return r.held.until === undefined ? undefined : runAt(r, Math.max(r.held.until, r.skipUntil ?? 0), now);
  }
  // Its one date over, the host still wakes a one-time routine now and then, which is no run.
  if (r.schedule.kind === "once") return nextRuns(r.schedule, r.tzOffsetMinutes, now, 1)[0];
  if (r.schedule.kind === "event") return undefined; // nobody knows when something will happen
  const until = skipping(r, now);
  return until === undefined ? known(r.host?.nextAt) : runAt(r, until, now);
}

/** Midnight at the start of the day `days` from today, on this device's clock. */
export function dayStart(c: Clock, now: number, days: number): number {
  const p = validZone(c.zone) ? zonedParts(now, c.zone) : localParts(now, c.tz);
  return startOf(c, p.y, p.m, p.d + days);
}

function startOf(c: Clock, y: number, m: number, d: number): number {
  const t = new Date(Date.UTC(y, m - 1, d));
  const [yy, mm, dd] = [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
  return validZone(c.zone) ? wallToInstant(c.zone, yy, mm, dd, 0, 0) : Date.UTC(yy, mm - 1, dd) - c.tz * MINUTE;
}

/** `2027-01-04` as a date field holds it, for the day `days` from today. */
export function dayField(c: Clock, now: number, days: number): string {
  const p = validZone(c.zone) ? zonedParts(now, c.zone) : localParts(now, c.tz);
  return new Date(Date.UTC(p.y, p.m - 1, p.d + days)).toISOString().slice(0, 10);
}

/** The furthest day that can be chosen: a slip in the year field should not switch a routine off for good. */
export const SKIP_MAX_DAYS = 366;

/** The start of the day in a date field, or why it cannot be used. */
export function dateUntil(c: Clock, now: number, field: string): number | string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(field);
  if (!m) return "Choose the day it runs again from.";
  const at = startOf(c, Number(m[1]), Number(m[2]), Number(m[3]));
  if (at < dayStart(c, now, 1)) return "Choose tomorrow or a later day.";
  if (at > dayStart(c, now, SKIP_MAX_DAYS)) return "Choose a day within a year.";
  return at;
}

export type SkipId = "next" | "today" | "week" | "date";
export interface SkipChoice { id: Exclude<SkipId, "date">; until: number; /** When it runs again; absent when it cannot be told. */ back?: number }

/**
 * What to offer for a routine whose next run is known: that one run, the rest of today, a week. A choice that comes back at
 * the same run as the one before it is left out, so a weekly routine is not offered three names for one thing.
 */
export function skipChoices(r: SkipRoutine, c: Clock, now: number): SkipChoice[] {
  const next = known(r.host?.nextAt);
  if (!r.enabled || r.schedule.kind === "event" || next === undefined || next <= now) return [];
  const out: SkipChoice[] = [];
  const offer = (id: SkipChoice["id"], until: number) => {
    const back = runAt(r, until, now);
    const last = out[out.length - 1];
    if (until <= next || (last && back !== undefined && back === last.back)) return;
    out.push({ id, until, ...(back !== undefined ? { back } : {}) });
  };
  offer("next", next + 1);
  offer("today", dayStart(c, now, 1));
  offer("week", dayStart(c, now, 7));
  return out;
}
