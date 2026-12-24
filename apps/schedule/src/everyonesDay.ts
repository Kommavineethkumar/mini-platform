// "Everyone's day" (Labs, `labsEveryonesDay`, off by default): one day with a column for each person, and the times when nobody
// shown is busy. Pure: DayTogether.tsx draws it in place of the Day view's single column.
//
// A person is busy when they host or are on an event of this schedule, or share that they are (busy.ts): that stands in their
// column as "Busy", with a time and nothing more. An Only me event takes only this person's time, stands only in their own
// column, and is called "Busy" there. Someone no event here names has no column.
import { awayOn, type Away } from "./away";
import { busyCaveats, busyOf, sharersSaid, type SharedBusy } from "./busy";
import { openStretches, overlaps, quarterFrom, samePerson, takesTimeOf } from "./freeTime";
import { workDay } from "./lengths";
import { MINUTE, addDays, clock, dayKey, isWeekend, startOfDay, type Occurrence, type Person, type Span, type Stored } from "./model";
import type { OnlyMeRead } from "./shareFree";

/** Columns at first, this person's own among them, and how many more one press shows. */
export const COLUMNS = 8;
/** The shortest open time that is marked, and how long a new event started from one lasts when there is room, in minutes. */
export const OPEN_MIN = 30;
const NEW_LENGTH = 60;
const STEP = 15;

/**
 * Everyone this schedule names apart from this person: those with something on that day first, then the others, each by name.
 * `day` is what happens on the day, `busy` who shares that they are busy on it. Someone typed by name on one event and picked by id on another is one person.
 */
export function peopleHere(stored: Stored[], day: Occurrence[], me: Person, busy: readonly SharedBusy[] = []): Person[] {
  const byId = new Map<string, Person>();
  for (const s of stored) {
    if (s.private) continue;
    for (const p of [s.value.host, ...s.value.attendees]) if (!byId.has(p.id) && !samePerson(p, me)) byId.set(p.id, p);
  }
  const known: Person[] = [];
  const typed = (p: Person) => p.id.startsWith("name:");
  for (const p of [...byId.values()].sort((a, b) => Number(typed(a)) - Number(typed(b)))) if (!known.some((k) => samePerson(k, p))) known.push(p);
  const on = new Set(known.filter((p) => busyOf(busy, [p]).length > 0 || day.some((o) => takesTimeOf(o, p, me))));
  return known.sort((a, b) => Number(on.has(b)) - Number(on.has(a)) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

/** What people share of one day. */
export function busyOn(shared: readonly SharedBusy[], day: number): SharedBusy[] {
  const whole = { start: day, end: addDays(day, 1) };
  return shared.map((b) => ({ ...b, spans: b.spans.filter((s) => overlaps(s, whole)) })).filter((b) => b.spans.length > 0);
}

/** One column. `me`: this person's own, with their Only me events. `busy`: when the person shares that they are busy (for `me`, from another computer of theirs). */
export interface Column { person: Person; me: boolean; events: Occurrence[]; busy: Span[]; /** They said that they are away this day. */ away: boolean }

/** `allMine`: a local schedule, where every event is this person's whatever name its host has. `gone`: who is away on the day. */
export function columnsOf(day: Occurrence[], me: Person, others: Person[], allMine: boolean, shared: readonly SharedBusy[] = [], gone: readonly Person[] = []): Column[] {
  const soonest = (a: Occurrence, b: Occurrence) => a.value.start - b.value.start || (a.id < b.id ? -1 : 1);
  const of = (p: Person, own: boolean): Column => ({ person: p, me: own, away: gone.some((g) => samePerson(g, p)), busy: busyOf(shared, [p]).flatMap((b) => b.spans), events: day.filter((o) => (own && allMine) || takesTimeOf(o, p, me)).sort(soonest) });
  return [of(me, true), ...others.map((p) => of(p, false))];
}

/** Who said that they are away on this day. */
export const goneOn = (all: readonly Away[], day: number): Person[] => awayOn(all, dayKey(day)).map((a) => a.person);

/** When nobody in these columns is busy or away, and the time is not kept free of meetings: in a weekday's working hours, from now on, `OPEN_MIN` minutes or longer. */
export function openTogether(columns: Column[], day: number, now: number, kept: readonly Span[] = []): Span[] {
  if (columns.some((c) => c.away)) return [];
  const busy = columns.flatMap((c) => [...c.events.map((o): Span => o.value), ...c.busy]).concat(kept);
  return openStretches(busy, day, Math.max(day, now))
    .map((s) => ({ start: quarterFrom(s.start), end: s.end }))
    .filter((s) => s.end - s.start >= OPEN_MIN * MINUTE);
}

/** The new event a press on an open time starts: from the quarter hour pressed (its beginning from the keyboard), an hour if there is room. */
export function newIn(open: Span, at: number = open.start): Span {
  const latest = Math.max(open.start, Math.min(at, open.end - OPEN_MIN * MINUTE));
  const start = open.start + Math.floor((latest - open.start) / (STEP * MINUTE)) * STEP * MINUTE;
  return { start, end: Math.min(open.end, start + NEW_LENGTH * MINUTE) };
}

/** "Asha and Ben", "Asha, Ben and Chen". */
export const named = (names: string[]): string =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** What the marks mean on this day, or why there are none. */
export function openSaid(o: { open: number; day: number; now: number; hour12: boolean; away?: { me: boolean; others: string[] } }): string {
  if (o.open > 0) return "“Open” marks when nobody shown is busy.";
  if (addDays(o.day, 1) <= o.now) return "This day has passed, so no open time is marked.";
  if (isWeekend(o.day)) return "Open time is marked on weekdays only.";
  if (o.away && (o.away.me || o.away.others.length > 0)) {
    const names = [...(o.away.me ? ["You"] : []), ...o.away.others];
    return `${named(names)} ${o.away.me || names.length > 1 ? "are" : "is"} away, so no open time is marked.${o.away.me ? "" : ` Leave out ${o.away.others.length > 1 ? "whoever is away" : "that column"} to see when the others are open.`}`;
  }
  const hours = workDay(o.day);
  return `No time of ${OPEN_MIN} min or more is open for everyone shown in the working hours${o.day === startOfDay(o.now) ? " left today" : ` (${clock(hours.from, o.hour12)} to ${clock(hours.to, o.hour12)})`}.`;
}

/** What the columns go by, so that an empty one is never read as more than it is. `day`: the one shown. */
export function togetherGoesBy(o: { onlyMe: OnlyMeRead; offline: boolean; busy?: { shared: readonly SharedBusy[]; missing: boolean; people: Person[]; me: Person; now: number; day: number } }): string {
  const { busy } = o;
  const shares = busy ? sharersSaid(busy.shared, busy.people, busy.me) : "";
  return [
    `Only events on this schedule${shares ? ` and ${shares}` : ""} count. Other calendars are not visible here.`,
    busy ? busyCaveats(busy.shared, busy.people, busy.me, busy.now, addDays(busy.day, 1)) : "",
    busy?.missing ? "The busy times people share could not be loaded." : "",
    o.onlyMe === "missing" ? "Your Only me events could not be opened, so they are not counted." : "",
    o.offline ? "You are offline, so the latest changes may be missing." : "",
  ].filter(Boolean).join(" ");
}
