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

/** An open stretch, and the part of it one press would hold. `kept`: that part is time the team keeps free of meetings (kept.ts). */
export interface Stretch { open: Span; hold: Span; kept?: true }

/**
 * The stretches of the days starting at `days`, soonest first: in working hours, from now on, at least
 * `FOCUS_MIN` minutes once the start is on a quarter hour. `me` is null where every event is this person's (a local schedule).
 * `kept`: the times the team keeps free of meetings. A stretch with enough of one in it is held there.
 */
export function focusStretches(occurrences: Occurrence[], days: number[], me: Person | null, now: number, hours?: WorkHours, kept: readonly Span[] = [], /** What else takes the person's time: the way to an event and back. */ also: readonly Span[] = []): Stretch[] {
  const busy = [...occurrences.filter((o) => me === null || takesTimeOf(o, me, me)).map((o) => o.value), ...also];
  const today = startOfDay(now);
  return days.filter((d) => d >= today).flatMap((d) => openStretches(busy, d, Math.max(now, d), false, hours).flatMap((s) => {
    const start = quarterFrom(s.start);
    if (s.end - start < FOCUS_MIN * MINUTE) return [];
    const open = { start, end: s.end }, holdIn = (at: Span) => ({ start: at.start, end: Math.min(at.end, at.start + FOCUS_HOLD * MINUTE) });
    const quiet = kept.map((k) => ({ start: quarterFrom(Math.max(start, k.start)), end: Math.min(s.end, k.end) })).find((k) => k.end - k.start >= FOCUS_MIN * MINUTE);
    return [quiet ? { open, hold: holdIn(quiet), kept: true as const } : { open, hold: holdIn(open) }];
  }));
}

/** The one to offer first: on the day in view, else in the week, one in time kept free of meetings, else the longest. Of two as long, the sooner. */
export function bestStretch(all: Stretch[], preferDay: number | null): Stretch | undefined {
  const onDay = preferDay === null ? [] : all.filter((s) => s.open.start >= preferDay && s.open.start < addDays(preferDay, 1));
  const long = (s: Stretch) => s.open.end - s.open.start;
  const from = onDay.length ? onDay : all, quiet = from.filter((s) => s.kept);
  return (quiet.length ? quiet : from).reduce<Stretch | undefined>((best, s) => (!best || long(s) > long(best) ? s : best), undefined);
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
