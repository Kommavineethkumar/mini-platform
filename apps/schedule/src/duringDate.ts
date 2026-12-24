// A trip and the events on its days know of each other ("Dates from your apps", Labs): the event dialog says when the time being
// chosen falls on a trip or on something else with an hour of its own, and the menu on a trip lists the events on its days.
// Only drawn for the person: nothing of it is in the event, and nothing is asked of an app that was not picked. The menu also fills
// in an "Away" event for the others here, which says nothing of the trip and is there only once the person creates it. Pure.
import { LIMITS, MINUTE, addDays, dayFromKey, dayKey, daysBetween, rangeLabel, startOfDay, type Occurrence, type Span } from "./model";
import { daySaid } from "./dateTime";
import { newDraft, type Draft } from "./form";
import { isTimed, overlayApp, type OverlayItem } from "./overlays";
import { isWholeDays, wholeSpan } from "./wholeDays";

/** One that runs over several days, like a trip. A bill, a chore or a birthday takes no time, so it is no reason for a word. */
const runs = (i: OverlayItem): i is OverlayItem & { until: string } => i.source === "app" && !!i.until && i.until > i.day;
export const daysOf = (i: OverlayItem): Span | null => {
  const from = dayFromKey(i.day), to = runs(i) ? dayFromKey(i.until) : null;
  return from === null || to === null ? null : { start: from, end: addDays(to, 1) };
};

/**
 * "This is during Tuscany in Trips, until Sat, Feb 10." or "You have LH 1862 in Trips then, 9:40 – 11:10 AM.": what has an hour
 * of its own first, then the day it all happens on. Null when there is nothing. `own`: what the event is itself for, by title.
 */
export function duringSaid(at: Span, items: readonly OverlayItem[], hour12: boolean, own?: string): string | null {
  const others = items.filter((i) => i.source === "app" && i.title !== own);
  const then = others.filter(isTimed).filter((i) => i.start < at.end && at.start < i.end);
  const from = dayKey(at.start), to = dayKey(Math.max(at.start, at.end - MINUTE));
  const on = others.filter(runs).filter((i) => i.day <= to && from <= i.until);
  const [first, ...rest] = then, [trip, ...trips] = on, more = (n: number) => (n ? `, and ${n} more` : "");
  const said: string[] = [];
  if (first) said.push(`You have ${first.title} in ${overlayApp(first)} then, ${rangeLabel(first.start, first.end, hour12)}${more(rest.length)}.`);
  if (trip) {
    const which = `${trip.title} in ${overlayApp(trip)}`;
    said.push(from === trip.until ? `This is on the last day of ${which}${more(trips.length)}.` : `This is during ${which}, until ${daySaid(trip.until)}${more(trips.length)}.`);
  }
  return said.join(" ") || null;
}

export const SHOWN = 3;
/** The person's events on the days of a trip that are still to come, each repeating one once, and how many are left out. */
export function eventsDuring(item: OverlayItem, find: (span: Span) => readonly Occurrence[], now: number): { shown: Occurrence[]; more: number } {
  const span = daysOf(item);
  if (!span || span.end <= now) return { shown: [], more: 0 };
  const seen = new Set<string>(), all = find({ start: Math.max(span.start, now), end: span.end }).filter((o) => {
    const key = `${o.private}${o.eventId}`;
    return o.value.end > now && !seen.has(key) && !!seen.add(key);
  }).sort((a, b) => a.value.start - b.value.start);
  // One over the limit is shown as itself: "1 more" would take the same room.
  const n = all.length === SHOWN + 1 ? all.length : SHOWN;
  return { shown: all.slice(0, n), more: Math.max(0, all.length - n) };
}

/**
 * The "Away" event for the days of a trip that are left, for a schedule others see: the form, filled in. It names neither the trip
 * nor where it goes. Null when the trip is over, is longer than an event may be, or one of `mine` already covers those days.
 */
export function awayDraft(item: OverlayItem, mine: readonly Span[], now: number): Draft | null {
  const span = daysOf(item);
  if (!span || span.end <= now) return null;
  const first = Math.max(span.start, startOfDay(now)), last = addDays(span.end, -1);
  if (daysBetween(first, last) >= LIMITS.maxDays || mine.some((e) => isWholeDays(e) && e.start <= first && e.end >= span.end)) return null;
  return { ...newDraft(now, wholeSpan(first, last), "everyone"), title: "Away", lastDay: dayKey(last) };
}
