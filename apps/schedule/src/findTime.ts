// "Find a time" (Labs, `labsFindTime`, off by default): the next times when nobody on an event is busy, and who is busy at the
// time chosen now. Pure: FindTimeView.tsx draws it in the event dialog.
//
// It goes by what this schedule holds: its events and this person's own Only me events. Other calendars are not visible to it,
// and the dialog says so. An Only me event makes only this person busy and its title is never handed out from here.
import { openStretches, overlaps, quarterFrom, samePerson, takesTimeOf } from "./freeTime";
import { workDay } from "./lengths";
import { addDays, dayKey, rangeLabel, startOfDay, type Occurrence, type Person, type ScheduleEvent, type Span, type Stored } from "./model";

/** How many times are offered at once, and how many days ahead they are looked for. */
export const SLOTS = 4;
export const LOOK_DAYS = 28;

/** Everyone whose time an event takes. */
export const peopleOn = (e: Pick<ScheduleEvent, "host" | "attendees">): Person[] => [e.host, ...e.attendees];

/** Whether an event of this length can fit in the working day at all. */
export function fitsWorkDay(length: number, dayStart: number): boolean {
  const day = workDay(dayStart);
  return length <= day.to - day.from;
}

/**
 * The next times of `length` in working hours when nobody in `people` is busy, from the day starting at `fromDay` and never
 * before `now`. A day gives at most two, one before noon and one from noon on, so that four choices are not four neighbours.
 */
export function timesThatSuit(o: { occurrences: Occurrence[]; people: Person[]; me: Person; length: number; fromDay: number; now: number }): Span[] {
  const busy = o.occurrences.filter((x) => o.people.some((p) => takesTimeOf(x, p, o.me))).map((x) => x.value);
  return openTimesOf({ busy, length: o.length, fromDay: o.fromDay, now: o.now, most: SLOTS });
}

/** The same search over spans that are taken, whoever takes them: up to `most` times, at most two a day. */
export function openTimesOf(o: { busy: Span[]; length: number; fromDay: number; now: number; most: number }): Span[] {
  const { busy } = o;
  const first = Math.max(startOfDay(o.fromDay), startOfDay(o.now));
  const out: Span[] = [];
  for (let i = 0; i < LOOK_DAYS && out.length < o.most; i++) {
    const day = addDays(first, i);
    const noon = new Date(day).setHours(12, 0, 0, 0);
    const open = openStretches(busy, day, Math.max(o.now, day));
    const firstFrom = (from: number): Span | undefined => open
      .map((s) => ({ start: quarterFrom(Math.max(s.start, from)), limit: s.end }))
      .filter((s) => s.start + o.length <= s.limit)
      .map((s) => ({ start: s.start, end: s.start + o.length }))[0];
    const early = firstFrom(day);
    if (!early) continue;
    out.push(early);
    if (early.start >= noon || out.length === o.most) continue;
    const later = firstFrom(Math.max(noon, early.end));
    if (later) out.push(later);
  }
  return out;
}

/** Someone on the event is taken at the chosen time. `title` is null for an Only me event: its title stays with it. */
export interface Clash { people: Person[]; title: string | null }

/** Who is busy during `span`, one entry per event in the way, soonest first. */
export function clashesAt(occurrences: Occurrence[], people: Person[], me: Person, span: Span): Clash[] {
  return occurrences
    .filter((x) => overlaps(x.value, span))
    .sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : 1))
    .map((x) => ({ people: people.filter((p) => takesTimeOf(x, p, me)), title: x.private ? null : x.value.title }))
    .filter((c) => c.people.length > 0);
}

/** "Asha", "Asha and Ben", "Asha, Ben and 3 others" (or with "or"). */
function someNames(names: string[], word: "and" | "or" = "and", most = 3): string {
  const shown = names.length <= most ? names : [...names.slice(0, most - 1), `${names.length - most + 1} others`];
  return shown.length <= 1 ? shown.join("") : `${shown.slice(0, -1).join(", ")} ${word} ${shown[shown.length - 1]}`;
}

/** "Asha is busy then: Design review", "You are busy then, with an Only me event". */
export function clashSaid(c: Clash, me: Person): string {
  const others = c.people.filter((p) => !samePerson(p, me)).map((p) => p.name);
  const mine = others.length < c.people.length;
  const who = someNames(mine ? ["You", ...others] : others);
  const are = mine || others.length > 1 ? "are" : "is";
  return c.title === null ? `${who} ${are} busy then, with an Only me event` : `${who} ${are} busy then: ${c.title}`;
}

/** People no event here names at all: nothing is known of their time, which is not the same as being free. */
export function unknownHere(stored: Stored[], people: Person[], me: Person): Person[] {
  return people.filter((p) => !samePerson(p, me) && !stored.some((s) => !s.private && peopleOn(s.value).some((x) => samePerson(x, p))));
}

/** What the times go by, in words, so that an open time is never read as more than it is. */
export function goesBy(o: { onlyMe: boolean; offline: boolean; unknown: Person[] }): string {
  const by = `Goes by the events on this schedule${o.onlyMe ? " and your own Only me events" : ""}. Other calendars are not visible here.`;
  const unknown = o.unknown.length ? ` No event here names ${someNames(o.unknown.map((p) => p.name), "or")}, so nothing is known about their time.` : "";
  return `${by}${unknown}${o.offline ? " You are offline, so the latest changes may be missing." : ""}`;
}

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });

/** "Today, 10 – 11 AM", "Tue, Feb 6, 2 – 3 PM". */
export function slotLabel(s: Span, now: number, hour12: boolean): string {
  const today = startOfDay(now);
  const day = dayKey(s.start);
  const word = day === dayKey(today) ? "Today" : day === dayKey(addDays(today, 1)) ? "Tomorrow" : dayFmt.format(s.start);
  return `${word}, ${rangeLabel(s.start, s.end, hour12)}`;
}
