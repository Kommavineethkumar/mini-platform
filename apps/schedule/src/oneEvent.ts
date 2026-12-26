// One event in full (`schedule.event.get.v1`): what a recipe or an agent needs to do something with an event the person picked,
// as plain values and as a text to paste. Pure.
//
// Privacy as in the list (agentEvents.ts): an event only the person can see is read out to the person, and to anybody else only
// when the setting for it lets them (Chat, or recipes and routines). Otherwise the answer is the same as for an event that is not there.
import { localStamp, UNTRUSTED_NOTICE } from "./agentEvents";
import { dayWords } from "./eventsText";
import { DAY_MINUTES, LIMITS, MINUTE, addDays, dayFromKey, expandEvents, isJoinLink, startOfDay, type Occurrence, type Stored } from "./model";
import { clean } from "./reminders";
import { splitWhere } from "./where";

export const BEFORE = { "1 hour": 60, "2 hours": 120, "1 day": DAY_MINUTES, "2 days": 2 * DAY_MINUTES, "1 week": 7 * DAY_MINUTES } as const;
export interface EventAsk { id: string; before?: keyof typeof BEFORE; /** The Agent says so of a run nobody is in. */ unattended?: boolean }

export interface OneEvent {
  id: string; title: string; day: string; /** "Fri 25 Dec". */ date: string; start: string; end: string; when: string;
  people: string[]; who: string; /** Where it is. Empty when nobody said. */ where: string; notes: string; noteKey: string;
  link?: string; remindAt?: string; private?: true; /** The person's own label for it (labels.ts). */ label?: string;
  untrusted: { source: string; notice: string };
  text: string; count: number;
}

export const NO_EVENT = "This event can’t be read here. It may be gone, or only you can see it. To let recipes read events only you can see, turn on “Let recipes and routines read my Only me events” in Schedule’s settings. Chat has a setting of its own there.";
const LOOK = 366; // days either way for a repeating event's next or last time
const ID = /^(me:)?([^@\s]{1,120})(?:@(\d{4}-\d{2}-\d{2}))?$/;

/** The time of the event that is meant: the day named, or the one that is on or comes next, or else the last one. */
export function occurrenceOf(s: Stored, day: string | undefined, now: number): Occurrence | undefined {
  if ((s.value.repeat ?? "none") === "none") return expandEvents([s], { start: s.value.start, end: s.value.end })[0];
  const named = day ? dayFromKey(day) : null;
  if (named !== null) return expandEvents([s], { start: named, end: addDays(named, 1) }).find((o) => o.day === day);
  if (day) return undefined;
  const today = startOfDay(now);
  return expandEvents([s], { start: today, end: addDays(today, LOOK) }).find((o) => o.value.end > now) ?? expandEvents([s], { start: addDays(today, -LOOK), end: now }).at(-1);
}

const pad = (n: number) => String(n).padStart(2, "0");
/** A moment as `platform.reminder.set.v1` takes one: local time with its offset from UTC. */
export function withOffset(ts: number): string {
  const off = -new Date(ts).getTimezoneOffset(), at = Math.abs(off);
  return `${localStamp(ts)}${off < 0 ? "-" : "+"}${pad(Math.floor(at / 60))}:${pad(at % 60)}`;
}

export function whenWords(start: number, end: number): string {
  const [a, b] = [localStamp(start), localStamp(end)];
  const whole = start === startOfDay(start) && end === startOfDay(end);
  if (whole) { const last = localStamp(addDays(end, -1)); return last.slice(0, 10) === a.slice(0, 10) ? `${dayWords(a)}, all day` : `${dayWords(a)} to ${dayWords(last)}`; }
  return `${dayWords(a)}, ${a.slice(11)} to ${b.slice(0, 10) === a.slice(0, 10) ? "" : `${dayWords(b)}, `}${b.slice(11)}`;
}

const andList = (l: readonly string[]): string => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);
/** The notes as they were written, line by line, without what can't be seen. */
export const linesOf = (s: string | undefined): string => (s ?? "").split(/\r\n?|[\n\u2028\u2029]/).map((l) => l.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ").trimEnd()).join("\n").trim().slice(0, LIMITS.notes);

/** Whose word opens an Only me event, who the person is, and which events the dialog marks as Only me; a personal workspace's own schedule is private without that mark. */
export interface MaySee { includePrivate: boolean; me: readonly string[]; onlyMe: ReadonlySet<Stored>; /** Left out for who is not told of the person's labels (labelAction.ts). */ labels?: ((event: string) => string | undefined) | undefined }
export interface FoundEvent { s: Stored; at: Occurrence; /** As the event's own dialog names it (meetingNotes.ts `meetingId`), so its notes are found. */ key: string }

/** The key of one time of an event. */
export const keyOf = (s: Stored, at: Occurrence, onlyMe: ReadonlySet<Stored>): string => `${onlyMe.has(s) ? "me:" : ""}${s.id}${at.repeating ? `@${at.day}` : ""}`;

/** The event an id names, as far as the one who asks may see it. `last`: without a day, the time that ended latest and not the next one. */
export function findEvent(stored: readonly Stored[], asked: unknown, now: number, o: MaySee, last = false): FoundEvent {
  const m = ID.exec(typeof asked === "string" ? asked.trim() : "");
  if (!m) throw Object.assign(new Error('"id" must be an event\'s id from schedule.events.list.v1.'), { code: "invalid_input" });
  const [, mine, id, day] = m;
  const can = stored.filter((s) => s.id === id && (!mine || s.private) && (!s.private || o.includePrivate));
  const s = can.find((x) => o.onlyMe.has(x) === !!mine) ?? can[0];
  const at = s && ((last && !day && (s.value.repeat ?? "none") !== "none" ? expandEvents([s], { start: addDays(startOfDay(now), -LOOK), end: now }).filter((x) => x.value.end <= now).at(-1) : undefined) ?? occurrenceOf(s, day, now));
  if (!s || !at) throw Object.assign(new Error(NO_EVENT), { code: "not_found" });
  return { s, at, key: keyOf(s, at, o.onlyMe) };
}

export function oneEvent(stored: readonly Stored[], input: EventAsk | undefined, now: number, o: MaySee): OneEvent {
  const { s, at, key } = findEvent(stored, input?.id, now, o);
  const before = input?.before;
  if (before !== undefined && !Object.hasOwn(BEFORE, before)) throw Object.assign(new Error(`"before" must be one of: ${Object.keys(BEFORE).join(", ")}.`), { code: "invalid_input" });
  const e = at.value;
  // An Only me event is the person's own: its host is them, and is not somebody to greet or to list as coming.
  const people = [...new Set([...(s.private ? [] : [e.host]), ...e.attendees].filter((p) => !o.me.includes(p.id)).map((p) => clean(p.name, 64)).filter(Boolean))];
  const title = clean(e.title, 120) || "An event", when = whenWords(e.start, e.end), notes = linesOf(e.notes), kept = splitWhere(e), where = clean(kept.where, 200);
  const link = isJoinLink(e.link) ? e.link : undefined;
  const label = clean(o.labels?.(s.id), 64);
  const remind = before ? e.start - BEFORE[before] * MINUTE : 0;
  return {
    id: key, title, day: at.day, date: dayWords(at.day), start: localStamp(e.start), end: localStamp(e.end), when,
    people, who: people.length ? andList(people) : "everyone", where, notes, noteKey: key,
    ...(link ? { link } : {}), ...(remind > now ? { remindAt: withOffset(remind) } : {}), ...(s.private || label ? { private: true as const } : {}), ...(label ? { label } : {}),
    untrusted: { source: "your schedule", notice: UNTRUSTED_NOTICE },
    text: [`When: ${when}`, ...(where ? [`Where: ${where}`] : []), ...(people.length ? [`Who: ${andList(people)}`] : []), ...(link ? [`Join: ${link}`] : [])].join("\n") + (kept.notes.trim() ? `\n\n${linesOf(kept.notes)}` : ""), count: 1,
  };
}
