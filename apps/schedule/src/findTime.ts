// "Find a time" (Labs, `labsFindTime`, off by default): the next times when nobody on an event is busy, and who is busy at the
// time chosen now. Pure: FindTimeView.tsx draws it in the event dialog.
//
// It goes by what this schedule holds: its events, this person's own Only me events, and the busy times other people share
// (busy.ts). Other calendars are not visible to it, and the dialog says so. An Only me event makes only this person busy and
// its title is never handed out from here.
import { awaySpans, type Away } from "./away";
import { busyCaveats, busyOf, sharersSaid, type SharedBusy } from "./busy";
import { keptSpans, type KeptTime } from "./kept";
import { dayLabel, overlaps, samePerson, spacedTimes, takesTimeOf } from "./freeTime";
import { addDays, dayKey, rangeLabel, startOfDay, type Occurrence, type Person, type ScheduleEvent, type Span, type Stored } from "./model";
import { COMMON, workSpans, type WorkHours } from "./workHours";

/** How many times are offered at once, and how many days ahead they are looked for. */
export const SLOTS = 4;
export const LOOK_DAYS = 28;

/** Everyone whose time an event takes. */
export const peopleOn = (e: Pick<ScheduleEvent, "host" | "attendees">): Person[] => [e.host, ...e.attendees];

/** Whether an event of this length can fit in a working day at all: in the week from this day on, without a break for lunch. */
export function fitsWorkDay(length: number, dayStart: number, hours: WorkHours = COMMON): boolean {
  return [0, 1, 2, 3, 4, 5, 6].some((i) => workSpans(addDays(dayStart, i), hours).some((s) => length <= s.end - s.start));
}

/**
 * The next times of `length` in working hours when nobody in `people` is busy, from the day starting at `fromDay` and never
 * before `now`. The hours are those of the person who looks (`hours`): what the others work is not known here. A day gives at most two, one before noon and one from noon on, so that four choices are not four neighbours.
 */
export function timesThatSuit(o: { occurrences: Occurrence[]; shared?: readonly SharedBusy[]; /** What takes this person's time in other workspaces. */ also?: readonly Span[]; away?: readonly Away[]; /** Times kept free of meetings. */ kept?: readonly KeptTime[]; /** When it is night for somebody on it (otherClocks.ts). */ nights?: readonly Span[]; people: Person[]; me: Person; length: number; fromDay: number; now: number; hours?: WorkHours | undefined }): Span[] {
  const busy: Span[] = [
    ...o.occurrences.filter((x) => o.people.some((p) => takesTimeOf(x, p, o.me))).map((x) => x.value),
    ...busyOf(o.shared ?? [], o.people).flatMap((b) => b.spans),
    ...(o.people.some((p) => samePerson(p, o.me)) ? o.also ?? [] : []),
    ...awaySpans(o.away ?? [], o.people),
    ...(o.nights ?? []),
    ...keptSpans(o.kept ?? [], { start: startOfDay(o.fromDay), end: addDays(startOfDay(o.fromDay), LOOK_DAYS) }),
  ];
  return spacedTimes({ busy, length: o.length, from: startOfDay(o.fromDay), now: o.now, days: LOOK_DAYS, most: SLOTS, hours: o.hours });
}

/**
 * Someone on the event is taken at the chosen time. `title` is null for an Only me event of this person's: its title stays
 * with it. `shared`: by the busy times they share, which say nothing more. `away`: they said that they are away that day.
 * `kept`: nobody is, but the team keeps that time free of meetings.
 */
export interface Clash { people: Person[]; title: string | null; shared?: true; away?: true; kept?: true }

/** Who is busy during `span`: one entry per event in the way, soonest first, then one for whoever else shares that they are busy. */
export function clashesAt(occurrences: Occurrence[], people: Person[], me: Person, span: Span, shared: readonly SharedBusy[] = []): Clash[] {
  const events = occurrences
    .filter((x) => overlaps(x.value, span))
    .sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : 1))
    .map((x) => ({ people: people.filter((p) => takesTimeOf(x, p, me)), title: x.private ? null : x.value.title }))
    .filter((c) => c.people.length > 0);
  const rest = people.filter((p) => !events.some((c) => c.people.includes(p)) && busyOf(shared, [p]).some((b) => b.spans.some((s) => overlaps(s, span))));
  return rest.length > 0 ? [...events, { people: rest, title: null, shared: true }] : events;
}

/** "Asha", "Asha and Ben", "Asha, Ben and 3 others" (or with "or"). */
function someNames(names: string[], word: "and" | "or" = "and", most = 3): string {
  const shown = names.length <= most ? names : [...names.slice(0, most - 1), `${names.length - most + 1} others`];
  return shown.length <= 1 ? shown.join("") : `${shown.slice(0, -1).join(", ")} ${word} ${shown[shown.length - 1]}`;
}

/** "Asha is busy then: Design review", "You are busy then, with an Only me event", "Asha is busy then". */
export function clashSaid(c: Clash, me: Person): string {
  if (c.kept) return `This is kept free of meetings here${c.title ? `: ${c.title}` : ""}`;
  const others = c.people.filter((p) => !samePerson(p, me)).map((p) => p.name);
  const mine = others.length < c.people.length;
  const who = someNames(mine ? ["You", ...others] : others);
  const are = mine || others.length > 1 ? "are" : "is";
  if (c.away) return `${who} ${are} away then`;
  if (c.shared) return `${who} ${are} busy then`;
  return c.title === null ? `${who} ${are} busy then, with an Only me event` : `${who} ${are} busy then: ${c.title}`;
}

/** People no event here names at all, and who share no busy times: nothing is known of their time, which is not the same as being free. */
export function unknownHere(stored: Stored[], people: Person[], me: Person, shared: readonly SharedBusy[] = []): Person[] {
  return people.filter((p) => !samePerson(p, me) && busyOf(shared, [p]).length === 0 && !stored.some((s) => !s.private && peopleOn(s.value).some((x) => samePerson(x, p))));
}

/** What people on the event share of their time, for `goesBy`. `until`: the last instant that is spoken of. */
export interface SharedHere { shared: readonly SharedBusy[]; people: Person[]; me: Person; now: number; until: number; /** They could not be loaded. */ missing: boolean }

/** What the times go by, in words, so that an open time is never read as more than it is. */
export function goesBy(o: { onlyMe: boolean; offline: boolean; unknown: Person[]; busy?: SharedHere; /** The days somebody on it is away. */ away?: boolean; /** Some time is kept free of meetings. */ kept?: boolean }): string {
  const { busy } = o;
  const things = ["the events on this schedule", o.onlyMe ? "your own Only me events" : "", busy ? sharersSaid(busy.shared, busy.people, busy.me) : "", o.away ? "the days people said they are away" : "", o.kept ? "the time kept free of meetings" : ""].filter(Boolean);
  return [
    `Goes by ${things.length < 3 ? things.join(" and ") : `${things.slice(0, -1).join(", ")} and ${things[things.length - 1]}`}. Other calendars are not visible here.`,
    busy ? busyCaveats(busy.shared, busy.people, busy.me, busy.now, busy.until) : "",
    busy?.missing ? "The busy times people share could not be loaded." : "",
    o.unknown.length ? `No event here names ${someNames(o.unknown.map((p) => p.name), "or")}, so nothing is known about their time.` : "",
    o.offline ? "You are offline, so the latest changes may be missing." : "",
  ].filter(Boolean).join(" ");
}

/** "Today, 10 – 11 AM", "Tue, Feb 6, 2 – 3 PM". */
export function slotLabel(s: Span, now: number, hour12: boolean): string {
  const today = startOfDay(now);
  const day = dayKey(s.start);
  const word = day === dayKey(today) ? "Today" : day === dayKey(addDays(today, 1)) ? "Tomorrow" : dayLabel(s.start);
  return `${word}, ${rangeLabel(s.start, s.end, hour12)}`;
}
