// A one-time routine (schedule kind `once`, calendar.ts): it runs on its day and is off from then on, because it is done, not
// because someone paused it. It is switched off before its run starts, so a run that is cut short never comes a second time.
// One whose day went by without a run says so instead of waiting for nothing. Pure: worker.ts and the views do the rest.
import { type Routine, type ScheduleForm, effectiveZone, localParts, nextRuns, prevRun, validateSchedule, zonedParts } from "./core";
import { dayWords, missedOnce } from "./calendar";

type OnceRoutine = Pick<Routine, "schedule" | "tzOffsetMinutes">;

export const isOnce = (r: Pick<Routine, "schedule">): boolean => r.schedule.kind === "once";

/** Its day and time have gone by (whether it ran or not). */
export const onceOver = (r: OnceRoutine, now: number): boolean =>
  isOnce(r) && !validateSchedule(r.schedule) && nextRuns(r.schedule, r.tzOffsetMinutes, now, 1).length === 0;

/** The routine as it is kept once its run starts: off, and done. */
export function onceDone(r: Routine, at: number): Routine {
  const { pausedReason: _p, nextSlot: _n, skipUntil: _s, ...rest } = r;
  return { ...rest, enabled: false, ranOnce: at, updatedAt: at };
}

/** Why it is off when its day went by without a run: "Missed: Mini could not run it on Tuesday 5 January 2027 at 09:00." */
export function onceMissedWords(r: OnceRoutine, now: number): string {
  const at = prevRun(r.schedule, r.tzOffsetMinutes, now);
  if (at === undefined) return missedOnce("its day");
  const zone = effectiveZone(r.schedule);
  return missedOnce(`${dayWords(zone ? zonedParts(at, zone) : localParts(at, r.tzOffsetMinutes))} at ${r.schedule.at}`);
}

/** What the row says of a one-time routine that is done, beside its last run; undefined for any other. */
export const onceLine = (r: Pick<Routine, "schedule" | "enabled" | "ranOnce">): string | undefined =>
  isOnce(r) && !r.enabled && r.ranOnce !== undefined ? "It ran, so it is off now" : undefined;

/** Why a routine cannot be put on this schedule now; null when it can. Only a date can be over. */
export function overProblem(f: ScheduleForm, tz: number, now: number): string | null {
  return onceOver({ schedule: f, tzOffsetMinutes: tz }, now) ? "That time has passed. Choose a later one." : null;
}

/** The same for a sheet: a routine that is off may keep its old date, so its name can still be changed. */
export function sheetProblem(r: Routine | undefined, f: ScheduleForm, tz: number, now: number): string | null {
  const kept = !!r && !r.enabled && isOnce(r) && r.schedule.date === f.date && r.schedule.at === f.at;
  return validateSchedule(f) ?? (kept ? null : overProblem(f, tz, now));
}

/** Saved with a new date, a one-time routine that was over is on again: a new date is only chosen for it to run. */
const onAfterSave = (was: Routine | undefined, r: Routine, now: number): boolean =>
  !was || was.enabled || (onceOver(was, now) && !overProblem(r.schedule, r.tzOffsetMinutes, now));

/** A routine as its sheet saves it, put right for the one-time ones: on or off, done or not, and nothing left to skip. */
export function keepOnce(was: Routine | undefined, r: Routine, now: number): Routine {
  const { ranOnce: _r, skipUntil, ...rest } = r;
  const enabled = r.enabled || onAfterSave(was, r, now);
  return {
    ...rest, enabled,
    ...(!enabled && was?.ranOnce !== undefined ? { ranOnce: was.ranOnce } : {}),
    ...(skipUntil !== undefined && !isOnce(r) ? { skipUntil } : {}),
  };
}
