// The person's next meetings, for a list they opened themselves in Board or Check-ins to put something on ("Bring up in a
// meeting…"), or in Board to link one to a task ("Link something…"): schedule.meetings.next.v1. Pure: the worker reads the events and passes them in.
//
// The list Chat and other apps read (schedule.events.list.v1) says only "busy" for an Only me event. This one says its title,
// because the person has to recognise their own meeting, so it is answered to Mini's own two apps that show such a list and
// to the person, and to nobody else. Titles, times and the keys Notes knows a meeting by. No people, no notes, no links.
import { samePerson, takesTimeOf } from "./freeTime";
import { DAY_MINUTES, LIMITS, MINUTE, addDays, expandEvents, startOfDay, type Occurrence, type Person, type Stored } from "./model";
import { clean } from "./reminders";
import { turnoutOf, type Said } from "./replies";

export const NEXT_MEETINGS_ACTION = "schedule.meetings.next.v1";
/** How many come back, and how many days ahead are looked through. */
export const MOST = 5;
export const DAYS_AHEAD = 28;

/** Mini's own apps with a "Bring up in a meeting…" list. */
const ASKERS: readonly string[] = ["dev.mini.teamboard", "dev.mini.checkin"];

/** One of those apps, or the person. Never another app, and never an assistant working for either. */
export const mayAskNext = (actor: { kind: string; appId?: string | undefined } | undefined, task?: string): boolean =>
  !task && (actor?.kind === "user" || (actor?.kind === "app" && ASKERS.includes(actor.appId ?? "")));

export interface NextMeeting {
  /** The meeting as Notes knows it (meetingNotes.ts `meetingId`): the event, with its day for one time of a series. */
  key: string;
  series?: string;
  title: string;
  start: number;
  end: number;
  /** Other people are on it. */
  others?: true;
  /** It is on the team's schedule, so it has an agenda everyone who can open it sees. */
  shared?: true;
}

export interface Known {
  /** Who the person is on the shared schedule here; null when that is not known. */
  me: Person | null;
  /** The events of the Only me room: the same id there and on the shared schedule is two events. */
  onlyMe: ReadonlySet<Stored>;
  /** What people answered on the shared schedule, by event. */
  replies?: ReadonlyMap<string, readonly Said[]> | undefined;
}

const withOthers = (o: Occurrence, me: Person | null): boolean =>
  o.private || !me ? o.value.attendees.length > 0 : [o.value.host, ...o.value.attendees].some((p) => !samePerson(p, me));

const ahead = (now: number) => ({ start: now, end: addDays(startOfDay(now), DAYS_AHEAD) });

/** The shared events that happen in those days: the ones whose answers matter here. */
export const sharedAhead = (events: readonly Stored[], now: number): string[] =>
  [...new Set(expandEvents(events.filter((s) => !s.private), ahead(now)).map((o) => o.eventId))];

/**
 * The next `MOST`: those with other people first, each part soonest first. A series counts once, with the next time it is
 * held. Left out: time set aside for a task or for focus, a day-long event with nobody else on it, and what the person said
 * they can't come to.
 */
export function nextMeetings(events: readonly Stored[], now: number, { me, onlyMe, replies }: Known): NextMeeting[] {
  const all = events.flatMap((s): NextMeeting[] => {
    if (s.value.about) return [];
    const next = expandEvents([s], ahead(now)).sort((a, b) => a.value.start - b.value.start).find((o) => {
      if (o.private || !me) return true;
      return takesTimeOf(o, me, me) && turnoutOf({ event: s.value, day: o.day, start: o.value.start, said: replies?.get(o.eventId) ?? [], me }).mine?.answer !== "no";
    });
    if (!next) return [];
    const others = withOthers(next, me), { start, end } = next.value;
    if (!others && (s.value.kind === "build" || end - start >= DAY_MINUTES * MINUTE)) return [];
    const event = `${onlyMe.has(s) ? "me:" : ""}${s.id}`;
    return [{
      ...(next.repeating ? { key: `${event}@${next.day}`, series: event } : { key: event }),
      title: clean(s.value.title, LIMITS.title) || "An event", start, end, ...(others ? { others: true as const } : {}), ...(s.private ? {} : { shared: true as const }),
    }];
  });
  return all.sort((a, b) => Number(!!b.others) - Number(!!a.others) || a.start - b.start || (a.key < b.key ? -1 : 1)).slice(0, MOST);
}
