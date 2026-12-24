// When a hello could be (frame/FirstDayDialog.tsx): the next times in working hours when neither of the two is busy, by the same rules
// Schedule's own "Find a time" goes by, from what the team's schedule and the busy times people share say. Pure, and read only with
// the dialog.
import { AHEAD_DAYS, busyProblem, readBusy, type BusyEntry } from "../../../../apps/schedule/src/busy";
import { goesBy, slotLabel, timesThatSuit, unknownHere } from "../../../../apps/schedule/src/findTime";
import type { WorkHours } from "../../../../apps/schedule/src/workHours";
import { MINUTE, addDays, eventProblem, expandEvents, startOfDay, type Person, type ScheduleEvent, type Span, type Stored } from "../../../../apps/schedule/src/model";
import { awayTimes, offsetIn, type Hours } from "@mini/types/aboutPeople";
import { clockOf } from "./aboutPeople";

/** Long enough to meet, short enough to say yes to. */
export const HELLO_MINUTES = 30;
export interface Slot extends Span { label: string; /** What time that is for the teammate; only when their clock shows another. */ theirs?: string }
export interface Times { slots: Slot[]; /** What they go by, so an open time is not read as more than it is. */ goes: string }
type Meets = Person & { /** What they wrote as their usual hours ("Meet your team"). */ hours?: Hours };

export const hour12 = (): boolean => new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 !== false;
const weekdays = (from: number, to: number): WorkHours => ({ days: [0, 1, 2, 3, 4, 5, 6].map((d) => (d % 6 ? { from: from * 60, to: to * 60 } : null)), lunch: null });
/** When a person wrote their own hours, the hours of Schedule do not count. */
export const allHours: WorkHours = weekdays(0, 24);

/** The next times when neither is busy, in the usual hours of both where they wrote them, and otherwise in ordinary working hours. */
export function helloTimes(o: { events: readonly { id: string; value: unknown }[]; busy: readonly BusyEntry[]; /** The busy times could not be read: it says so. */ missing?: boolean; me: Meets; them: Meets; now: number; minutes?: number }): Times {
  const stored: Stored[] = o.events.flatMap(({ id, value: v }) => (eventProblem(v) === null ? [{ id, value: v as ScheduleEvent, private: false, readOnly: true }] : []));
  const from = startOfDay(o.now), until = addDays(from, AHEAD_DAYS), me: Person = { id: o.me.id, name: o.me.name }, them: Person = { id: o.them.id, name: o.them.name }, people = [me, them];
  const shared = readBusy(o.busy.filter((b) => busyProblem(b.value) === null), { own: null, me, names: new Map(people.map((p) => [p.id, p.name])), now: o.now });
  const occurrences = expandEvents(stored, { start: from, end: until }), away = (h?: Hours) => (h ? awayTimes(h, from, until) : []);
  const find = (hours?: WorkHours, also: Span[] = []) => timesThatSuit({ occurrences, shared, also, people, me, length: (o.minutes ?? HELLO_MINUTES) * MINUTE, fromDay: o.now, now: o.now, ...(hours && { hours }) });
  const mine = o.me.hours, theirs = o.them.hours, all = allHours;
  let spans = find(mine ? all : undefined, [...away(mine), ...away(theirs)]), said = mine && theirs ? `In your usual hours and ${them.name}’s.` : theirs ? `In ${them.name}’s usual hours.` : mine ? "In your usual hours." : "";
  // The two days hardly meet: earlier or later in the reader's day, then at any time that is not night for them, saying so.
  if (!spans.length && theirs) { spans = find(weekdays(7, 22), away(theirs)); said = `In ${them.name}’s usual hours, but early or late for you.`; }
  if (!spans.length && (mine || theirs)) { spans = find(mine ? all : undefined, away(mine)); said = theirs ? `Outside ${them.name}’s usual hours: none of theirs is open in your day.` : said; }
  const clock = (s: Span) => { const there = theirs && offsetIn(theirs.zone, s.start); return theirs && there != null && there !== -new Date(s.start).getTimezoneOffset() ? clockOf(Math.floor(s.start / MINUTE) + there) : null; };
  return {
    slots: spans.map((s) => { const at = clock(s); return { ...s, label: slotLabel(s, o.now, hour12()), ...(at && { theirs: `${at} for ${them.name}` }) }; }),
    goes: `${said && `${said} `}${goesBy({ onlyMe: false, offline: false, unknown: unknownHere(stored, people, me, shared), busy: { shared, people, me, now: o.now, until, missing: !!o.missing } })} Your own Only me events are not counted${shared.some((b) => b.person.id === me.id) ? " beyond what you share" : ""}.`,
  };
}

/** The event as Schedule keeps one: hosted by whoever makes it, with the other one invited. `live`: held in Mini. `title`: when it is no hello. */
export function helloEvent(o: { me: Person; them: Person; slot: Span; words: string; live: boolean; title?: string }): ScheduleEvent {
  const [a, b] = [o.them.name.trim(), o.me.name.trim()].map((n) => [...n].slice(0, 50).join(""));
  return { title: o.title || `Hello: ${a} and ${b}`, kind: "meeting", start: o.slot.start, end: o.slot.end, host: o.me, attendees: [o.them], ...(o.words ? { notes: o.words } : {}), ...(o.live ? { live: true } : {}) };
}
