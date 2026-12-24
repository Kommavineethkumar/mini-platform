// Duties that go round in a team ("Support", "Release"): whose turn it is. Pure: what is in the shared room, who has which turn, and
// the words. dutiesState.ts holds the room; ui/Duties.tsx and ui/DutyDialog.tsx draw it.
//
//   duty.<key>   the name, the people in order, how often it changes, and the day one turn began (`start`) with the first of them
//   turns.<key>  turns that somebody else took, by the day each begins
//   days.<key>   single days that somebody covers for whoever has that turn. An entry of its own: an older Dashboard does not know it,
//                leaves it out, and never writes over it. A day that is covered names for whom, and counts only while that person has
//                the turn it is in: handed over whole, a turn is handed over whole. After the day the turn is theirs again by itself.
//
// Whose turn it is is never written down. Turns are counted from `start` by the calendar, never by hours, and turn n belongs to
// person n of the order, round and round. So:
//   - a duty is kept in one time zone (`zone`, whoever added it), and a turn changes at midnight there: at any moment everyone,
//     wherever they are, reads the same person. For a reader whose clock says something else then, the words give their own time.
//   - a clock change moves nothing: a week is seven days on the calendar there.
//   - saving a change of the order writes the turn that is running as the first one again, so whoever is first has it now, and
//     nobody's turn jumps because the list got longer or shorter. Somebody taken out during their turn passes it to the next.
//   - a turn that was handed over belongs to its day, not to a place in the order: Ben said he takes the week of the 12th, and he
//     keeps it whatever becomes of the order. It ends with its day, with a change of how often turns change, or when given back.
import type { RoomEntry } from "./teamLinks";
import { dayNumber } from "./dates";
import { plain } from "./teamToday";

export const DUTIES_ROOM = "duties";
/** The duties as this computer last saw them, in `storage.kv` (per workspace). */
export const DUTIES_LAST_KEY = "dashboard.duties.last";
export const TITLE_MAX = 40;
export const DUTIES_MAX = 8;
export const PEOPLE_MAX = 20;
/** Shown at most: a few more than may be added, for duties added by several people at the same moment. */
const SHOWN_MAX = 12;
/** Handed-over turns one duty keeps. Those that are over go with every write, so this is only met by hand. */
const HANDED_MAX = 60;
const NAME_MAX = 64, DAY_MS = 24 * 3_600_000, MIN = 60_000;
/** What a removed duty left, or turns long over, goes this much later. */
const LEFT_DAYS = 3;
/** Covered days one duty keeps, and for how long after them: the person who was away reads what was arranged when they are back. */
const COVERED_MAX = 90, COVERED_KEPT = 35;

export type Every = "day" | "week" | "2weeks";
/** `team`: they were in the team when they were chosen, so once they are not they have left. */
export interface Person { id: string; name: string; team?: true }
export interface DutyFields { title: string; people: Person[]; every: Every; /** The first day of the turn of the first person. The weekday turns change on follows from it. */ start: string; zone: string }
/** `name`: how the writer is called, as they were when they wrote it. Who they are is only ever `by`. */
export interface DutyValue extends DutyFields { name: string; did?: "changed" | "back" }
/** `every`: how often turns changed when it was handed over. `pair`: the other turn of a swap. */
export interface Handed { to: Person; every: Every; pair?: string }
export interface TurnsValue { turns: Record<string, Handed>; name: string }
/** `for`: who has the turn that day is in (their id); it counts only while that is so. */
export interface Cover { to: Person; for: string }
export interface DaysValue { days: Record<string, Cover>; name: string }
export type DutiesValue = DutyValue | TurnsValue | DaysValue;

export interface Turn {
  /** The day it begins, and the day the next one does ("2026-01-12"): days in the duty's zone. */
  start: string; end: string;
  who: Person;
  /** Whose it is by the order, when somebody else has it. */
  by: Person;
  handed: boolean;
}
/** Days of one turn that one person covers for another, soonest first. */
export interface Covered { who: Person; for: Person; /** The day the turn begins. */ start: string; days: string[] }
export interface Duty extends DutyFields {
  key: string;
  by: string; name: string; at: number; did?: DutyValue["did"]; seq: number; pending: boolean;
  /** The turn now; on a weekend, for a duty that goes by workdays, the one that comes. */
  turn: Turn;
  /** Who has it today: the turn itself, or the days in it that somebody covers. */
  has: Turn;
  /** Every day that is covered, those just over too. */
  covered: Covered[];
  /** The turn has begun. */
  on: boolean;
  /** When whoever has it now is done: the first turn after it that is somebody else's. Null when there is nobody else. */
  after: Turn | null;
  /** The day the last turn in a row of whoever has it now ends. */
  until: string;
  /** The turn right after this one. */
  next: Turn;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const ID = /^(duty|turns|days)\.([A-Za-z0-9][A-Za-z0-9_-]{0,99})$/;
export const dutyId = (key: string) => `duty.${key}`;
export const turnsId = (key: string) => `turns.${key}`;
export const daysId = (key: string) => `days.${key}`;
const isEvery = (v: unknown): v is Every => v === "day" || v === "week" || v === "2weeks";
const isPerson = (v: unknown): v is Person => isObj(v) && typeof v.id === "string" && v.id.length > 0 && v.id.length <= 200 && typeof v.name === "string";
const person = (p: Person): Person => ({ id: p.id, name: plain(p.name, NAME_MAX) || "A teammate", ...(p.team ? { team: true as const } : {}) });

// ---------------------------------------------------------------- days in a zone

/** A day as a count of days (`dayNumber`), and back. */
export const dayText = (n: number): string => new Date(n * DAY_MS).toISOString().slice(0, 10);
const num = (day: string): number => dayNumber(day) ?? 0;
/** 0 is Sunday. */
export const weekdayOf = (n: number): number => (((n + 4) % 7) + 7) % 7;
export const isWorkday = (n: number): boolean => { const d = weekdayOf(n); return d !== 0 && d !== 6; };
/** This day, or the Monday after a weekend. */
export const workdayFrom = (n: number): number => (isWorkday(n) ? n : n + (weekdayOf(n) === 6 ? 2 : 1));
/** Workdays counted from a Monday long ago: the next workday is always one more. */
const workCount = (n: number): number => { const k = n - 4; return Math.floor(k / 7) * 5 + Math.min(((k % 7) + 7) % 7, 5); };
const workDay = (c: number): number => Math.floor(c / 5) * 7 + (((c % 5) + 5) % 5) + 4;

const clocks = new Map<string, Intl.DateTimeFormat | null>();
function clockOf(zone: string): Intl.DateTimeFormat | null {
  let f = clocks.get(zone);
  if (f === undefined) {
    try { f = new Intl.DateTimeFormat("en-US", { timeZone: zone, calendar: "gregory", numberingSystem: "latn", year: "numeric", month: "2-digit", day: "2-digit" }); } catch { f = null; }
    if (clocks.size > 200) clocks.clear();
    clocks.set(zone, f);
  }
  return f;
}
export const isZone = (zone: unknown): zone is string => typeof zone === "string" && zone.length > 0 && zone.length <= 64 && clockOf(zone) !== null;
export const myZone = (): string => { const z = Intl.DateTimeFormat().resolvedOptions().timeZone; return isZone(z) ? z : "UTC"; };
/** Which day it is in a zone. */
export function dayIn(zone: string, at: number): number {
  const p: Record<string, string> = {};
  for (const x of clockOf(zone)?.formatToParts(at) ?? []) p[x.type] = x.value;
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)) / DAY_MS;
}
const begins = new Map<string, number>();
/** The first moment of a day in a zone. Looked for, not worked out: where clocks change at midnight a day can begin at one. */
export function beginOf(zone: string, day: string): number {
  const id = `${zone} ${day}`, had = begins.get(id);
  if (had !== undefined) return had;
  const n = num(day);
  let lo = (n * DAY_MS - 16 * 3_600_000) / MIN, hi = (n * DAY_MS + 16 * 3_600_000) / MIN;
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (dayIn(zone, mid * MIN) >= n) hi = mid; else lo = mid; }
  if (begins.size > 500) begins.clear();
  begins.set(id, hi * MIN);
  return hi * MIN;
}

// ---------------------------------------------------------------- turns

const LONG = { week: 7, "2weeks": 14 } as const;
/** The turn a day falls in: its number, its first day, and the first day of the one after. A weekend belongs to the Monday that comes. */
function slotAt(d: Pick<DutyFields, "every" | "start">, day: number): { n: number; from: number; to: number } {
  if (d.every === "day") {
    const from = workdayFrom(day), n = workCount(from) - workCount(workdayFrom(num(d.start)));
    return { n, from, to: from + 1 };
  }
  const long = LONG[d.every], first = num(d.start), n = Math.floor((day - first) / long);
  return { n, from: first + n * long, to: first + (n + 1) * long };
}
const slotNo = (d: Pick<DutyFields, "every" | "start">, n: number): { n: number; from: number; to: number } =>
  slotAt(d, d.every === "day" ? workDay(workCount(workdayFrom(num(d.start))) + n) : num(d.start) + n * LONG[d.every]);

/** The first day of the turn that would be running today, for turns that change on this weekday. */
export function startFor(every: Every, weekday: number, today: number): string {
  return dayText(every === "day" ? workdayFrom(today) : today - ((weekdayOf(today) - weekday + 7) % 7));
}

type Turns = Readonly<Record<string, Handed>>;
function turnOf(d: DutyFields, turns: Turns, slot: { n: number; from: number; to: number }): Turn {
  const len = d.people.length, by = d.people[((slot.n % len) + len) % len] as Person, start = dayText(slot.from), h = turns[start];
  const who = h && h.every === d.every ? h.to : by;
  return { start, end: dayText(slot.to), who, by, handed: who.id !== by.id };
}
/** The turn that begins on this day, or null when none does any more. */
export function turnFrom(d: DutyFields, turns: Turns, start: string): Turn | null {
  const n = dayNumber(start);
  if (n === null) return null;
  const slot = slotAt(d, n);
  return slot.from === n ? turnOf(d, turns, slot) : null;
}

type Days = Readonly<Record<string, Cover>>;
/** Who covers a day of this turn, or null: nobody does, or for somebody who does not have it any more. */
export const coverOn = (t: Turn, days: Days, day: string): Person | null => { const c = days[day]; return c && c.for === t.who.id && c.to.id !== t.who.id ? c.to : null; };
/** The turn a day is in. */
export const turnAt = (d: DutyFields, turns: Turns, day: string): Turn => turnOf(d, turns, slotAt(d, num(day)));
function coveredIn(d: DutyFields, turns: Turns, days: Days): Covered[] {
  const out: Covered[] = [];
  for (const day of Object.keys(days).sort()) {
    const t = turnAt(d, turns, day), who = coverOn(t, days, day), had = out.find((c) => c.start === t.start && c.who.id === who?.id);
    // A daily duty has nothing on a weekend, though that belongs to the turn that comes.
    if (!who || day < t.start) continue;
    if (had) had.days.push(day); else out.push({ who, for: t.who, start: t.start, days: [day] });
  }
  return out;
}

/** The turn now, who has it today, and what follows. */
export function turnsNow(d: DutyFields, turns: Turns, now: number, days: Days = {}): Pick<Duty, "turn" | "has" | "covered" | "on" | "after" | "until" | "next"> {
  const plainly = byTurns(d, turns, now), { turn, on } = plainly, covered = coveredIn(d, turns, days), today = dayIn(d.zone, now), who = on ? coverOn(turn, days, dayText(today)) : null;
  if (!who) return { ...plainly, has: turn, covered };
  let from = today, to = today + 1;
  while (from > num(turn.start) && coverOn(turn, days, dayText(from - 1))?.id === who.id) from--;
  while (to < num(turn.end) && coverOn(turn, days, dayText(to))?.id === who.id) to++;
  const has: Turn = { start: dayText(from), end: dayText(to), who, by: turn.who, handed: true };
  if (to < num(turn.end)) return { ...plainly, has, covered, until: has.end, after: { ...turn, start: has.end, who: coverOn(turn, days, has.end) ?? turn.who } };
  // To the end of the turn. When the next one is theirs too, they have it for as long as that goes on.
  if (plainly.next.who.id !== who.id) return { ...plainly, has, covered, until: turn.end, after: plainly.next };
  const then = byTurns(d, turns, beginOf(d.zone, turn.end));
  return { ...plainly, has, covered, until: then.until, after: then.after };
}
function byTurns(d: DutyFields, turns: Turns, now: number): Pick<Duty, "turn" | "on" | "after" | "until" | "next"> {
  const today = dayIn(d.zone, now), slot = slotAt(d, today), turn = turnOf(d, turns, slot);
  let last = turn, after: Turn | null = null;
  // Far enough to pass every hand-over that is kept and come round once.
  for (let i = 1, far = d.people.length + HANDED_MAX; i <= far; i++) {
    const t = turnOf(d, turns, slotNo(d, slot.n + i));
    if (t.who.id !== turn.who.id) { after = t; break; }
    last = t;
  }
  return { turn, on: slot.from <= today, after, until: last.end, next: turnOf(d, turns, slotNo(d, slot.n + 1)) };
}

/** Handed-over turns that are not over. */
export const ahead = (turns: Turns, d: Pick<DutyFields, "every" | "zone">, now: number): Record<string, Handed> => {
  const today = dayIn(d.zone, now), long = d.every === "day" ? 1 : LONG[d.every];
  return Object.fromEntries(Object.entries(turns).filter(([day]) => num(day) + long > today).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, HANDED_MAX));
};

/** Covered days worth keeping. */
export const daysKept = (days: Days, d: Pick<DutyFields, "zone">, now: number): Record<string, Cover> => {
  const today = dayIn(d.zone, now);
  return Object.fromEntries(Object.entries(days).filter(([day]) => num(day) + COVERED_KEPT > today).sort(([a], [b]) => (a < b ? -1 : 1)).slice(-COVERED_MAX));
};

// ---------------------------------------------------------------- the room

/** Why the room must not keep a value (the room's `validate`), or null when it may. */
export function dutiesProblem(id: string, v: unknown): string | null {
  const kind = ID.exec(id)?.[1];
  if (!kind || !isObj(v)) return "not a duty";
  if (kind === "turns") return isObj(v.turns) && Object.keys(v.turns).length <= HANDED_MAX && Object.entries(v.turns).every(([day, h]) => dayNumber(day) !== null && isObj(h) && isPerson(h.to) && isEvery(h.every)) ? null : "not turns";
  if (kind === "days") return isObj(v.days) && Object.keys(v.days).length <= COVERED_MAX && Object.entries(v.days).every(([day, c]) => dayNumber(day) !== null && isObj(c) && isPerson(c.to) && typeof c.for === "string" && c.for.length > 0 && c.for.length <= 200) ? null : "not days";
  if (!plain(v.title, TITLE_MAX)) return "no name";
  if (!isEvery(v.every) || dayNumber(v.start) === null || !isZone(v.zone)) return "no days";
  const people = v.people;
  return Array.isArray(people) && people.length > 0 && people.length <= PEOPLE_MAX && people.every(isPerson) && new Set(people.map((p) => p.id)).size === people.length ? null : "nobody";
}

export const newDuty = (v: DutyFields, name: string, did?: DutyValue["did"]): DutyValue =>
  ({ title: plain(v.title, TITLE_MAX), people: v.people.map(person), every: v.every, start: v.start, zone: v.zone, name: plain(name, NAME_MAX), ...(did ? { did } : {}) });
export const newTurns = (turns: Record<string, Handed>, name: string): TurnsValue => ({ turns, name: plain(name, NAME_MAX) });
export const handOver = (to: Person, every: Every, pair?: string): Handed => ({ to: person(to), every, ...(pair ? { pair } : {}) });
export const newDays = (days: Record<string, Cover>, name: string): DaysValue => ({ days, name: plain(name, NAME_MAX) });
export const coverFor = (to: Person, whose: string): Cover => ({ to: person(to), for: whose });
/** The two say the same: the same people one after another, on the same days, whoever stands first. */
export function sameDuty(a: DutyFields, b: DutyFields): boolean {
  if (a.title !== b.title || a.every !== b.every || a.zone !== b.zone || a.people.length !== b.people.length) return false;
  const at = slotAt(a, num(b.start));
  return dayText(at.from) === dayText(slotAt(b, num(b.start)).from) && b.people.every((p, i) => p.id === turnOf(a, {}, slotNo(a, at.n + i)).by.id);
}
/** The same duty, written from the turn that is running: whoever has it by the order stands first. */
export function fromNow(d: DutyFields, now: number): DutyFields {
  const { n, from } = slotAt(d, dayIn(d.zone, now)), len = d.people.length, i = ((n % len) + len) % len;
  return { title: d.title, every: d.every, zone: d.zone, start: dayText(from), people: [...d.people.slice(i), ...d.people.slice(0, i)] };
}

export const turnsIn = (entries: readonly RoomEntry[], key: string): Turns => {
  const e = entries.find((x) => x.id === turnsId(key));
  return e && dutiesProblem(e.id, e.value) === null ? (e.value as TurnsValue).turns : {};
};
export const daysIn = (entries: readonly RoomEntry[], key: string): Days => {
  const e = entries.find((x) => x.id === daysId(key));
  return e && dutiesProblem(e.id, e.value) === null ? (e.value as DaysValue).days : {};
};

/** The duties, in the same order for everyone. */
export function dutiesNow(entries: readonly RoomEntry[], now: number): Duty[] {
  return entries.flatMap((e): Duty[] => {
    if (!e.id.startsWith("duty.") || dutiesProblem(e.id, e.value) !== null) return [];
    const v = e.value as DutyValue, key = e.id.slice("duty.".length);
    const d: DutyFields = { title: plain(v.title, TITLE_MAX), people: v.people.map(person), every: v.every, start: v.start, zone: v.zone };
    const turns = Object.fromEntries(Object.entries(turnsIn(entries, key)).map(([day, h]) => [day, { ...h, to: person(h.to) }]));
    const days = Object.fromEntries(Object.entries(daysIn(entries, key)).map(([day, c]) => [day, { ...c, to: person(c.to) }]));
    return [{ ...d, key, by: e.by, name: plain(v.name, NAME_MAX), at: e.at, ...(v.did === "changed" || v.did === "back" ? { did: v.did } : {}), seq: e.seq, pending: e.pending === true, ...turnsNow(d, turns, now, days) }];
  }).sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : a.key < b.key ? -1 : 1)).slice(0, SHOWN_MAX);
}

/** A day somebody else than the day before has a duty. `on`: the day of the reader's calendar it begins on, `at`: the moment. */
export interface Change { title: string; who: Person; /** Whose turn it is, when somebody else has it. */ for: Person | null; on: number; at: number }
/** Every change from one day of the reader's to another, both counted. Only of days to come: hand-overs that are over are not kept. */
export function changesIn(entries: readonly RoomEntry[], from: number, to: number, now: number): Change[] {
  return dutiesNow(entries, now).flatMap((d) => {
    const turns = turnsIn(entries, d.key), days = daysIn(entries, d.key), out: Change[] = [];
    const has = (n: number) => { const t = turnAt(d, turns, dayText(n)), c = coverOn(t, days, dayText(n)); return { who: c ?? t.who, for: c ? t.who : t.handed ? t.by : null }; };
    // A day there can begin on the day before or after it here.
    for (let n = Math.max(from, localDay(now)) - 1; n <= to + 1; n++) {
      if (d.every === "day" && !isWorkday(n)) continue;
      const at = beginOf(d.zone, dayText(n)), on = localDay(at), last = d.every === "day" && !isWorkday(n - 1) ? n - 3 : n - 1, h = has(n);
      if (on >= from && on >= localDay(now) && on <= to && h.who.id !== has(last).who.id) out.push({ title: d.title, who: person(h.who), for: h.for && person(h.for), on, at });
    }
    return out;
  });
}

/**
 * What a removed duty left behind, and hand-overs that are all over, once nobody wrote there for a while: cleared at once, it would
 * go from under somebody who hands over a turn at that moment, or presses Undo. Anyone who may write clears them.
 */
export function leftOver(entries: readonly RoomEntry[], now: number): RoomEntry[] {
  const kept = new Set(entries.filter((e) => e.id.startsWith("duty.")).map((e) => e.id.slice("duty.".length))), today = Math.floor(now / DAY_MS);
  return entries.filter((e) => {
    if (e.pending || e.id.startsWith("duty.") || !(e.at > 0 && e.at + LEFT_DAYS * DAY_MS < now) || dutiesProblem(e.id, e.value) !== null) return false;
    if (e.id.startsWith("days.")) return !kept.has(e.id.slice("days.".length)) || Object.keys((e.value as DaysValue).days).every((day) => num(day) + COVERED_KEPT + LEFT_DAYS < today);
    // By any clock, and for the longest turn: whatever began before this is over.
    const over = Object.keys((e.value as TurnsValue).turns).every((day) => num(day) + LONG["2weeks"] + LEFT_DAYS < today);
    return over || !kept.has(e.id.slice("turns.".length));
  });
}

export const FULL = `The team has ${DUTIES_MAX} duties already. Remove one you no longer need first.`;

// ---------------------------------------------------------------- words

export const localDay = (at: number): number => { const d = new Date(at); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS; };
/** "tomorrow", "Monday", "Mon 26 Jan": a day of the reader's calendar. */
export function dayWord(n: number, now: number): string {
  const left = n - localDay(now);
  if (left === 0) return "today";
  if (left === 1) return "tomorrow";
  const u = new Date(n * DAY_MS), d = new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), 12);
  return d.toLocaleDateString(undefined, left > 1 && left < 7 ? { weekday: "long" } : { weekday: "short", day: "numeric", month: "short" });
}
/** When a day begins in the duty's zone, by the reader's own calendar; with their time when that is not midnight for them. */
export function changeWords(zone: string, day: string, now: number): string {
  const at = beginOf(zone, day), d = new Date(at), word = dayWord(localDay(at), now);
  if (new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() === at) return word;
  return `${word === "today" ? "" : `${word} `}${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })} your time`;
}
/** "until Monday", "today", "from Monday", or nothing when nobody else ever has it. */
export function untilWords(d: Duty, now: number): string {
  if (!d.on) return `from ${changeWords(d.zone, d.turn.start, now)}`;
  if (!d.after) return "";
  const words = changeWords(d.zone, d.until, now);
  return d.every === "day" && words === "tomorrow" ? "today" : `until ${words}`;
}
/** Who comes then: "then Ben", with the day when it does not follow at once. */
export function thenWords(d: Duty, me: string | undefined, now: number): string {
  if (!d.after) return "";
  return `then ${called(d.after.who, me)}${d.after.start === d.until || !d.on ? "" : ` on ${changeWords(d.zone, d.after.start, now)}`}`;
}
export const called = (p: Person, me: string | undefined): string => (p.id === me ? "you" : p.name);
/** The place in a zone's name: "Europe/Berlin" is "Berlin". */
export const zoneWords = (zone: string): string => plain(zone.slice(zone.lastIndexOf("/") + 1).replace(/_/g, " "), 40);
export const EVERY_WORDS: Record<Every, string> = { day: "Every workday", week: "Every week", "2weeks": "Every two weeks" };
/** A weekday by its number, in the reader's own words. */
export const weekdayWords = (w: number): string => new Date(2026, 0, 4 + w, 12).toLocaleDateString(undefined, { weekday: "long" });

// ---------------------------------------------------------------- who is away

export interface AwayNow { name: string; until: string; cover: string; yours: boolean }
const NAMES = 40;
/** How two names are compared: by their letters, not by how they are written. */
export const nameKey = (name: string): string => plain(name, NAME_MAX).normalize("NFKC").toLocaleLowerCase();
/**
 * Who says in Schedule that they are away today, from `schedule.events.list.v1`; an older Schedule says nothing. Under the same
 * rule as its events: nothing is taken from an answer that is marked private. `until` is the first workday after the last day
 * away, so "until Monday" means the same as it does for a duty.
 */
export function awayToday(out: unknown, now: number): AwayNow[] {
  const today = localDay(now);
  return awayDays(out).flatMap((a): AwayNow[] => (a.from > today || a.to < today ? [] : [{ name: a.name, until: awayUntil(a, now), cover: a.cover, yours: a.yours }]))
    .sort((a, b) => Number(b.yours) - Number(a.yours)).slice(0, NAMES);
}
/** Days in a row that somebody is away, as Schedule says it: the first and the last, counted as `dayNumber` counts. */
export interface AwaySpan { name: string; from: number; to: number; cover: string; yours: boolean }
/** Everything the answer says of who is away, by the rule of `awayToday`. */
export function awayDays(out: unknown): AwaySpan[] {
  if (!isObj(out) || !Array.isArray(out.away) || out.private !== undefined || out.problem !== undefined) return [];
  return out.away.slice(0, 200).flatMap((a: unknown): AwaySpan[] => {
    if (!isObj(a)) return [];
    const from = dayNumber(a.from), to = dayNumber(a.to), name = plain(a.person, NAME_MAX);
    return from === null || to === null || to < from || !name ? [] : [{ name, from, to, cover: plain(a.cover, NAME_MAX), yours: a.yours === true }];
  });
}
export function awayUntil(a: Pick<AwaySpan, "to">, now: number): string { const word = dayWord(workdayFrom(a.to + 1), now); return word === "tomorrow" ? "today" : `until ${word}`; }
const AWAY_SHOWN = 3;
/** "Rico until Monday, Sam covers; Dana today". */
export function awayWords(all: readonly AwayNow[]): string {
  const some = all.slice(0, AWAY_SHOWN).map((a) => `${a.yours ? "you" : a.name} ${a.until}${a.cover ? `, ${a.cover} covers` : ""}`), rest = all.length - some.length;
  return `${some.join("; ")}${rest > 0 ? `; and ${rest} more` : ""}`;
}
/**
 * The one person of the team a name can only mean, or null. A name is all that Schedule gives, and two people can share one: so
 * it counts only while the whole team is known and nobody else in it, or among the duties, is called the same.
 */
export function onlyOne(name: string, team: readonly Person[] | null, others: readonly Person[], not?: string): Person | null {
  const key = nameKey(name);
  if (!team || !key) return null;
  const found = new Map([...others, ...team].filter((p) => p.id !== not && nameKey(p.name) === key).map((p) => [p.id, p]));
  return found.size === 1 ? [...found.values()][0] ?? null : null;
}
/**
 * When one person is away, soonest first; nothing where that cannot only be about them. Nobody is away twice on one day: two
 * stretches of one name that meet are two people.
 */
export function awayFor(p: Person, all: readonly AwaySpan[], me: string | undefined, team: readonly Person[] | null, others: readonly Person[]): AwaySpan[] {
  const his = all.filter((a) => (p.id === me ? a.yours : !a.yours && nameKey(a.name) === nameKey(p.name))).sort((a, b) => a.from - b.from);
  if (p.id === me) return his;
  return his.every((a, i) => i === 0 || a.from > (his[i - 1]?.to ?? 0)) && onlyOne(p.name, team, others, me)?.id === p.id ? his : [];
}
