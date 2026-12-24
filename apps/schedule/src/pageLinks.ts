// Which events name a web page (`schedule.page.links.v1`), for the Browser's count of what links to the page in front: their
// join link and the addresses in their title and notes. Pure: the worker reads the rooms.
//
// An event is named once, by the next time it happens; one that is over by its last time, for a month. Events only the person
// can see are left out unless they let other readers have them (the same setting as `schedule.events.list.v1`): a busy block
// has no words and so no pages.
import { pageLinksCollector, pagesIn, type PageLinks } from "@mini/sdk/page-links";
import { dayWords } from "./eventsText";
import { LIMITS, addDays, expandEvents, isJoinLink, startOfDay, type Occurrence, type Stored } from "./model";
import { clean } from "./reminders";

/** How long an event that is over still counts, in days. */
export const PAST_DAYS = 30;
/** How far ahead the next time is looked for, nearest first, so an event of every day is not written out for years. */
const AHEAD_DAYS = [31, 731];

const byStart = (a: Occurrence, b: Occurrence): number => a.value.start - b.value.start;

/** The time of an event to name: the one on now or next, else its last in the past month; undefined when there is neither. */
function timeOf(s: Stored, now: number): Occurrence | undefined {
  const today = startOfDay(now);
  for (const days of AHEAD_DAYS) {
    const next = expandEvents([s], { start: now, end: addDays(today, days) }).sort(byStart)[0];
    if (next) return next;
  }
  return expandEvents([s], { start: addDays(today, -PAST_DAYS), end: now }).sort(byStart).at(-1);
}

/** `includePrivate`: whether events only the person can see may be named. `incomplete`: a room held more events than were read. */
export function eventPageLinks(events: Stored[], now: number, opts: { includePrivate: boolean; incomplete?: boolean }): PageLinks {
  const rows = events.flatMap((s) => {
    if (s.private && !opts.includePrivate) return [];
    const e = s.value;
    const pages = [...(isJoinLink(e.link) ? [e.link] : []), ...pagesIn(e.title), ...pagesIn(e.notes)];
    const at = pages.length ? timeOf(s, now) : undefined;
    return at ? [{ at, pages }] : [];
  });
  // What is still to come first, soonest first, then what is over, latest first.
  const over = (o: Occurrence) => o.value.end <= now;
  rows.sort((a, b) => Number(over(a.at)) - Number(over(b.at)) || (over(a.at) ? byStart(b.at, a.at) : byStart(a.at, b.at)));
  const found = pageLinksCollector();
  const seen = new Set<string>();
  for (const { at, pages } of rows) {
    // Two rooms (a team's and its old personal copy) can hold the same id, and it opens one event.
    if (seen.has(at.eventId)) continue;
    seen.add(at.eventId);
    found.add({ id: at.eventId, title: clean(at.value.title, LIMITS.title) || "An event", kind: "Event", sub: dayWords(at.day), open: { view: "main", params: { eventId: at.eventId, day: at.day } } }, pages);
  }
  return { ...found.answer(), ...(opts.incomplete ? { more: true } : {}) };
}
