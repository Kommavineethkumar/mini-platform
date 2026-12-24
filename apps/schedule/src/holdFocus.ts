// "Hold focus time" (Labs, `labsHoldFocus`, off by default): the open stretches of a week that are long enough for deep work,
// and the block that holds one of them. Pure: HoldFocusLine.tsx draws the line above Week and Day and writes the block.
//
// A stretch is open when no event this person hosts or is on, and none of their Only me events, takes any of it. A held block
// is an ordinary Only me event with nobody else on it, like the River's planned blocks: it never leaves this device, nobody is
// told, and no event that is already there is touched.
import { openStretches, quarterFrom, takesTimeOf } from "./freeTime";
import { MINUTE, addDays, rangeLabel, startOfDay, type Occurrence, type Person, type ScheduleEvent, type Span } from "./model";
import type { WorkHours } from "./workHours";

/** Long enough for deep work, and the most one press holds (the block can be made longer in the grid like any event). */
export const FOCUS_MIN = 90;
export const FOCUS_HOLD = 120;
/** How many stretches the list offers. */
export const FOCUS_LISTED = 8;

export const FOCUS_TITLE = "Focus time";
export const FOCUS_NOTE = "Held from an open stretch in Schedule.";

/** An open stretch, and the part of it one press would hold. */
export interface Stretch { open: Span; hold: Span }

/**
 * The stretches of the days starting at `days`, soonest first: in working hours, from now on, at least
 * `FOCUS_MIN` minutes once the start is on a quarter hour. `me` is null where every event is this person's (a local schedule).
 */
export function focusStretches(occurrences: Occurrence[], days: number[], me: Person | null, now: number, hours?: WorkHours): Stretch[] {
  const busy = occurrences.filter((o) => me === null || takesTimeOf(o, me, me)).map((o) => o.value);
  const today = startOfDay(now);
  return days.filter((d) => d >= today).flatMap((d) => openStretches(busy, d, Math.max(now, d), false, hours).flatMap((s) => {
    const start = quarterFrom(s.start);
    if (s.end - start < FOCUS_MIN * MINUTE) return [];
    return [{ open: { start, end: s.end }, hold: { start, end: Math.min(s.end, start + FOCUS_HOLD * MINUTE) } }];
  }));
}

/** The one to offer first: the longest on the day in view, else the longest of the week. Of two as long, the sooner. */
export function bestStretch(all: Stretch[], preferDay: number | null): Stretch | undefined {
  const onDay = preferDay === null ? [] : all.filter((s) => s.open.start >= preferDay && s.open.start < addDays(preferDay, 1));
  const long = (s: Stretch) => s.open.end - s.open.start;
  return (onDay.length ? onDay : all).reduce<Stretch | undefined>((best, s) => (!best || long(s) > long(best) ? s : best), undefined);
}

/** The event a held stretch becomes. Schedule has no kind for focus: it is a build session, as the River's blocks are. */
export function focusBlock(me: Person, span: Span): ScheduleEvent {
  return { title: FOCUS_TITLE, kind: "build", start: span.start, end: span.end, host: me, attendees: [], notes: FOCUS_NOTE };
}

/** "3 open stretches of 90 minutes or more this week, around the events you are on." */
export function stretchesSaid(count: number, week: "this" | "shown"): string {
  const when = week === "this" ? "left this week" : "in the week shown";
  if (count === 0) return `No open stretch of ${FOCUS_MIN} minutes or more ${when}.`;
  return `${count} open ${count === 1 ? "stretch" : "stretches"} of ${FOCUS_MIN} minutes or more ${when}, around the events you are on.`;
}

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short" });
/** "Tue 1 – 3 PM". */
export const holdLabel = (s: Span, hour12: boolean): string => `${dayFmt.format(s.start)} ${rangeLabel(s.start, s.end, hour12)}`;
