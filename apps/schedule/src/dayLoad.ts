// "How full each day is" (Labs, `labsDayLoad`, off by default): how much of each working day is covered by events
// this person hosts or is on, and one sentence about the week. Pure: WeekGrid.tsx draws it in the day heads of Week.
//
// It goes by what is on this schedule and the person's own Only me events, in the person's working hours
// (workHours.ts), like the Agenda and the other Labs. Overlapping events count once.
import { openStretches, takesTimeOf } from "./freeTime";
import { freeLeft, shortLength } from "./lengths";
import { MINUTE, addDays, startOfDay, type Occurrence, type Person, type Span } from "./model";
import { workLength, workSpans, worksOn, type WorkHours } from "./workHours";

/** Up to this part of it booked, a day still ahead is "mostly free": two hours of ten. */
const MOSTLY_FREE = 1 / 5;
/** A day is named as the fullest only when it is this full, and this much fuller than the next. */
const FULL_ENOUGH = 180 * MINUTE;
const CLEARLY = 60 * MINUTE;

export interface DayLoad {
  /** Start of the day. */
  day: number;
  booked: number;
  /** Length of the working day. */
  of: number;
  /** A few words for the day head, and the same in full for a screen reader. */
  words: string;
  said: string;
}

/** This person's own stretches of time. `me` is null where every event is theirs (a local schedule). */
const mine = (occurrences: Occurrence[], me: Person | null): Span[] =>
  occurrences.filter((o) => me === null || takesTimeOf(o, me, me)).map((o) => o.value);

/** One entry per working day of `days`; a day off has no working hours, so none for it. */
export function dayLoads(occurrences: Occurrence[], days: number[], me: Person | null, now: number, hours: WorkHours): DayLoad[] {
  const busy = mine(occurrences, me);
  const today = startOfDay(now);
  return days.filter((d) => worksOn(hours, d)).map((day) => {
    const of = workLength(hours, day), booked = of - freeLeft(busy, day, day, hours);
    const amount = shortLength(booked);
    const words = booked < MINUTE ? "Nothing booked" : booked >= of ? "Fully booked" : booked <= of * MOSTLY_FREE && day >= today ? "Mostly free" : `${amount} booked`;
    return { day, booked, of, words, said: booked < MINUTE ? "nothing booked in working hours" : `${amount} of ${shortLength(of)} booked in working hours` };
  });
}

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "long" });

/**
 * "Tuesday is the fullest day; Thursday afternoon is open.", about today and the working days after it, or null when no day stands
 * out: a sentence every week would soon not be read.
 */
export function weekSaid(loads: DayLoad[], occurrences: Occurrence[], me: Person | null, now: number, hours: WorkHours): string | null {
  const today = startOfDay(now);
  const [fullest, second] = loads.filter((l) => l.day >= today && workSpans(hours, l.day).some((s) => s.end > now)).sort((a, b) => b.booked - a.booked);
  if (!fullest || !second || fullest.booked < FULL_ENOUGH || fullest.booked - second.booked < CLEARLY) return null;
  const busy = mine(occurrences, me);
  // The first whole day still open, else the first open afternoon, else the first open morning.
  const noon = (day: number) => new Date(day).setHours(12, 0, 0, 0);
  /** The first day whose working time between two instants is all ahead and all open; one with no working time then is not it. */
  const open = (between: (day: number) => Span): number | undefined => loads.map((l) => l.day).find((day) => {
    const { start, end } = between(day);
    const parts = workSpans(hours, day).map((s) => ({ start: Math.max(s.start, start), end: Math.min(s.end, end) })).filter((s) => s.end > s.start);
    const stretches = openStretches(busy, day, day, hours);
    return day !== fullest.day && parts.length > 0 && parts.every((p) => p.start >= now && stretches.some((s) => s.start <= p.start && s.end >= p.end));
  });
  const whole = open((d) => ({ start: d, end: addDays(d, 1) }));
  const afternoon = open((d) => ({ start: noon(d), end: addDays(d, 1) }));
  const morning = open((d) => ({ start: d, end: noon(d) }));
  const name = (day: number, half?: string): string => {
    if (day === today) return half ? `this ${half}` : "today";
    const word = day === addDays(today, 1) ? "tomorrow" : dayFmt.format(day);
    return half ? `${word} ${half}` : word;
  };
  const free = whole !== undefined ? name(whole) : afternoon !== undefined ? name(afternoon, "afternoon") : morning !== undefined ? name(morning, "morning") : null;
  // A day already behind may have been as full, and its bar is in sight.
  const left = loads.some((l) => l.day < fullest.day && l.booked >= fullest.booked) ? " left" : "";
  const first = `${fullest.day === today ? "Today" : dayFmt.format(fullest.day)} is the fullest day${left}`;
  return free === null ? `${first}.` : `${first}; ${free} is open.`;
}
