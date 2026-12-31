// "How full each day is" (Labs, `labsDayLoad`, off by default): how much of each weekday's working hours is covered by events
// this person hosts or is on, and one sentence about the week. Pure: WeekGrid.tsx draws it in the day heads of Week.
//
// It goes by what is on this schedule, the person's own Only me events, and theirs from other workspaces where those are shown,
// in the working day the Agenda and the other Labs use (8 AM to 6 PM, Monday to Friday, or the person's own hours). Overlapping
// events count once.
import { openStretches, takesTimeOf } from "./freeTime";
import { freeLeft, shortLength, workDay } from "./lengths";
import { MINUTE, addDays, startOfDay, type Occurrence, type Person, type Span } from "./model";
import { COMMON, workSpans, worksOn, type WorkHours } from "./workHours";

/** Up to this much booked, a day still ahead is "mostly free". */
const MOSTLY_FREE = 120 * MINUTE;
/** A day is named as the fullest only when it is this full, and this much fuller than the next. */
const FULL_ENOUGH = 180 * MINUTE;
const CLEARLY = 60 * MINUTE;
/** A half of a day is called open only when it holds this much working time. */
const HALF_LEAST = 120 * MINUTE;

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
export function dayLoads(occurrences: Occurrence[], days: number[], me: Person | null, now: number, hours: WorkHours = COMMON, /** Their times in other workspaces (otherPlaces.ts). */ also: readonly Span[] = []): DayLoad[] {
  const busy = [...mine(occurrences, me), ...also];
  const today = startOfDay(now);
  return days.filter((d) => worksOn(d, hours)).map((day) => {
    const of = workSpans(day, hours).reduce((n, s) => n + s.end - s.start, 0), booked = of - freeLeft(busy, day, day, hours);
    const amount = shortLength(booked);
    // An early or late event is in sight under these words, so "nothing" would be about something else than the day.
    const early = booked < MINUTE && busy.some((s) => s.start < addDays(day, 1) && s.end > day);
    const words = early ? "Working hours free" : booked < MINUTE ? "Nothing booked" : booked >= of ? "Fully booked" : booked <= MOSTLY_FREE && day >= today ? "Mostly free" : `${amount} booked`;
    return { day, booked, of, words, said: booked < MINUTE ? "nothing booked in working hours" : `${amount} of ${shortLength(of)} booked in working hours` };
  });
}

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "long" });

/**
 * "Tuesday is the fullest day; Thursday afternoon is open.", about today and the weekdays after it, or null when no day stands
 * out: a sentence every week would soon not be read.
 */
export function weekSaid(loads: DayLoad[], occurrences: Occurrence[], me: Person | null, now: number, hours: WorkHours = COMMON, also: readonly Span[] = []): string | null {
  const today = startOfDay(now);
  const [fullest, second] = loads.filter((l) => l.day >= today && workDay(l.day, hours).to > now).sort((a, b) => b.booked - a.booked);
  if (!fullest || !second || fullest.booked < FULL_ENOUGH || fullest.booked - second.booked < CLEARLY) return null;
  const busy = [...mine(occurrences, me), ...also];
  // The first whole day still open, else the first open afternoon, else the first open morning. Lunch does not make a day less open.
  const through: WorkHours = { ...hours, lunch: null };
  const open = (part: (day: number) => Span): number | undefined => loads.map((l) => l.day).find((day) => {
    const { start, end } = part(day);
    return day !== fullest.day && start >= now && end - start >= HALF_LEAST && openStretches(busy, day, start, false, through).some((s) => s.start === start && s.end >= end);
  });
  const noon = (day: number) => new Date(day).setHours(12, 0, 0, 0);
  const at = (day: number) => workDay(day, through);
  const whole = open((d) => ({ start: at(d).from, end: at(d).to }));
  const afternoon = open((d) => ({ start: Math.max(noon(d), at(d).from), end: at(d).to }));
  const morning = open((d) => ({ start: at(d).from, end: Math.min(noon(d), at(d).to) }));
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
