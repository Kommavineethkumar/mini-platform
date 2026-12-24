// What the person already has on at the time a form says, and the next time that day with room for it. Said while the event is
// being made, so two things at once are a choice and not something found out later on the grid. Pure.
import { overlaps, takesTimeOf } from "./freeTime";
import { addDays, atMinute, expandEvents, rangeLabel, startOfDay, type Occurrence, type Person, type Span, type Stored } from "./model";

export interface SameTime {
  /** The events in the way, soonest first. */
  events: Occurrence[];
  /** The first time after them, still that day, that is as long and has nothing on it. */
  next: Span | null;
}

export interface Asking {
  stored: readonly Stored[];
  /** The stored event that is being changed: never in its own way. */
  except: string;
  me: Person;
  /** Everything on this schedule is the person's own. */
  allMine: boolean;
  span: Span;
  now: number;
  /** The person said they cannot come to it, so it takes no time of theirs. */
  declined: (o: Occurrence) => boolean;
}

/** The latest a time is offered: a day has room after ten in the evening, but nobody means that. */
const LATEST = 22 * 60;
const DAY_LONG = 24 * 60 * 60_000;

export function sameTime({ stored, except, me, allMine, span, now, declined }: Asking): SameTime {
  const none: SameTime = { events: [], next: null };
  // What fills whole days (a trip, a birthday) is not a time of its own, on either side.
  if (span.end <= now || span.end <= span.start || span.end - span.start >= DAY_LONG) return none;
  const day = startOfDay(span.start);
  const mine = expandEvents(stored.filter((s) => s.id !== except), { start: day, end: addDays(day, 2) })
    .filter((o) => o.value.end - o.value.start < DAY_LONG && (allMine || takesTimeOf(o, me, me)) && !declined(o))
    .sort((a, b) => a.value.start - b.value.start || a.value.end - b.value.end || (a.id < b.id ? -1 : 1));
  const events = mine.filter((o) => overlaps(o.value, span));
  if (events.length === 0) return none;
  const length = span.end - span.start, last = atMinute(day, LATEST);
  let start = span.start;
  // Past whatever is in the way, until nothing is.
  for (let i = 0; i <= mine.length; i++) {
    const ends = mine.filter((o) => overlaps(o.value, { start, end: start + length })).map((o) => o.value.end);
    if (ends.length === 0) break;
    start = Math.max(...ends);
  }
  return { events, next: start + length <= last && startOfDay(start) === day ? { start, end: start + length } : null };
}

/** "You also have “Lunch with Priya” then, 12:30 – 1:30 PM", and how many more. */
export function sameTimeSaid(events: readonly Occurrence[], hour12: boolean): string {
  const [first, ...more] = events;
  if (!first) return "";
  const rest = more.length === 0 ? "" : more.length === 1 ? ", and 1 more event" : `, and ${more.length} more events`;
  return `You also have “${first.value.title}” then, ${rangeLabel(first.value.start, first.value.end, hour12)}${rest}.`;
}
