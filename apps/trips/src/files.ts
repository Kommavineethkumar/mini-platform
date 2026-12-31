// A trip as a file, and calendar files read into a trip. Pure: fileActions.ts writes what comes out of here.
//
// Out: a calendar file (.ics) with what has a day, which reads back the same, and Markdown with everything. In: the calendar files
// airlines, hotels and travel planners give, and any calendar's own export. TripIt's feed is read from memory of its shape: one
// all-day event for each trip, and "[Flight]", "[Lodging]" and the like in the notes of the others.
import type { IcsEvent } from "@mini/bring/ics";
import type { IcsFile, IcsFound, IcsMoment } from "@mini/bring/icsRead";
import { BOOKING_TYPES, BOOKINGS_MAX, type Booking, type BookingType, clip, type Contents, DAYS_MAX, endsOn, lastDayOf, LINE_MAX, NAME_MAX, NOTE_MAX, PLAN_MAX, type PlanItem, plural, type Trip } from "./core";
import { addDays, dayTitle, daysBetween, isTime, MONTHS, rangeText, shortDate } from "./days";
import { readBooking, typeOf } from "./paste";
import { byDue, doneFor } from "./todo";
import { byStart, layOut, TYPE_NAMES, whatText, whenText } from "./plan";

const HOST = "@trips.mini";

// ------------------------------------------------------------------ out

/** The lines above a booking's own note. They are read back only from a file Trips wrote. */
/** Behind the time in the note: over the date line a flight lands the day before it left, and a calendar takes no such event. */
const DAY_BEFORE = "the day before";
const HEADS = { starts: "Starts at ", ends: "Ends at ", code: "Booking code: ", phone: "Phone: " } as const;
/** Under those, for what is still to book: an earlier Trips reads the lines above it as ever, and keeps this one in the note. */
const OPEN = "Not booked yet";

/**
 * What has a day, as events. A time at only one end cannot be told in a calendar, so it stands in the note. `details`: codes,
 * phone numbers and notes of bookings too.
 */
export function tripEvents(trip: Trip, c: Pick<Contents, "plan" | "bookings">, details: boolean): IcsEvent[] {
  const plan = c.plan.flatMap((p): IcsEvent[] => {
    if (!p.day) return [];
    // What came in with an end has it as the first line of its note, so it goes out as long as it came.
    const until = /^Until (\d\d:\d\d)$/.exec(p.note?.split("\n", 1)[0] ?? "")?.[1], end = p.time && isTime(until) && until > p.time ? { end: `${p.day}T${until}` } : {};
    return [{ uid: `plan.${p.id}${HOST}`, title: p.text, start: p.time ? `${p.day}T${p.time}` : p.day, ...end, ...(p.note ? { note: p.note } : {}) }];
  });
  const bookings = [...c.bookings].sort(byStart).flatMap((b): IcsEvent[] => {
    if (!b.from) return [];
    const last = lastDayOf(b), early = !!b.to && b.to < b.from, both = !early && b.fromTime && b.toTime && `${last}${b.toTime}` > `${b.from}${b.fromTime}`;
    // A flight west can land before it left by the clocks of both places: it keeps its start, and the note says the rest.
    const timed = both || (b.fromTime && (!b.to || early));
    const heads = [
      !timed && b.fromTime && HEADS.starts + b.fromTime, !both && (b.toTime || early) && HEADS.ends + [b.toTime, early && DAY_BEFORE].filter(Boolean).join(" "),
      details && b.code && HEADS.code + b.code, details && b.phone && HEADS.phone + b.phone, b.open && OPEN,
    ].filter(Boolean).join("\n");
    const note = [heads, details ? b.note ?? "" : ""].filter(Boolean).join("\n\n");
    return [{
      uid: `booking.${b.type}.${timed && !both ? "open" : "full"}.${b.id}${HOST}`, title: b.title, ...(b.place ? { place: b.place } : {}), ...(note ? { note } : {}),
      ...(timed ? { start: `${b.from}T${b.fromTime}`, ...(both ? { end: `${last}T${b.toTime}` } : {}) } : { start: b.from, end: last }),
    }];
  });
  // The trip as a whole, so a calendar shows it over its days and Trips finds its name again.
  const whole = trip.from && trip.to ? [{ uid: `trip.${trip.id}${HOST}`, title: trip.name, start: trip.from, end: trip.to, ...(trip.places ? { place: trip.places } : {}) }] : [];
  return [...whole, ...bookings, ...plan];
}

/** Words that would be read as Markdown, or as HTML by what shows it, kept as words. */
const plain = (s: string): string => s.replace(/[\\`*_[\]<>#|~]/g, "\\$&");
const under = (s: string): string => plain(s).split("\n").map((l) => (l ? `  ${l}` : "")).join("\n");

/** The whole trip to read or keep: what to do before it, days, ideas, bookings and the packing list. */
export function tripMarkdown(trip: Trip, c: Contents, details: boolean, today: string): string {
  const l = layOut(trip, c, today), blocks: string[] = [`# ${plain(trip.name)}`];
  const head = [trip.from && trip.to ? rangeText(trip.from, trip.to, "0000-01-01") : trip.when, trip.places].filter(Boolean).map((s) => plain(s ?? "")).join(" · ");
  if (head) blocks.push(head);
  if (trip.note) blocks.push(plain(trip.note));
  const line = (e: (typeof l.ideas)[number]): string => {
    const words = [e.time, plain(e.text) + plain(whatText(e))].filter(Boolean).join(" ");
    return `- ${words}${e.kind === "item" && e.note ? `\n${under(e.note)}` : ""}`;
  };
  if (c.todo.length) blocks.push("## To do before you go", [...c.todo].sort(byDue).map((t) => `- [${doneFor(t, trip.team?.self.id) ? "x" : " "}] ${plain(t.text)}${t.day ? ` (by ${shortDate(t.day, t.day.slice(0, 4))})` : ""}`).join("\n"));
  const days = [...l.days.map((d) => ({ day: d.day, title: d.title, entries: d.entries }))];
  for (const e of l.outside) {
    const day = e.day ?? "", at = days.find((d) => d.day === day);
    if (at) at.entries.push(e); else days.push({ day, title: dayTitle(day), entries: [e] });
  }
  for (const d of days.sort((a, b) => (a.day < b.day ? -1 : 1))) if (d.entries.length) blocks.push(`## ${d.title}`, d.entries.map(line).join("\n"));
  if (l.ideas.length) blocks.push("## Ideas", l.ideas.map(line).join("\n"));
  if (c.bookings.length) {
    blocks.push("## Bookings", [...c.bookings].sort(byStart).map((b) => [
      `- **${plain(b.title)}** (${TYPE_NAMES[b.type].toLowerCase()})`, b.open && `  ${OPEN}`, `  ${whenText(b)}`, b.place && `  ${plain(b.place)}`, details && b.code && `  Code: ${plain(b.code)}`, details && b.phone && `  Phone: ${plain(b.phone)}`, details && b.note && under(b.note),
    ].filter(Boolean).join("  \n")).join("\n"));
  }
  const groups = [...new Set(c.packing.map((p) => p.group))];
  if (groups.length) blocks.push("## Packing", ...groups.flatMap((g) => [`### ${plain(g)}`, c.packing.filter((p) => p.group === g).map((p) => `- [${p.packed ? "x" : " "}] ${p.amount > 1 ? `${p.amount} ` : ""}${plain(p.name)}`).join("\n")]));
  return `${blocks.join("\n\n")}\n`;
}

// ------------------------------------------------------------------ in: what an event is

export type LeftReason = "outside" | "cancelled" | "untitled" | "full" | "unread";
export const REASONS: Record<LeftReason, readonly [string, string]> = {
  outside: ["is not on the days of this trip", "are not on the days of this trip"],
  cancelled: ["is cancelled", "are cancelled"],
  untitled: ["has no title", "have no title"],
  full: ["does not fit in one trip", "do not fit in one trip"],
  unread: ["has no day that was understood", "have no day that was understood"],
};

type Bare<T> = Omit<T, "id">;
export type Piece = { uid: string; from: string; to: string; cut: boolean; utc: boolean; repeats: boolean; ownId?: string } & ({ kind: "booking"; booking: Bare<Booking> } | { kind: "item"; item: Bare<PlanItem> });

const cutTo = (s: string, max: number): string => { const one = s.replace(/[\s\p{Cc}]+/gu, " ").trim(); return one.length <= max ? one : `${clip(one, max - 1).trim()}…`; };
const block = (s: string, max: number): string => { const t = s.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "").trim(); return t.length <= max ? t : `${clip(t, max - 1).trim()}…`; };

/** The words travel planners put in square brackets in an event's notes. */
const TAGS: readonly [RegExp, BookingType][] = [
  [/\[(?:flight|air)\]/i, "flight"], [/\[(?:rail|train)\]/i, "train"], [/\[(?:bus|coach|transportation|ground transportation)\]/i, "bus"], [/\[(?:car|car rental)\]/i, "car"],
  [/\[(?:lodging|hotel|accommodation)\]/i, "stay"], [/\[(?:activity|theater|theatre|concert|tour|cruise)\]/i, "ticket"],
];
/** "AA 123 JFK to LAX", "TP1234 LIS-OPO": a flight number and two airports. */
const FLIGHT = /\b(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])\s?\d{1,4}\b.*\b[A-Z]{3}\b\s*(?:to|-|–|→|>|\/)\s*\b[A-Z]{3}\b/;

function typeFor(e: IcsFound): BookingType | null {
  const tag = TAGS.find(([re]) => re.test(e.note) || re.test(`[${e.categories}]`))?.[1];
  if (tag) return tag;
  if (FLIGHT.test(e.title)) return "flight";
  const said = typeOf(e.title);
  if (said) return said;
  // The notes of any meeting can hold such words, so they count only beside a booking code.
  const words = e.note.slice(0, 4000), found = readBooking(words);
  return found.code && found.type ? found.type : null;
}

const sideOf = (m: IcsMoment | undefined): { day?: string; time?: string } => (m ? { day: m.day, ...(m.time ? { time: m.time } : {}) } : {});

/** An event Trips wrote itself, as it was. */
function ownPiece(e: IcsFound): Piece | null {
  const m = /^(?:plan|booking\.([a-z]+)\.(open|full))\.([a-z0-9]{1,60})@trips\.mini$/.exec(e.uid);
  if (!m) return null;
  const start = sideOf(e.start), end = sideOf(e.end), type = BOOKING_TYPES.find((t) => t === m[1]);
  const base = { uid: e.uid, ownId: m[3] ?? "", from: e.start.day, to: e.end?.day ?? e.start.day, cut: false, utc: false, repeats: false };
  if (!m[1]) return { ...base, kind: "item", to: e.start.day, item: { text: cutTo(e.title, LINE_MAX), day: e.start.day, ...(start.time ? { time: start.time } : {}), ...(e.note ? { note: block(e.note, NOTE_MAX) } : {}) } };
  if (!type) return null;
  const booking: Bare<Booking> = { type, title: cutTo(e.title, LINE_MAX), from: e.start.day };
  if (start.time) booking.fromTime = start.time;
  if (m[2] === "full") { if (end.day && end.day > e.start.day) booking.to = end.day; if (end.time) booking.toTime = end.time; }
  const lines = e.note.split("\n"), above = lines.slice(0, [...lines, ""].indexOf(""));
  // Lines of Trips' own stand by themselves, with a blank one under them. Anything else is a note that only begins like one.
  const own = above.every((l) => l.trim() === OPEN || Object.values(HEADS).some((h) => l.startsWith(h)));
  const head = (words: string): string | undefined => { const l = lines[0]; if (!own || !l?.startsWith(words)) return undefined; lines.shift(); return l.slice(words.length).trim(); };
  const starts = head(HEADS.starts), ends = head(HEADS.ends), code = head(HEADS.code), phone = head(HEADS.phone), open = own && lines[0]?.trim() === OPEN && !!lines.shift(), note = block(lines.join("\n"), NOTE_MAX);
  if (isTime(starts)) booking.fromTime = starts;
  const landed = ends?.endsWith(DAY_BEFORE) ? ends.slice(0, -DAY_BEFORE.length).trim() : ends, before = addDays(e.start.day, -1);
  if (isTime(landed)) booking.toTime = landed;
  if (landed !== ends && endsOn(booking, before)) booking.to = before;
  if (open) booking.open = true;
  if (code) booking.code = cutTo(code, NAME_MAX);
  if (phone) booking.phone = cutTo(phone, NAME_MAX);
  if (e.place) booking.place = cutTo(e.place, LINE_MAX);
  if (note) booking.note = note;
  return { ...base, kind: "booking", to: lastDayOf(booking) || base.to, booking };
}

function pieceOf(e: IcsFound): Piece {
  const type = typeFor(e), start = sideOf(e.start), end = sideOf(e.end), last = end.day ?? e.start.day;
  const base = { uid: e.uid, from: e.start.day, to: lastDayOf({ from: e.start.day, to: last }), cut: e.title.length > LINE_MAX || e.note.length > NOTE_MAX, utc: !!e.start.utc, repeats: !!e.repeat };
  const words = [e.note, e.url && !e.note.includes(e.url) ? e.url : ""].filter(Boolean).join("\n\n");
  const title = cutTo(e.title, LINE_MAX), place = cutTo(e.place, LINE_MAX);
  if (type) {
    const found = readBooking(e.note), note = block(words, NOTE_MAX);
    return { ...base, kind: "booking", booking: {
      type, title, from: e.start.day, ...(start.time ? { fromTime: start.time } : {}), ...(endsOn({ type, from: e.start.day }, last) ? { to: last } : {}), ...(end.time ? { toTime: end.time } : {}),
      ...(found.code ? { code: cutTo(found.code, NAME_MAX) } : {}), ...(place ? { place } : {}), ...(found.phone ? { phone: cutTo(found.phone, NAME_MAX) } : {}), ...(note ? { note } : {}),
    } };
  }
  const until = last > e.start.day ? `Until ${dayTitle(last)}${end.time ? `, ${end.time}` : ""}` : end.time && end.time !== start.time ? `Until ${end.time}` : "";
  const note = block([[until, place].filter(Boolean).join("\n"), words].filter(Boolean).join("\n\n"), NOTE_MAX);
  return { ...base, to: e.start.day, kind: "item", item: { text: title, day: e.start.day, ...(start.time ? { time: start.time } : {}), ...(note ? { note } : {}) } };
}

/** Planners give a stay as two events, one for each end. Together they are one booking. What Trips wrote itself is told apart already:
 *  "Check in at the hotel" is a line of the plan there. */
function joinStays(events: readonly IcsFound[]): IcsFound[] {
  const out: IcsFound[] = [], waiting = new Map<string, IcsFound>();
  for (const e of [...events].sort((a, b) => (`${a.start.day}${a.start.time ?? ""}` < `${b.start.day}${b.start.time ?? ""}` ? -1 : 1))) {
    const m = e.uid.endsWith(HOST) ? null : /^check[- ]?(in|out)(?: at)?\s*[:–-]?\s+(\S.*)$/i.exec(e.title), name = m?.[2]?.trim() ?? "";
    if (m?.[1]?.toLowerCase() === "in") {
      const stay = { ...e, title: name, categories: "Lodging" };
      out.push(stay);
      waiting.set(name.toLowerCase(), stay);
      continue;
    }
    const open = m ? waiting.get(name.toLowerCase()) : undefined;
    if (!open || daysBetween(open.start.day, e.start.day) > 90) { out.push(e); continue; }
    open.end = e.start;
    waiting.delete(name.toLowerCase());
  }
  return out;
}

// ------------------------------------------------------------------ in: where it goes

/** A trip the file itself names: TripIt gives each of its trips as one event over all its days. */
export interface Named { name: string; from: string; to: string; places: string }
export interface CalendarRead { pieces: Piece[]; named: Named[]; left: { text: string; reason: LeftReason }[]; more: boolean }

export function readCalendar(file: IcsFile): CalendarRead {
  const out: CalendarRead = { pieces: [], named: [], left: Array.from({ length: file.unread }, () => ({ text: "", reason: "unread" as const })), more: file.more };
  const events: IcsFound[] = [], seen = new Set<string>();
  for (const e of file.events) {
    // The same event twice in one file; one of a series that was moved has the same id on another day.
    const mark = `${e.uid} ${e.start.day} ${e.start.time ?? ""} ${e.uid ? "" : e.title}`;
    if (seen.has(mark)) continue;
    seen.add(mark);
    if (!e.title) { out.left.push({ text: dayTitle(e.start.day), reason: "untitled" }); continue; }
    if (e.cancelled) { out.left.push({ text: e.title, reason: "cancelled" }); continue; }
    events.push(e);
  }
  const within = (e: IcsFound, all: IcsFound): boolean => e !== all && e.start.day >= all.start.day && e.start.day <= (all.end?.day ?? all.start.day);
  const isTrip = (e: IcsFound): boolean => {
    if (e.uid.endsWith(HOST)) return e.uid.startsWith("trip.");
    if (e.start.time || !e.end || e.end.day <= e.start.day) return false;
    return /\btripit\b/i.test(e.note) ? typeFor(e) === null || !TAGS.some(([re]) => re.test(e.note)) : typeFor(e) === null && events.filter((x) => within(x, e) && (x.start.time || typeFor(x))).length >= 2;
  };
  const trips = events.filter(isTrip);
  out.named = trips.slice(0, 30).map((e) => ({ name: cutTo(e.title, NAME_MAX), from: e.start.day, to: e.end?.day ?? e.start.day, places: cutTo(e.place, LINE_MAX) }));
  out.pieces = joinStays(events.filter((e) => !trips.includes(e))).map((e) => ownPiece(e) ?? pieceOf(e));
  return out;
}

/** "Trip in May 2027", for one the file has no name for. */
export const plainName = (day: string): string => `Trip in ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;

export type Where = { kind: "trip"; trip: Trip; contents: Contents; /** The id something came in under before, by the event's own id. */ came: (uid: string) => string | undefined } | { kind: "new"; named?: Named };
export interface Plan {
  /** The new trip, without its id. */
  trip?: Omit<Trip, "id">;
  pieces: Piece[];
  known: number;
  left: CalendarRead["left"];
  /** Set when the events are spread over more days than a trip holds. */
  spread: boolean;
}

export function planCalendar(read: CalendarRead, where: Where): Plan {
  const plan: Plan = { pieces: [], known: 0, left: [...read.left], spread: false };
  const span = where.kind === "trip" ? (where.trip.from && where.trip.to ? { from: where.trip.from, to: where.trip.to } : null) : where.named ?? null;
  const inside = read.pieces.filter((p) => {
    if (!span || (p.from <= span.to && p.to >= span.from)) return true;
    plan.left.push({ text: titleOf(p), reason: "outside" });
    return false;
  });
  const here = where.kind === "trip" ? where.contents : { plan: [], bookings: [] };
  const ids = new Set([...here.plan, ...here.bookings].map((x) => x.id));
  const marks = new Set([...here.plan.map((p) => markOf(p.text, p.day, p.time)), ...here.bookings.map((b) => markOf(b.title, b.from, b.fromTime))]);
  // The same twice in the file itself is one thing given twice, unless its code says that there are two, or Trips wrote both.
  const given = new Set<string>();
  let items = here.plan.length, bookings = here.bookings.length;
  for (const p of inside) {
    const before = where.kind === "trip" && p.uid ? where.came(p.uid) : undefined;
    const mark = p.kind === "item" ? markOf(p.item.text, p.item.day, p.item.time) : markOf(p.booking.title, p.booking.from, p.booking.fromTime);
    if ((before !== undefined && ids.has(before)) || (p.ownId !== undefined && ids.has(p.ownId)) || marks.has(mark)) { plan.known++; continue; }
    const again = `${mark}\n${p.kind === "item" ? "" : p.booking.code ?? ""}`;
    if (p.ownId === undefined && given.has(again)) { plan.known++; continue; }
    given.add(again);
    if (p.kind === "item" ? items >= PLAN_MAX : bookings >= BOOKINGS_MAX) { plan.left.push({ text: titleOf(p), reason: "full" }); continue; }
    if (p.kind === "item") items++; else bookings++;
    plan.pieces.push(p);
  }
  if (where.kind === "new") {
    const days = plan.pieces.flatMap((p) => [p.from, p.to]).sort(), from = where.named?.from ?? days[0], to = where.named?.to ?? days[days.length - 1];
    if (from && to && daysBetween(from, to) >= DAYS_MAX) { plan.spread = true; plan.pieces = []; }
    else if (from && to) plan.trip = { v: 1, name: where.named?.name ?? plainName(from), from, to, ...(where.named?.places ? { places: where.named.places } : {}) };
  }
  return plan;
}
const markOf = (title: string, day = "", time = ""): string => `${day} ${time} ${title.toLowerCase()}`;
export const titleOf = (p: Piece): string => (p.kind === "item" ? p.item.text : p.booking.title);

/** "3 bookings and 5 things on the plan", for the button and the message. */
export function partsWord(pieces: readonly { kind: Piece["kind"] }[]): string {
  const bookings = pieces.filter((p) => p.kind === "booking").length, items = pieces.length - bookings;
  return [bookings ? plural(bookings, "booking") : "", items ? `${plural(items, "thing")} on the plan` : ""].filter(Boolean).join(" and ") || "nothing";
}

export function sampleOf(pieces: readonly Piece[]): string[][] {
  return pieces.slice(0, 6).map((p) => (p.kind === "item"
    ? [p.item.text, `${shortDate(p.from)}${p.item.time ? `, ${p.item.time}` : ""}`, "Plan"]
    : [p.booking.title, `${shortDate(p.from)}${p.booking.fromTime ? `, ${p.booking.fromTime}` : ""}${p.booking.to ? ` to ${shortDate(p.booking.to)}` : ""}`, TYPE_NAMES[p.booking.type]]));
}

/** The trip most of the file belongs to: the one whose days hold the most of it. */
export function bestTrip(read: CalendarRead, trips: readonly Trip[]): Trip | undefined {
  const count = (t: Trip): number => (t.from && t.to ? read.pieces.filter((p) => p.from <= (t.to ?? "") && p.to >= (t.from ?? "")).length : 0);
  return trips.map((t) => ({ t, n: count(t) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || (`${a.t.from}` < `${b.t.from}` ? -1 : 1))[0]?.t;
}
