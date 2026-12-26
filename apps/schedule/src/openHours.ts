// Open hours: "take a time with me". One stretch of a person's own hours, once or every week, cut into short times, in the
// collab room "schedule-open" beside the shared schedule. Nothing is in it until they share it, and it goes when they stop it.
// Pure: OpenHoursView.tsx opens the room and draws.
//
// Which times are taken is written nowhere here. A taken time IS an ordinary shared event, and a time is open while no shared
// event has its owner on it then. So deleting the event, moving it, or never having saved it opens the time again, and there are
// no two records that could come to differ. The event's id is made from the offer and the time (`claimId`), so that two people
// who press the same time write the same entry, and the Portal lets one of them create it.
//
// Whose offer it is comes from `by`, the person the Portal recorded, never from what is written in it. The hours are clock times in
// the owner's own zone, on the owner's calendar: "Tuesdays from 2 to 4" stays that for them when clocks change, and everyone else
// reads the instants on their own clock.
//
// Only me events never leave their computer. `out` is what the owner's own Schedule says instead: times of this offer that are not
// offered, for each computer it is open on, with no reason. The owner is told so before they share.
import { awayOn, type Away } from "./away";
import { busyOf, type SharedBusy } from "./busy";
import { dayLabel, overlaps, takesTimeOf } from "./freeTime";
import { MINUTE, addDays, clock, dayFromKey, dayKey, expandEvents, rangeLabel, startOfDay, type Occurrence, type Person, type ScheduleEvent, type Span, type Stored } from "./model";
import { isZone, readIn } from "./secondClock";
import { NAME_MAX, cut, isRecord, oneLine } from "./talk";
import { reachesOn, worksOn, type WorkHours } from "./workHours";

export const OPEN_ROOM = "schedule-open";
export const EACH = [15, 20, 30, 45, 60] as const;
export const WORDS_MAX = 60;
/** What the person who takes a time may add. It becomes the event's notes. */
export const ASK_MAX = 200;
/** How far ahead times are offered. */
export const AHEAD_DAYS = 56;
const DAY = 1440 * MINUTE;
/** The longest stretch, in minutes, so an offer is never more than 32 times in a day. */
const LONGEST = 480;
/** Offers one person can have at once. */
export const MINE_MAX = 5;
/** Computers one offer keeps `out` for. */
const DEVICES_MAX = 8;
const OUT_MAX = 400;
/** Events made from one time that were moved away from it before it stops being offered. */
const CLAIMS_MAX = 20;

/** `from` and `to`: minutes of the day in `zone`. `day`: the first (or only) day there. `team`: as for the days away (away.ts). */
export interface OpenValue {
  day: string; from: number; to: number; each: number; zone: string; name: string;
  weekly?: true; team?: true; words?: string; out?: Record<string, number[]>;
}
export interface OpenEntry { id: string; value: unknown; by: string; seq?: number; pending?: boolean }
export interface Offer { id: string; /** The part of the id that names it in an event's id. */ key: string; seq: number; pending: boolean; mine: boolean; person: Person; words: string; value: OpenValue }

const minute = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= 1440;
const KEY = /^[a-z0-9]{8,40}$/;

export function openProblem(value: unknown): string | null {
  if (!isRecord(value)) return "This must be an object.";
  const { day, from, to, each, zone, name, words, out } = value;
  if (typeof day !== "string" || dayFromKey(day) === null) return "The day is not valid.";
  if (!(EACH as readonly unknown[]).includes(each) || !minute(from) || !minute(to) || to - from < (each as number) || to - from > LONGEST) return "The hours are not valid.";
  if (typeof zone !== "string" || !zone || zone.length > 64) return "The time zone is not valid.";
  if (typeof name !== "string" || name.length > NAME_MAX) return "This needs a name.";
  if (words !== undefined && (typeof words !== "string" || words.length > WORDS_MAX)) return "The words are too long.";
  if (out === undefined) return null;
  return isRecord(out) && Object.keys(out).length <= DEVICES_MAX && Object.values(out).every((l) => Array.isArray(l) && l.length <= OUT_MAX && l.every((x) => Number.isSafeInteger(x))) ? null : "The times left out are not valid.";
}
/** The room's `validate` option. */
export const validOpen = (_id: string, value: unknown): string | null => openProblem(value);

/** Where this computer keeps its own word for `out` (storage.kv): random, and it says nothing about the computer. */
export const OPEN_DEVICE_KEY = "schedule.open.device.v1";
export const newKey = (): string => crypto.randomUUID().replace(/-/g, "");
export const offerId = (key: string, by: string): string => `${key}~${by}`;
const keyOf = (e: OpenEntry): string | null => {
  if (!e.by || !e.id.endsWith(`~${e.by}`)) return null;
  const key = e.id.slice(0, -e.by.length - 1);
  return KEY.test(key) ? key : null;
};

/** Everyone's offers. Anything malformed, or written under another person's id, is nobody's; somebody who has left offers nothing. */
export function readOffers(entries: readonly OpenEntry[], o: { me: Person; names: ReadonlyMap<string, string>; left?: (id: string) => boolean }): Offer[] {
  return entries.flatMap((e): Offer[] => {
    const key = keyOf(e);
    if (key === null || openProblem(e.value) !== null) return [];
    const value = e.value as OpenValue, mine = e.by === o.me.id;
    if (!isZone(value.zone) || (!mine && value.team && o.left?.(e.by))) return [];
    const name = cut(oneLine(o.names.get(e.by) ?? "") || value.name, NAME_MAX) || "Someone";
    return [{ id: e.id, key, seq: e.seq ?? 0, pending: !!e.pending, mine, person: mine ? o.me : { id: e.by, name }, words: cut(value.words ?? "", WORDS_MAX), value }];
  }).sort((a, b) => a.person.name.localeCompare(b.person.name) || a.value.from - b.value.from || (a.id < b.id ? -1 : 1));
}

// ------------------------------------------------------------------ the times, on the owner's clock

const utcDay = (key: string): number => { const [y = 1970, m = 1, d = 1] = key.split("-").map(Number); return Date.UTC(y, m - 1, d) / DAY; };
const keyOfDay = (day: number): string => new Date(day * DAY).toISOString().slice(0, 10);

/** The instant a clock in `zone` reads this on this day. A time that clocks skip moves forward as they do; of a time they show twice, it is the first. */
export function instantIn(zone: string, day: number, at: number): number {
  const want = day * DAY + at * MINUTE;
  const reads = (ts: number): number => { const r = readIn(ts, zone); return r.day * DAY + (r.hour * 60 + r.minute) * MINUTE; };
  const one = want - (reads(want) - want), two = one - (reads(one) - want);
  const right = [one, two, one - 60 * MINUTE, two - 60 * MINUTE].filter((ts) => reads(ts) === want);
  return right.length > 0 ? Math.min(...right) : Math.max(one, two);
}

/** The stretches of an offer that are not over, soonest first. */
export function stretches(v: OpenValue, now: number): Span[] {
  const until = now + AHEAD_DAYS * DAY, first = utcDay(v.day), out: Span[] = [];
  // The week before today's there: its day can still be going on for the owner.
  const from = v.weekly ? Math.max(0, Math.floor((readIn(now, v.zone).day - first) / 7)) : 0;
  for (let k = from; k <= from + (v.weekly ? AHEAD_DAYS / 7 + 1 : 0); k++) {
    const day = first + k * 7, start = instantIn(v.zone, day, v.from), end = instantIn(v.zone, day, v.to);
    if (end > now && start < until && end > start) out.push({ start, end });
  }
  return out;
}

/** Every time of an offer that has not begun, whether or not it can be had. */
export const timesOf = (v: OpenValue, now: number): Span[] => stretches(v, now).flatMap((s) => {
  const each = v.each * MINUTE;
  return Array.from({ length: Math.floor((s.end - s.start) / each) }, (_, i) => ({ start: s.start + i * each, end: s.start + (i + 1) * each }));
}).filter((s) => s.start > now);

/** What tells whether a time can be had: the shared events, the busy times people share, the days they are away, and the time kept free. */
export interface Around { events: readonly Occurrence[]; shared: readonly SharedBusy[]; away: readonly Away[]; /** The times the team keeps free of meetings. */ kept?: readonly Span[] }
export const eventsAround = (stored: readonly Stored[], now: number): Occurrence[] =>
  expandEvents(stored.filter((s) => !s.private), { start: startOfDay(now), end: addDays(startOfDay(now), AHEAD_DAYS + 2) });

const isBusy = (o: Offer, s: Span, events: readonly Occurrence[]): boolean => events.some((e) => overlaps(e.value, s) && takesTimeOf(e, o.person, o.person));

/** The times of an offer that can be had now. */
export function openTimes(o: Offer, around: Around, now: number): Span[] {
  const out = new Set(Object.values(o.value.out ?? {}).flat());
  const busy = busyOf(around.shared, [o.person]).flatMap((b) => b.spans);
  return timesOf(o.value, now).filter((s) => !out.has(s.start) && !busy.some((b) => overlaps(b, s)) && !isBusy(o, s, around.events) && !(around.kept ?? []).some((k) => overlaps(k, s))
    // The days away are dates: the owner's, as the hours are.
    && !awayOn(around.away, keyOfDay(readIn(s.start, o.value.zone).day)).some((a) => a.person.id === o.person.id));
}

/** The times of this person's offer that an Only me event of theirs covers. */
export const timesOut = (v: OpenValue, onlyMe: readonly Stored[], now: number): number[] => {
  const own = expandEvents([...onlyMe], { start: startOfDay(now), end: addDays(startOfDay(now), AHEAD_DAYS + 2) });
  return timesOf(v, now).filter((s) => own.some((e) => overlaps(e.value, s))).map((s) => s.start);
};

/** The offer with what this computer leaves out, or null when it says that already. Times that have passed go, for every computer. */
export function withOut(v: OpenValue, device: string, starts: readonly number[], now: number): OpenValue | null {
  const had = v.out ?? {};
  if (JSON.stringify((had[device] ?? []).filter((x) => x > now)) === JSON.stringify(starts)) return null;
  const others = Object.entries(had).filter(([d]) => d !== device).map(([d, l]) => [d, l.filter((x) => x > now)] as const).filter(([, l]) => l.length > 0).slice(-(DEVICES_MAX - 1));
  const { out: _was, ...rest } = v, out = Object.fromEntries([...others, ...(starts.length > 0 ? [[device, starts.slice(0, OUT_MAX)] as const] : [])]) as Record<string, number[]>;
  return Object.keys(out).length > 0 ? { ...rest, out } : rest;
}

/** This person's offers whose only day is over. */
export const staleOffers = (entries: readonly OpenEntry[], me: string, now: number): string[] => entries.filter((e) => {
  if (e.by !== me || keyOf(e) === null || e.pending || openProblem(e.value) !== null) return false;
  const v = e.value as OpenValue;
  return !v.weekly && isZone(v.zone) && stretches(v, now - DAY).length === 0;
}).map((e) => e.id);

// ------------------------------------------------------------------ taking one

const claims = (key: string): string => `open-${key}-`;
/**
 * The id of the event that takes a time: the same for everyone who presses it, so the Portal lets one of them create it. An event
 * that was made from this time and moved away keeps its id, and the next one gets the next. Null: that happened too often.
 */
export function claimId(o: Offer, start: number, has: (id: string) => boolean): string | null {
  for (let n = 0; n < CLAIMS_MAX; n++) { const id = `${claims(o.key)}${start.toString(36)}${n ? `-${n}` : ""}`; if (!has(id)) return id; }
  return null;
}
/** The events ahead that were made from this offer. */
export const takenOf = (o: Offer, events: readonly Occurrence[], now: number): Occurrence[] => events.filter((e) => e.value.end > now && e.eventId.startsWith(claims(o.key)));

/** The event: the person who takes the time holds it, and its owner is asked like anyone who is put on an event. */
export function eventFor(o: Offer, s: Span, me: Person, asks: string): ScheduleEvent {
  const names = `${cut(me.name, 24)} and ${cut(o.person.name, 24)}`, notes = asks.trim();
  return { title: o.words ? `${o.words}: ${names}` : names, kind: "meeting", start: s.start, end: s.end, host: me, attendees: [{ id: o.person.id, name: o.person.name }], ...(notes ? { notes } : {}) };
}

// ------------------------------------------------------------------ the form

export interface OpenDraft { words: string; day: string; from: string; to: string; each: string; weekly: boolean }
export type OpenField = "words" | "day" | "from" | "to";
const clockOf = (text: string): number | null => { const m = /^(\d{2}):(\d{2})/.exec(text); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

export const openValue = (d: OpenDraft, o: { zone: string; name: string; team: boolean }): OpenValue => ({
  // Midnight is the end of a day when something ends at it.
  day: d.day, from: clockOf(d.from) ?? 0, to: clockOf(d.to) || 1440, each: Number(d.each), zone: o.zone, name: cut(o.name, NAME_MAX),
  ...(d.weekly ? { weekly: true as const } : {}), ...(o.team ? { team: true as const } : {}), ...(oneLine(d.words) ? { words: oneLine(d.words) } : {}),
});

/** `zone`: the one the hours are in. `mine`: this person's other offers. */
export function draftProblems(d: OpenDraft, o: { now: number; zone: string; mine: readonly Offer[]; hour12: boolean }): Partial<Record<OpenField, string>> {
  const out: Partial<Record<OpenField, string>> = {}, day = dayFromKey(d.day) === null ? null : utcDay(d.day), today = readIn(o.now, o.zone).day;
  if (oneLine(d.words).length > WORDS_MAX) out.words = `Keep it under ${WORDS_MAX} characters.`;
  if (day === null) out.day = "Choose a day.";
  else if (day < today) out.day = "Choose today or a later day.";
  else if (day >= today + AHEAD_DAYS) out.day = `Choose a day in the next ${AHEAD_DAYS / 7} weeks.`;
  if (clockOf(d.from) === null) out.from = "Choose when it starts.";
  if (clockOf(d.to) === null) out.to = "Choose when it ends.";
  if (out.day || out.from || out.to) return out;
  const v = openValue(d, { zone: o.zone, name: "", team: false }), length = v.to - v.from;
  if (length <= 0) out.to = "The end is before the start.";
  else if (length < v.each) out.to = `Leave room for one time of ${v.each} min.`;
  else if (length > LONGEST) out.to = `Choose at most ${LONGEST / 60} hours.`;
  else if (timesOf(v, o.now).length === 0) out.from = "That time has passed. Choose a later one.";
  else if (o.mine.length >= MINE_MAX) out.day = `You can have ${MINE_MAX} at once. Stop one you no longer need.`;
  else {
    const ahead = stretches(v, o.now), over = o.mine.find((m) => stretches(m.value, o.now).some((a) => ahead.some((b) => overlaps(a, b))));
    if (over) out.from = `You already offer times then: ${whenSaid(over.value, o.now, o.hour12)}.`;
  }
  return out;
}

// ------------------------------------------------------------------ changing one

/**
 * What an empty form holds: two hours tomorrow afternoon, or, for somebody who set their working hours, the longest stretch they
 * work on their next working day, as far as one offer can go.
 */
export function blankDraft(now: number, hours?: WorkHours | null): OpenDraft {
  const next = addDays(startOfDay(now), 1), on = hours ? Array.from({ length: 7 }, (_, i) => addDays(next, i)).find((d) => worksOn(d, hours)) : undefined;
  const work = hours && on !== undefined ? reachesOn(hours, new Date(on).getDay()).reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a)) : null;
  return { words: "", day: dayKey(on ?? next), from: clockText(work?.from ?? 14 * 60), to: clockText(work ? Math.min(work.to, work.from + LONGEST) : 16 * 60), each: "30", weekly: false };
}

const clockText = (minutes: number): string => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
/** The form filled in with an offer as it is, on the clock it was made on. One that repeats begins at its next day. */
export function draftOf(v: OpenValue, now: number): OpenDraft {
  const next = v.weekly ? stretches(v, now)[0] : undefined;
  return { words: v.words ?? "", day: next ? keyOfDay(readIn(next.start, v.zone).day) : v.day, from: clockText(v.from), to: clockText(v.to), each: String(v.each), weekly: !!v.weekly };
}

/** Whether two versions of an offer offer the same: what is left out changes by itself, and a name with its person. */
export const sameOffer = (a: OpenValue | null, b: OpenValue | null): boolean => {
  const of = (v: OpenValue | null) => v && JSON.stringify([v.day, v.from, v.to, v.each, v.zone, !!v.weekly, v.words ?? ""]);
  return of(a) === of(b);
};

/** What each computer left out of an offer, for its new times: any of them that touches a time that was left out. */
export function carryOut(was: OpenValue, next: OpenValue, now: number): OpenValue {
  const { out: _none, ...rest } = next, times = timesOf(next, now), each = was.each * MINUTE;
  const out = Object.entries(was.out ?? {}).map(([d, starts]) => [d, times.filter((s) => starts.some((x) => overlaps(s, { start: x, end: x + each }))).map((s) => s.start).slice(0, OUT_MAX)] as const).filter(([, l]) => l.length > 0);
  return out.length > 0 ? { ...rest, out: Object.fromEntries(out) } : rest;
}

/** The times taken from an offer that its hours held, and that the new ones do not. */
export function leftOutside(was: OpenValue, next: OpenValue, taken: readonly Occurrence[], now: number): Occurrence[] {
  const holds = (v: OpenValue) => { const all = stretches(v, now); return (e: Occurrence) => all.some((s) => s.start <= e.value.start && e.value.end <= s.end); };
  const before = holds(was), after = holds(next);
  return taken.filter((e) => before(e) && !after(e)).sort((a, b) => a.value.start - b.value.start);
}
const OUTSIDE_SAID = 2;
/** "The time Ben took, Tue, Feb 6, 2:30 PM, is outside these hours. It stays on the schedule as it is." Empty when there is none. */
export function outsideSaid(out: readonly Occurrence[], me: Person, hour12: boolean): string {
  const said = out.slice(0, OUTSIDE_SAID).map(({ value: v }) => {
    const who = [v.host, ...v.attendees].find((p) => p.id !== me.id);
    return `${dayLabel(v.start)}, ${clock(v.start, hour12)}${who ? ` with ${cut(who.name, 40)}` : ""}`;
  }), more = out.length - said.length;
  if (out.length === 0) return "";
  return out.length === 1 ? `One time that was taken is outside these hours: ${said[0]}. It stays on the schedule as it is.`
    : `${out.length} times that were taken are outside these hours: ${more > 0 ? `${said.join("; ")}; and ${more} more` : said.join("; ")}. They stay on the schedule as they are.`;
}

// ------------------------------------------------------------------ in words

const weekday = (ts: number): string => new Date(ts).toLocaleDateString(undefined, { weekday: "long" });
/** "Every Tuesday, 2 – 4 PM", "Tue, Feb 6, 2 – 4 PM": on the reader's own clock, as the next one is there. */
export function whenSaid(v: OpenValue, now: number, hour12: boolean): string {
  const next = stretches(v, now)[0];
  return !next ? "Over" : `${v.weekly ? `Every ${weekday(next.start)}` : dayLabel(next.start)}, ${rangeLabel(next.start, next.end, hour12)}`;
}
export const timesWord = (n: number): string => `${n} open ${n === 1 ? "time" : "times"}`;

/** Times by the reader's own days, soonest first. */
export function byDay(times: readonly Span[]): { day: string; times: Span[] }[] {
  const out: { day: string; times: Span[] }[] = [];
  for (const s of [...times].sort((a, b) => a.start - b.start)) {
    const day = dayKey(s.start), last = out[out.length - 1];
    if (last?.day === day) last.times.push(s); else out.push({ day, times: [s] });
  }
  return out;
}

/** Another person's offer with what can be had of it. */
export interface Open { offer: Offer; times: Span[] }
/** What one day has to give: "Asha: 3 open", "Asha and Ben: 5 open", "3 people: 9 open". Null when it has nothing. */
export function daySaid(open: readonly Open[], day: number): { text: string; count: number } | null {
  const end = addDays(day, 1), on = open.map((o) => ({ who: o.offer.person, n: o.times.filter((s) => s.start >= day && s.start < end).length })).filter((o) => o.n > 0);
  const names = [...new Map(on.map((o) => [o.who.id, o.who.name])).values()], count = on.reduce((n, o) => n + o.n, 0);
  return count === 0 ? null : { text: `${names.length > 2 ? `${names.length} people` : names.join(" and ")}: ${count} open`, count };
}
