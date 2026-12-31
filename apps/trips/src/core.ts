// What a trip is, and every rule for changing one. Pure: the worker, the view, the launcher and the widget all go by these.
//
// A trip is two stored values. `trip:<id>` is its head (name, dates, places), small, so the list of trips opens quickly however many
// there are. `in:<id>` is what is in it: the plan, the bookings and the packing list, with what was changed or taken out lately,
// so that it can be put back. Changing a trip's dates never touches what is in it: a plan item keeps the day it was given.
//
// A trip a team shares is kept in the same two values, as a copy of what the team's room holds (team.ts), with `team` on its head. The
// person's own packing list, what was taken out, and a code marked `mine` stay between them and this computer.
import { mineKey } from "@mini/sdk/linked";
import { addDays, agoText, aheadText, daysBetween, isDay, isTime, rangeText } from "./days";

export const TRIPS_MAX = 300;
export const DAYS_MAX = 366;
export const PLAN_MAX = 600;
export const BOOKINGS_MAX = 100;
export const PACKING_MAX = 400;
export const BRING_MAX = 100;
export const DATES_MAX = 12;
export const TODO_MAX = 100;
export const FOR_MAX = 50;
export const AMOUNT_MAX = 99;
export const NAME_MAX = 80;
export const LINE_MAX = 200;
export const NOTE_MAX = 2000;
/** What was changed or taken out waits this long to be put back, and at most this many at a time. */
const REMOVED_DAYS = 7;
const REMOVED_MAX = 20;

/** Someone in the workspace, as it knows them. */
export interface Teammate { id: string; name: string }
/** Where a trip is shared, by whom, who `self` is there, and who is going. */
export interface TripTeam {
  scope: string; project: string; place: string; by: Teammate; self: Teammate; going: Teammate[];
  /** Only its name and dates are known here: nobody looked into it on this computer yet. */
  unread?: true;
}

export interface Trip {
  v: 1; id: string; name: string;
  /** Both or neither. */
  from?: string; to?: string;
  /** "Some time in May", for a trip without dates. */
  when?: string;
  places?: string; note?: string;
  team?: TripTeam;
}
/** Without a day it is an idea. On a shared trip, `by`: who added it, `wants`: who wants to do it, and `out`: who of those who go sits it out. */
export interface PlanItem { id: string; text: string; day?: string; time?: string; note?: string; by?: Teammate; wants?: Teammate[]; out?: Teammate[] }

export const BOOKING_TYPES = ["flight", "train", "bus", "car", "stay", "ticket", "other"] as const;
export type BookingType = (typeof BOOKING_TYPES)[number];
export interface Booking {
  id: string; type: BookingType; title: string;
  from?: string; fromTime?: string;
  /** Left out: it ends on the day it starts. */
  to?: string; toTime?: string;
  code?: string; place?: string; phone?: string; note?: string;
  /** On a shared trip: who added it, and who has its code or phone number without sharing it. */
  by?: Teammate; keeper?: Teammate;
  /** On a shared trip: the code and the phone number here are known to this person alone, or only the one it names. */
  mine?: true | "code" | "phone";
  /** On a shared trip: who booked it. Left out: whoever added it. */
  who?: Teammate;
  /** Nobody booked it yet. On a shared trip, `taker`: who will do it (toBook.ts). */
  open?: true; taker?: Teammate;
  /** On a shared trip, for a car with free seats: how many ride in it in all, with those it is for (seats.ts). */
  seats?: number;
  /** On a shared trip: who it is for. Left out: everyone who goes. */
  for?: Teammate[];
}
/** On a shared trip, a thing that one person brings for everyone. Without `who` nobody brings it yet. */
export interface Bring { id: string; name: string; amount: number; packed: boolean; who?: Teammate; by?: Teammate }
/** On a shared trip without dates, days that somebody suggested, and who can make them. */
export interface DateIdea { id: string; from: string; to: string; by?: Teammate; can?: Teammate[] }
/** Something to do before the trip (todo.ts). On a shared trip, `who` does it, or `all`: everyone who goes for themselves, and `did`: who has.
 *  Without either nobody does it yet. */
export interface Todo { id: string; text: string; /** Do it by this day. */ day?: string; done?: true; by?: Teammate; who?: Teammate; all?: true; did?: Teammate[] }
export interface PackItem { id: string; name: string; group: string; amount: number; packed: boolean }
export interface Removed { key: string; on: string; plan: PlanItem[]; bookings: Booking[]; packing: PackItem[]; bring: Bring[]; dates: DateIdea[]; todo: Todo[];
  /** After an edit, which fields of each thing it changed: only those go back. Without it, a thing goes back whole. */
  changed?: Record<string, string[]>;
  /** It was taken back: under the same key it now holds what the take-back replaced. */
  undone?: true;
  /** It was made again after it was taken back. */
  redone?: true;
  /** What the take-back brought back and was not there before it: making the change again takes these out. */
  gone?: string[] }
export interface Contents { v: 1; plan: PlanItem[]; bookings: Booking[]; packing: PackItem[]; bring: Bring[]; dates: DateIdea[]; todo: Todo[]; removed: Removed[] }

/** A sentence for the person; the worker's errors are all of these. */
export const problem = (message: string, code: "invalid_input" | "not_found" | "conflict" | "forbidden" = "invalid_input"): Error => Object.assign(new Error(message), { code });
export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
/** The first `max` letters of `s`, and never half of an emoji: nothing outside this window can read one. */
export const clip = (s: string, max: number): string => s.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
export const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

// ---------------------------------------------------------------- what is stored

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);
/** Only the fields that hold something. */
function some<T extends object>(fields: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> };
}
const day = (v: unknown): string | undefined => (isDay(v) ? v : undefined);
const time = (v: unknown): string | undefined => (isTime(v) ? v : undefined);
const each = <T>(v: unknown, read: (o: Record<string, unknown>, id: string) => T | null): T[] =>
  (Array.isArray(v) ? v : []).flatMap((o) => (isObj(o) && text(o.id) ? (read(o, o.id as string) ?? []) : []));

export const readTeammate = (v: unknown): Teammate | undefined => (isObj(v) && text(v.id) ? { id: v.id as string, name: clip(text(v.name) ?? "Someone", NAME_MAX) } : undefined);
function readTeam(v: unknown): TripTeam | undefined {
  const by = isObj(v) ? readTeammate(v.by) : undefined, self = isObj(v) ? readTeammate(v.self) : undefined;
  if (!isObj(v) || !by || !self || typeof v.scope !== "string") return undefined;
  return {
    scope: v.scope, project: text(v.project) ?? "", place: text(v.place) ?? "your workspace", by, self,
    going: (Array.isArray(v.going) ? v.going : []).flatMap((g) => readTeammate(g) ?? []), ...(v.unread === true ? { unread: true as const } : {}),
  };
}

/** A stored value as a trip, or null when it is not one. Anything odd in it is left out. */
export function readTrip(v: unknown): Trip | null {
  if (!isObj(v) || !text(v.id) || !text(v.name)) return null;
  const dated = isDay(v.from) && isDay(v.to) && v.from <= v.to;
  return { v: 1, id: v.id as string, name: v.name as string, ...(dated ? { from: v.from as string, to: v.to as string } : some({ when: text(v.when) })), ...some({ places: text(v.places), note: text(v.note), team: readTeam(v.team) }) };
}

const readMates = (v: unknown): Teammate[] | undefined => { const all = (Array.isArray(v) ? v : []).flatMap((w) => readTeammate(w) ?? []); return all.length ? all : undefined; };
const readItems = (v: unknown): PlanItem[] => each(v, (o, id) => {
  const words = text(o.text);
  return words ? { id, text: words, ...some({ day: day(o.day), time: time(o.time), note: text(o.note), by: readTeammate(o.by), wants: readMates(o.wants), out: readMates(o.out) }) } : null;
});
const isType = (v: unknown): v is BookingType => (BOOKING_TYPES as readonly unknown[]).includes(v);
/** Whether a booking may end on that day: on a later one, and a flight also the day before. Over the date line it lands before it left, by the calendars of both places. */
export const endsOn = ({ type, from }: Pick<Booking, "type" | "from">, to: string): boolean => !!from && (to > from || (type === "flight" && to === addDays(from, -1)));
/** The later of its two days, as the person's own calendar has them. */
export const lastDayOf = ({ from = "", to = "" }: Pick<Booking, "from" | "to">): string => (to > from ? to : from);
const readBookings = (v: unknown): Booking[] => each(v, (o, id) => {
  const title = text(o.title);
  if (!title) return null;
  const from = day(o.from), to = day(o.to), its = readMates(o.for), type = isType(o.type) ? o.type : "other";
  return {
    id, title, type,
    ...some({ from, fromTime: from && time(o.fromTime), to: to && endsOn({ type, from }, to) ? to : undefined, toTime: from && time(o.toTime) }),
    ...some({ code: text(o.code), place: text(o.place), phone: text(o.phone), note: text(o.note) }),
    ...some({ by: readTeammate(o.by), keeper: readTeammate(o.keeper), mine: o.mine === true || o.mine === "code" || o.mine === "phone" ? o.mine : undefined }),
    ...some({ who: o.open === true ? undefined : readTeammate(o.who), open: o.open === true ? (true as const) : undefined, taker: o.open === true ? readTeammate(o.taker) : undefined, for: its }),
    // An older Trips that makes something else of the car leaves the seats behind.
    ...some({ seats: o.type === "car" && its && Number.isInteger(o.seats) && (o.seats as number) > 0 && (o.seats as number) <= 100 ? (o.seats as number) : undefined }),
  };
});
/** Whether a booking is for `self`: on a shared trip, some are only for others. */
export const isFor = (b: Pick<Booking, "for">, self: string | undefined): boolean => !self || !b.for || b.for.some((p) => p.id === self);
/** Whether `self` sits something on the plan out. What they said is about the thing, so it stays with it on another day. As an idea there
 *  is nothing to sit out: it is quiet there, and counts again once the thing is back on a day. */
export const sitsOut = (p: Pick<PlanItem, "day" | "out">, self: string | undefined): boolean => !!self && !!p.day && !!p.out?.some((w) => w.id === self);
/** What of a trip is this person's to know of when it comes near: without what is only for others, and what they sit out. */
export const forSelf = (c: Contents, self: string | undefined): Contents =>
  c.bookings.every((b) => isFor(b, self)) && !c.plan.some((p) => sitsOut(p, self)) ? c : { ...c, bookings: c.bookings.filter((b) => isFor(b, self)), plan: c.plan.filter((p) => !sitsOut(p, self)) };
const amountOf = (v: unknown): number => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : 1);
const readPacking = (v: unknown): PackItem[] => each(v, (o, id) => {
  const name = text(o.name);
  return name ? { id, name, group: text(o.group) ?? "Other", amount: amountOf(o.amount), packed: o.packed === true } : null;
});
const readBring = (v: unknown): Bring[] => each(v, (o, id) => {
  const name = text(o.name), who = readTeammate(o.who);
  return name ? { id, name, amount: amountOf(o.amount), packed: !!who && o.packed === true, ...some({ who, by: readTeammate(o.by) }) } : null;
});
const readDates = (v: unknown): DateIdea[] => each(v, (o, id) => {
  const from = day(o.from), to = day(o.to);
  return from && to && from <= to && daysBetween(from, to) < DAYS_MAX ? { id, from, to, ...some({ by: readTeammate(o.by), can: readMates(o.can) }) } : null;
});
const readTodo = (v: unknown): Todo[] => each(v, (o, id) => {
  const words = text(o.text), all = o.all === true ? (true as const) : undefined;
  return words ? { id, text: words, ...some({ day: day(o.day), done: !all && o.done === true ? (true as const) : undefined, by: readTeammate(o.by), who: all ? undefined : readTeammate(o.who), all, did: all && readMates(o.did) }) } : null;
});

export function readContents(v: unknown): Contents {
  const o = isObj(v) ? v : {};
  const removed = (Array.isArray(o.removed) ? o.removed : []).flatMap((r) =>
    (isObj(r) && text(r.key) && isDay(r.on) ? [{ key: r.key as string, on: r.on, plan: readItems(r.plan), bookings: readBookings(r.bookings), packing: readPacking(r.packing), bring: readBring(r.bring), dates: readDates(r.dates), todo: readTodo(r.todo), ...(isObj(r.changed) ? { changed: Object.fromEntries(Object.entries(r.changed).flatMap(([id, f]) => (Array.isArray(f) ? [[id, f.filter((k): k is string => typeof k === "string")]] : []))) } : {}), ...(r.undone === true ? { undone: true as const } : {}), ...(r.redone === true ? { redone: true as const } : {}), ...(Array.isArray(r.gone) ? { gone: r.gone.filter((x): x is string => typeof x === "string") } : {}) }] : []));
  return { v: 1, plan: readItems(o.plan), bookings: readBookings(o.bookings), packing: readPacking(o.packing), bring: readBring(o.bring), dates: readDates(o.dates), todo: readTodo(o.todo), removed };
}
export const emptyContents = (): Contents => ({ v: 1, plan: [], bookings: [], packing: [], bring: [], dates: [], todo: [], removed: [] });

// ---------------------------------------------------------------- what a person or the Agent gives

export function line(v: unknown, max: number, what: string): string {
  if (v !== undefined && typeof v !== "string") throw problem(`${what} must be text.`);
  const s = (v ?? "").replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (s.length > max) throw problem(`${what} can be at most ${max} characters. This is ${s.length}.`);
  return s;
}
export function lines(v: unknown, max: number, what: string): string {
  if (v !== undefined && typeof v !== "string") throw problem(`${what} must be text.`);
  const s = (v ?? "").replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "").trim();
  if (s.length > max) throw problem(`${what} can be at most ${max} characters. This is ${s.length}.`);
  return s;
}
/** A day, or "" for none. */
export function parseDay(v: unknown, what: string): string {
  if (v === undefined || v === "") return "";
  if (!isDay(v)) throw problem(`${what} must be a date, like 2027-05-14.`);
  return v;
}
/** Not a date ("12.05.2027") and not the start of a word or a longer number. */
const CLOCK = /^(\d{1,2})(?:[:.h]([0-5]\d))?(h)?(?:\s*([ap])\.?m\.?)?(?![\p{L}\p{N}]|[.:]\d)/iu;
/** Reads the time at the start of `s`: "09:30", "9.30", "9h30", "18h", "9am", "9:30 pm". A bare number is no time. */
export function leadingTime(s: string): { time: string; rest: string } | null {
  const m = CLOCK.exec(s);
  if (!m || !(m[2] || m[3] || m[4])) return null;
  let hour = Number(m[1]);
  if (m[4]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (m[4].toLowerCase() === "p" ? 12 : 0);
  }
  return hour > 23 ? null : { time: `${String(hour).padStart(2, "0")}:${m[2] ?? "00"}`, rest: s.slice(m[0].length) };
}
/** A time, or "" for none. */
export function parseTime(v: unknown, what: string): string {
  if (v === undefined || v === "") return "";
  const t = typeof v === "string" ? leadingTime(v.trim()) : null;
  if (!t || t.rest.trim()) throw problem(`${what} must be a time, like 09:30.`);
  return t.time;
}

/** What was typed quickly, with a capital like the lines around it; "iPad" and "eBike" stay as they are. */
export const written = (words: string): string => (/^\p{Ll}(?!\p{Lu})/u.test(words) ? capital(words) : words);

/** Words before a number that say which one it is: "Room 9 - 11 am" is room 9 at eleven. */
export const WHICH_ONE = "(?:gate|room|platform|terminal|pier|hall|track|bus|tram|line|seat|coach|carriage|stop|flight|floor|no\\.?)";
/** A clear time: "13:00", "9:30 pm", "9pm". A bare number, "9.50" and "5h" are something else as often as not. */
const CLEAR = "\\d{1,2}:[0-5]\\d(?:\\s*[ap]\\.?m\\b\\.?)?|\\d{1,2}\\s*[ap]\\.?m\\b\\.?";
const TO = "\\s*(?:-|–|—|to|until)\\s*";
/** The 9 of "9 - 11 am", unless it says which room or gate. */
const BARE = `(?<!\\b${WHICH_ONE}\\s+)\\d{1,2}(?=${TO}\\d{1,2}(?:[:.][0-5]\\d)?\\s*[ap]\\.?m\\b)`;
const INSIDE = new RegExp(`\\s(?:(?:at|from)\\s+|@\\s*)?(${CLEAR}|${BARE})(?:${TO}(${CLEAR}|\\d{1,2}\\.[0-5]\\d\\s*[ap]\\.?m\\b\\.?))?(?=[\\s,;]|$)`, "gi");
/** After these a time is no start ("check out by 11:00"), and before those it is a length ("2:30 hours"). */
const NO_START = /\b(?:by|before|until|till|after|to|around|about|and|or)\s*$/i, LENGTH = /^\s*(?:h|hrs?|hours?|min(?:ute)?s?)\b/i;
/** The start in "1:00-3pm" is in the afternoon as well: an "am" or "pm" at the end is meant for both, unless the start would then come
 *  after the end. "11 - 1 pm" is from eleven in the morning. */
export function startBefore(start: string, end: string): { time: string; rest: string } | null {
  const last = leadingTime(end), half = /^\d{1,2}(?:[:.]\d\d)?\s*([ap])\.?m\b/i.exec(end)?.[1]?.toLowerCase();
  const bare = half ? /^(\d{1,2})(?![\d:.h]|\s*[ap]\.?m\b)/i.exec(start)?.[1] : undefined;
  const halved = (h: string) => leadingTime(start.replace(/^\d{1,2}(?::\d\d)?/, `$&${h}m`));
  const both = half && (bare || /^[1-9]\d?:\d\d(?!\s*[ap]\.?m)/i.test(start)) ? halved(half) : null;
  if (both && last && both.time < last.time) return both;
  if (!bare) return leadingTime(start);
  return Number(bare) > 12 ? leadingTime(start.replace(/^\d{1,2}/, "$&:00")) : halved(half === "a" ? "p" : "a");
}
/** The one time among the words: "lunch 13:00 at Mario", "Uffizi, 9:00 to 11:00". Null when there is none, or more than one. */
function timeInside(s: string): { time: string; end?: string; words: string } | null {
  const [m, more] = [...s.matchAll(INSIDE)];
  if (!m || more) return null;
  const before = s.slice(0, m.index), after = s.slice(m.index + m[0].length);
  const start = startBefore(m[1] ?? "", m[2] ?? ""), end = m[2] ? leadingTime(m[2]) : null;
  if (!start || (m[2] && !end) || NO_START.test(before) || LENGTH.test(after)) return null;
  return { time: start.time, ...(end ? { end: end.time } : {}), words: `${before.replace(/[\s,;:–—-]+$/, "")}${/^[\s]*[,;]/.test(after) ? "" : " "}${after.trim()}`.trim() };
}

/** One typed line as a plan item: "09:30 train to Pisa", "lunch at 13:00", "9am-11am Uffizi" (the end is kept in the words). */
export function parsePlanLine(typed: string): { text: string; time?: string } {
  const s = line(typed, LINE_MAX, "A plan item");
  const from = new RegExp(`^\\d{1,2}(?=${TO}\\d{1,2}(?:[:.][0-5]\\d)?\\s*[ap]\\.?m\\b)`, "i").exec(s);
  const start = from ? { time: "", rest: s.slice(from[0].length) } : leadingTime(s);
  if (!start) {
    const inside = timeInside(s);
    return inside ? { time: inside.time, text: `${written(inside.words)}${inside.end ? `, until ${inside.end}` : ""}` } : { text: written(s) };
  }
  const dash = /^\s*(?:-|–|—|to\b|until\b)\s*/i.exec(start.rest);
  const end = dash ? leadingTime(start.rest.slice(dash[0].length)) : null;
  const words = (end ?? start).rest.replace(/^[\s,:;–—-]+/, "");
  if (!words || (from && !end)) return { text: s };
  return { time: end && dash ? startBefore(s, start.rest.slice(dash[0].length))?.time ?? start.time : start.time, text: end ? `${written(words)}, until ${end.time}` : written(words) };
}

/** "50 ml shampoo" and "1 kg rice" say how much is in it, not how many. */
const MEASURE = /^\d+\s*(?:m?l|cl|m?g|kg|oz|lbs?|[cm]?m|inch|in|[mg]b|tb|k?wh|mah)\s/i;
/** One typed line as something to pack: "3 socks", "socks x3", "socks 3x", "socks (3)". */
export function parsePackLine(typed: string): { name: string; amount: number } {
  const s = line(typed, NAME_MAX, "An item");
  if (MEASURE.test(s)) return { name: s, amount: 1 };
  const m = /^(\d{1,2})\s*(?:x|×)?\s+(\D.*)$/i.exec(s) ?? /^(.*\S)\s+(\d{1,2})\s?[x×]$/i.exec(s) ?? /^(.*\S)(?:\s+x|\s*×)\s?(\d{1,2})$/i.exec(s) ?? /^(.*\S)\s*\((\d{1,2})\)$/.exec(s);
  if (!m) return { name: written(s), amount: 1 };
  const [name, n] = /^\d/.test(s) ? [m[2], m[1]] : [m[1], m[2]];
  const amount = Number(n);
  return amount > 0 && name?.trim() ? { name: written(name.trim()), amount } : { name: s, amount: 1 };
}

export interface TripFields { name?: unknown; from?: unknown; to?: unknown; when?: unknown; places?: unknown; note?: unknown }
/** The fields given in `f`, checked, over `base`. A field left out keeps what it was; an empty one is taken away. */
export function withTrip(base: Trip, f: TripFields): Trip {
  const next: Trip = { ...base };
  const put = (k: "when" | "places" | "note", v: string) => { if (v) next[k] = v; else delete next[k]; };
  if (f.name !== undefined) next.name = line(f.name, NAME_MAX, "The name");
  if (!next.name) throw problem("Give the trip a name, like “Tuscany”.");
  if (f.places !== undefined) put("places", line(f.places, LINE_MAX, "The places"));
  if (f.note !== undefined) put("note", lines(f.note, NOTE_MAX, "The note"));
  if (f.when !== undefined) put("when", line(f.when, NAME_MAX, "When it is"));
  if (f.from !== undefined || f.to !== undefined) {
    const from = f.from === undefined ? (base.from ?? "") : parseDay(f.from, "The first day");
    const to = f.to === undefined ? (base.to ?? "") : parseDay(f.to, "The last day");
    if (!from) {
      if (f.to) throw problem("Give the first day of the trip too.");
      delete next.from; delete next.to;
    } else {
      next.from = from; next.to = to || from;
      if (next.to < from) throw problem("The last day is before the first one. Change one of them.");
      if (daysBetween(from, next.to) >= DAYS_MAX) throw problem(`A trip can be at most ${DAYS_MAX} days long.`);
    }
  }
  if (next.from) delete next.when;
  return next;
}

export interface PlanFields { text?: unknown; day?: unknown; time?: unknown; note?: unknown }
export function withPlan(base: PlanItem, f: PlanFields): PlanItem {
  const next: PlanItem = { ...base };
  const put = (k: "day" | "time" | "note", v: string) => { if (v) next[k] = v; else delete next[k]; };
  if (f.text !== undefined) next.text = line(f.text, LINE_MAX, "A plan item");
  if (!next.text) throw problem("Say what it is, like “09:30 train to Pisa”.");
  if (f.day !== undefined) put("day", parseDay(f.day, "The day"));
  if (f.time !== undefined) put("time", parseTime(f.time, "The time"));
  if (f.note !== undefined) put("note", lines(f.note, NOTE_MAX, "The note"));
  return next;
}

/** What a person does not type into a booking. */
type NotTyped = "id" | "by" | "keeper" | "mine" | "who" | "open" | "taker" | "for" | "seats";
export type BookingFields = { [K in Exclude<keyof Booking, NotTyped>]?: unknown };
export function withBooking(base: Booking, f: BookingFields): Booking {
  const next: Booking = { ...base };
  const put = (k: Exclude<keyof Booking, NotTyped | "type" | "title">, v: string) => { if (v) next[k] = v; else delete next[k]; };
  if (f.type !== undefined) {
    if (!isType(f.type)) throw problem("Say what it is: a flight, train, bus, car, stay, ticket or other.");
    next.type = f.type;
  }
  if (f.title !== undefined) next.title = line(f.title, LINE_MAX, "The title");
  if (!next.title) throw problem("Give the booking a title, like “Hotel Giotto” or “Flight to Pisa”.");
  if (f.from !== undefined) put("from", parseDay(f.from, "The start day"));
  if (f.to !== undefined) put("to", parseDay(f.to, "The end day"));
  if (f.fromTime !== undefined) put("fromTime", parseTime(f.fromTime, "The start time"));
  if (f.toTime !== undefined) put("toTime", parseTime(f.toTime, "The end time"));
  if (!next.from && (next.to || next.fromTime || next.toTime)) throw problem("Give the start day too.");
  if (next.from && next.to && next.to < next.from && !endsOn(next, next.to)) throw problem("It ends before it starts. Change one of the days.");
  // No check of the times on one day: a flight west can land before it left, by the clocks of both places.
  if (next.to === next.from) delete next.to;
  if (f.code !== undefined) put("code", line(f.code, NAME_MAX, "The booking code"));
  if (f.place !== undefined) put("place", line(f.place, LINE_MAX, "The address or place"));
  if (f.phone !== undefined) put("phone", line(f.phone, NAME_MAX, "The phone number"));
  if (f.note !== undefined) put("note", lines(f.note, NOTE_MAX, "The note"));
  return next;
}

export interface PackFields { name?: unknown; amount?: unknown; group?: unknown }
export function withPack(base: PackItem, f: PackFields): PackItem {
  const next: PackItem = { ...base };
  if (f.name !== undefined) next.name = line(f.name, NAME_MAX, "An item");
  if (!next.name) throw problem("Say what to pack, like “3 socks”.");
  if (f.group !== undefined) next.group = line(f.group, 40, "The group") || "Other";
  if (f.amount !== undefined) {
    if (!Number.isInteger(f.amount) || (f.amount as number) < 1 || (f.amount as number) > AMOUNT_MAX) throw problem(`How many can be from 1 to ${AMOUNT_MAX}.`);
    next.amount = f.amount as number;
  }
  return next;
}
export function withBring(base: Bring, f: Pick<PackFields, "name" | "amount">): Bring {
  const { name, amount } = withPack({ ...base, group: "" }, f);
  return { ...base, name, amount };
}
/** What this person packs of what the group brings, as things of their own. */
export const bringsOf = (bring: readonly Bring[], self: string | undefined): PackItem[] => bring.filter((b) => b.who && b.who.id === self).map(asPack);
const asPack = ({ id, name, amount, packed }: Bring): PackItem => ({ id, name, group: "For everyone", amount, packed });
/** What stays on this person's own packing list when a trip is not shared any more: what they said they bring, and what nobody did. */
export const keptOf = (bring: readonly Bring[], self: string | undefined): PackItem[] => bring.filter((b) => !b.who || b.who.id === self).map(asPack);

// ---------------------------------------------------------------- taking out and putting back

/** Ids start with the moment they were made, so putting one back in order is sorting. */
const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Keeps things as they are now under `key`, before they are changed or taken out, so that `putBack` can bring them back. */
export function setAside(c: Contents, ids: readonly string[], key: string, today: string): Contents {
  const wanted = new Set(ids);
  const of = <T extends { id: string }>(all: T[]) => all.filter((x) => wanted.has(x.id));
  const kept = c.removed.filter((r) => daysBetween(r.on, today) <= REMOVED_DAYS).slice(0, REMOVED_MAX - 1);
  return { ...c, removed: [{ key, on: today, plan: of(c.plan), bookings: of(c.bookings), packing: of(c.packing), bring: of(c.bring), dates: of(c.dates), todo: of(c.todo) }, ...kept] };
}
/** Takes out everything with one of these ids, and says what that was. */
export function takeOut(c: Contents, ids: readonly string[], key: string, today: string): { contents: Contents; names: string[] } {
  const kept = setAside(c, ids, key, today), [r] = kept.removed;
  const names = r ? [...r.plan.map((x) => x.text), ...r.bookings.map((x) => x.title), ...[...r.packing, ...r.bring].map((x) => x.name), ...r.dates.map((x) => rangeText(x.from, x.to, today)), ...r.todo.map((x) => x.text)] : [];
  if (!names.length) throw problem("That is not in this trip any more.", "not_found");
  const gone = new Set(ids);
  const left = <T extends { id: string }>(all: T[]) => all.filter((x) => !gone.has(x.id));
  return { contents: { ...kept, plan: left(c.plan), bookings: left(c.bookings), packing: left(c.packing), bring: left(c.bring), dates: left(c.dates), todo: left(c.todo) }, names };
}
/** Fields that only mean something together: who does a thing and whether it is done, or a code and whose it is. */
const TOGETHER = [["who", "all", "done", "did", "packed"], ["open", "taker", "by"], ["code", "phone", "mine", "keeper"]];
const LISTS = ["plan", "bookings", "packing", "bring", "dates", "todo"] as const;
/** Notes what an edit changed of the things that `setAside` kept under `key`, so that its undo leaves alone what is changed later. */
export function noteChanged(c: Contents, key: string): Contents {
  const changed: Record<string, string[]> = {};
  const removed = c.removed.map((r) => {
    if (r.key !== key) return r;
    for (const list of LISTS) for (const was of r[list] as { id: string }[]) {
      const now = (c[list] as { id: string }[]).find((x) => x.id === was.id) as Record<string, unknown> | undefined, then = was as unknown as Record<string, unknown>;
      if (!now) continue;
      const of = [...new Set([...Object.keys(then), ...Object.keys(now)])].filter((k) => JSON.stringify(then[k]) !== JSON.stringify(now[k]));
      // A tick by itself is one field. Whose thing it is takes the tick along.
      changed[was.id] = [...new Set(of.flatMap((k) => (k === "done" || k === "packed" ? [k] : TOGETHER.find((t) => t.includes(k)) ?? [k])))];
    }
    return { ...r, changed };
  });
  return { ...c, removed };
}
export function putBack(c: Contents, key: string): Contents {
  const r = c.removed.find((x) => x.key === key);
  if (!r) throw problem("It can no longer be brought back.", "not_found");
  const back = <T extends { id: string }>(was: T, now: T | undefined): T => {
    const fields = r.changed?.[was.id];
    if (!now || !fields) return was;
    const kept = Object.entries(now).filter(([k]) => !fields.includes(k)), old = Object.entries(was).filter(([k]) => fields.includes(k));
    return Object.fromEntries([...kept, ...old]) as unknown as T;
  };
  const join = <T extends { id: string }>(all: T[], had: T[]) => [...all.filter((a) => !had.some((b) => b.id === a.id)), ...had.map((b) => back(b, all.find((a) => a.id === b.id)))].sort(byId);
  // A thing is on one packing list: the person's own, or the one for everyone.
  const off = <T extends { id: string }>(all: T[], other: readonly { id: string }[]) => all.filter((a) => !other.some((o) => o.id === a.id));
  return full({ v: 1, plan: join(c.plan, r.plan), bookings: join(c.bookings, r.bookings), packing: join(off(c.packing, r.bring), r.packing), bring: join(off(c.bring, r.packing), r.bring), dates: join(c.dates, r.dates), todo: join(c.todo, r.todo), removed: c.removed.filter((x) => x !== r) });
}
/** Takes a change back, or with `again` makes one again that was taken back. What this replaces is kept under the same key, so it can go either way. */
export function turnBack(c: Contents, key: string, again: boolean, today: string): Contents {
  const r = c.removed.find((x) => x.key === key);
  if (!r || !!r.undone !== again) throw problem(again ? "That change can no longer be made again." : "It can no longer be brought back.", "not_found");
  const out = new Set(r.gone), ids = LISTS.flatMap((l) => r[l].map((x) => x.id)), here = new Set(LISTS.flatMap((l) => c[l].map((x) => x.id)));
  // The newest change is first. One after this one that wrote the same field stays, and so does a thing that was taken out since.
  const later = c.removed.slice(0, c.removed.indexOf(r)).filter((x) => !x.undone && !(again && x.redone));
  for (const [id, fields] of Object.entries(r.changed ?? {})) {
    if (!here.has(id)) throw problem("That was taken out since, so nothing was changed.", "conflict");
    if (later.some((x) => x.changed?.[id]?.some((f) => fields.includes(f)))) throw problem("That was changed again since, so it was left as it is.", "conflict");
  }
  const [now] = setAside(c, [...ids, ...out], key, today).removed, next = putBack(c, key), gone = ids.filter((id) => !here.has(id));
  const left = <T extends { id: string }>(all: T[]) => all.filter((x) => !out.has(x.id));
  const turned: Removed = { ...(now as Removed), ...(again ? { redone: true } : { undone: true }), ...(gone.length ? { gone } : {}) };
  return noteChanged({ v: 1, plan: left(next.plan), bookings: left(next.bookings), packing: left(next.packing), bring: left(next.bring), dates: left(next.dates), todo: left(next.todo), removed: [turned, ...next.removed] }, key);
}
/** The same contents, or a sentence when there is more than a trip holds. */
export function full(c: Contents): Contents {
  if (c.plan.length > PLAN_MAX) throw problem(`A plan holds at most ${PLAN_MAX} items. Delete some first.`, "conflict");
  if (c.bookings.length > BOOKINGS_MAX) throw problem(`A trip holds at most ${BOOKINGS_MAX} bookings. Delete some first.`, "conflict");
  if (c.packing.length > PACKING_MAX) throw problem(`A packing list holds at most ${PACKING_MAX} things. Delete some first.`, "conflict");
  if (c.bring.length > BRING_MAX) throw problem(`There can be at most ${BRING_MAX} things for everyone. Delete some first.`, "conflict");
  if (c.dates.length > DATES_MAX) throw problem(`There can be at most ${DATES_MAX} suggested dates. Delete some first.`, "conflict");
  if (c.todo.length > TODO_MAX) throw problem(`There can be at most ${TODO_MAX} things to do. Delete some first.`, "conflict");
  return c;
}

/** What goes along when a trip moves by `days`: what is on the plan, what is still to book, and what to do before it by a day. What is
 *  booked has its dates from somebody else, and what is done keeps the day it was due. `only`: the ids of the only things to move. */
export function movedAlong(c: Contents, days: number, only?: readonly string[]): { contents: Contents; moved: string[] } {
  const moved: string[] = [];
  const goes = (id: string): boolean => {
    if (only && !only.includes(id)) return false;
    moved.push(id);
    return true;
  };
  if (!days) return { contents: c, moved };
  return {
    contents: {
      ...c,
      plan: c.plan.map((p) => (p.day && goes(p.id) ? { ...p, day: addDays(p.day, days) } : p)),
      bookings: c.bookings.map((b) => (b.open && b.from && goes(b.id) ? { ...b, from: addDays(b.from, days), ...(b.to ? { to: addDays(b.to, days) } : {}) } : b)),
      todo: c.todo.map((t) => (t.day && (only || !t.done) && goes(t.id) ? { ...t, day: addDays(t.day, days) } : t)),
    },
    moved,
  };
}

/** The trip once more, from `from` on: its plan day for day, its packing list and what to do before it with nothing ticked, and of its bookings only what was still to book. Nobody is on any of it. */
export function duplicate(trip: Trip, c: Contents, id: string, name: string, from: string, newId: (n: number) => string): { trip: Trip; contents: Contents } {
  const by = trip.from && from ? daysBetween(trip.from, from) : null;
  const copy: Trip = { v: 1, id, name, ...some({ places: trip.places, note: trip.note }) };
  if (from) { copy.from = from; copy.to = trip.from && trip.to ? addDays(from, daysBetween(trip.from, trip.to)) : from; }
  let n = 0;
  // Without a first day there is no day to put a plan item on: in the order of the plan, they become ideas.
  const plan = (by === null ? [...c.plan].sort((a, b) => (`${a.day ?? "9"} ${a.time ?? "99"}` < `${b.day ?? "9"} ${b.time ?? "99"}` ? -1 : 1)) : c.plan)
    .map(({ day: on, by: _by, wants: _wants, out: _out, ...rest }): PlanItem => ({ ...rest, id: newId(n++), ...(on && by !== null ? { day: addDays(on, by) } : {}) }));
  const bookings = c.bookings.filter((b) => b.open).map(({ type, title, from: start, to, fromTime, toTime, place, note }): Booking => ({
    id: newId(n++), type, title, ...some({ place, note }), ...(start && by !== null ? some({ from: addDays(start, by), fromTime, to: to && addDays(to, by), toTime }) : {}), open: true,
  }));
  const todo = c.todo.map(({ text, day: due }): Todo => ({ id: newId(n++), text, ...(due && by !== null ? { day: addDays(due, by) } : {}) }));
  return { trip: copy, contents: { ...emptyContents(), plan, bookings, todo, packing: [...c.packing, ...keptOf(c.bring, trip.team?.self.id)].slice(0, PACKING_MAX).map((p) => ({ ...p, id: newId(n++), packed: false })) } };
}

// ---------------------------------------------------------------- trips as every place shows them

export type Status = "now" | "ahead" | "open" | "past";
/** Fields with nothing in them are left out. */
export interface TripRow {
  id: string; name: string; status: Status;
  /** In words: "In 9 days", "Day 3 of 8", "Some time in May", "Ended 5 weeks ago". */
  when: string;
  /** "14 to 21 May" */
  dates?: string;
  from?: string; to?: string; days?: number; places?: string; note?: string;
  /** For a trip a team shares. */
  shared?: SharedRow;
}
export interface SharedRow {
  /** "Mini HQ", or "the project Launch". */
  with: string;
  by: string; /** The person shared it themselves. */ mine: boolean;
  /** Whether the person is going, and the names of the others who are. */
  iGo: boolean; going: string[];
  unread?: true;
}

const sharedRow = ({ place, by, self, going, unread }: TripTeam): SharedRow => ({
  with: place, by: by.name, mine: by.id === self.id, iGo: going.some((g) => g.id === self.id), going: going.filter((g) => g.id !== self.id).map((g) => g.name), ...(unread ? { unread } : {}),
});
/** A trip others in the team are planning. It never stands for "my trip". */
export const isTheirs = (r: Pick<TripRow, "shared">): boolean => !!r.shared && !r.shared.iGo;
/** Whether a trip can be the one that is on or comes next. */
export const isAhead = (r: Pick<TripRow, "shared" | "status"> | undefined): boolean => !!r && r.status !== "past" && !isTheirs(r);

/** How a trip that has no days and says nothing about them reads. Kept nowhere: it is only shown. */
export const NO_DATES = "No dates yet";

export function rowOf(t: Trip, today: string): TripRow {
  const base = { id: t.id, name: t.name, ...some({ places: t.places, note: t.note, shared: t.team && sharedRow(t.team) }) };
  if (!t.from || !t.to) return { ...base, status: "open", when: t.when ?? NO_DATES };
  const days = daysBetween(t.from, t.to) + 1;
  const dated = { ...base, dates: rangeText(t.from, t.to, today), from: t.from, to: t.to, days };
  if (today < t.from) return { ...dated, status: "ahead", when: capital(aheadText(t.from, today)) };
  if (today > t.to) return { ...dated, status: "past", when: `Ended ${agoText(t.to, today)}` };
  return { ...dated, status: "now", when: days === 1 ? "Today" : `Day ${daysBetween(t.from, today) + 1} of ${days}` };
}

/** What a trip is called in a link (`mini.shared`, `trips.linked.items.v1`). The person's own keeps one key, whether they share it or not; one that a teammate shares has the key that everyone has for it. */
export const linkKey = (r: Pick<TripRow, "id" | "shared">): string => (r.shared && !r.shared.mine ? r.id : mineKey(r.id));

const ORDER: Record<Status, number> = { now: 0, ahead: 1, open: 2, past: 3 };
/** The one that is on, then the next ones by date, then those without dates, then past ones, the latest first. Trips the person is
 *  not going on come after all of them. */
export function compareTrips(a: TripRow, b: TripRow): number {
  if (isTheirs(a) !== isTheirs(b)) return isTheirs(a) ? 1 : -1;
  if (a.status !== b.status) return ORDER[a.status] - ORDER[b.status];
  const [x, y] = a.status === "now" ? [a.to, b.to] : a.status === "past" ? [b.to, a.to] : [a.from, b.from];
  if (x !== y) return (x ?? "") < (y ?? "") ? -1 : 1;
  return byId(a, b);
}

/** The trip a person means: by id, by name, or, when nothing is said, the one that is on or comes next. */
export function findTrip(rows: readonly TripRow[], ref: unknown): TripRow {
  if (ref !== undefined && typeof ref !== "string") throw problem("Say which trip, by its name.");
  const q = (ref ?? "").trim();
  const sorted = [...rows].sort(compareTrips);
  if (!q) {
    const first = sorted[0];
    if (!first) throw problem("There are no trips yet. Add one first.", "not_found");
    if (first.status === "past" || isTheirs(first)) throw problem("No trip is coming up. Say which one, by its name.");
    return first;
  }
  const byRef = sorted.find((r) => r.id === q);
  if (byRef) return byRef;
  return pickByName(sorted, q, "trip", (r) => (r.dates ? `“${r.name}” (${r.dates})` : `“${r.name}”`));
}

/** The exact name, else the only one that holds every word of it. */
export function pickByName<T extends { name: string }>(all: readonly T[], name: string, what: string, say: (t: T) => string = (t) => `“${t.name}”`): T {
  const low = name.trim().toLowerCase(), words = low.split(/\s+/);
  const exact = all.filter((x) => x.name.toLowerCase() === low);
  const hits = exact.length ? exact : all.filter((x) => { const n = x.name.toLowerCase(); return words.every((w) => n.includes(w)); });
  const only = hits[0];
  if (!only) throw problem(`There is no ${what} called “${name.trim()}”.`, "not_found");
  if (hits.length === 1) return only;
  throw problem(`Several fit “${name.trim()}”: ${hits.slice(0, 5).map(say).join(", ")}${hits.length > 5 ? ` and ${hits.length - 5} more` : ""}. Say which one.`, "conflict");
}
