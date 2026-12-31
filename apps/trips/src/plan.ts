// The plan of a trip, day by day: its own items and, on their days, the bookings. Pure.
import { capital, clip, lastDayOf, sitsOut, type Booking, type BookingType, type Contents, type PlanItem, type Trip, type TripRow } from "./core";
import { addDays, dayTitle, isTime } from "./days";
import { names } from "./people";
import { dueText, type Due } from "./todo";

export const TYPE_NAMES: Record<BookingType, string> = { flight: "Flight", train: "Train", bus: "Bus", car: "Car", stay: "Stay", ticket: "Ticket", other: "Other" };
/** What happens at the start of a booking, and at its end. */
const MOMENTS: Record<BookingType, readonly [string, string]> = {
  flight: ["leaves", "arrives"], train: ["leaves", "arrives"], bus: ["leaves", "arrives"],
  car: ["pick up", "give back"], stay: ["check in", "check out"], ticket: ["starts", "ends"], other: ["starts", "ends"],
};
export const momentsOf = (type: BookingType): { start: string; end: string } => ({ start: capital(MOMENTS[type][0]), end: capital(MOMENTS[type][1]) });

/** One line of the plan. A booking stands on the day it starts and again on the day it ends; it is changed under Bookings. */
export interface Entry {
  kind: "item" | "booking"; id: string; text: string;
  day?: string; time?: string; note?: string;
  type?: BookingType;
  /** What happens with a booking then: "Check in", "Leaves, arrives 12:40". */
  what?: string;
  code?: string; place?: string;
  /** A booking that nobody made yet. */
  open?: true;
  /** On a shared trip, for a booking that is not for everyone: whether it is for the person, and the names of the others it is for. */
  forYou?: true; forOthers?: string[];
  /** On a shared trip, the teammate who put it on the plan. */
  addedBy?: string;
  /** On a shared trip, for an idea: whether the person wants to do it, and the names of the others who do. */
  iWant?: true; wants?: string[];
  /** On a shared trip, for something on a day: whether the person sits it out, and the names of the others who do. */
  iSitOut?: true; sitOut?: string[];
}
export interface Day { day: string; title: string; number: number; today: boolean; past: boolean; entries: Entry[] }
export interface Layout { days: Day[]; /** With a day that is not one of the trip's. */ outside: Entry[]; ideas: Entry[] }

function bookingEntries(b: Booking, self: string | undefined): Entry[] {
  if (!b.from) return [];
  const [starts, ends] = MOMENTS[b.type];
  const base = { kind: "booking" as const, id: b.id, text: b.title, type: b.type, ...(b.code ? { code: b.code } : {}), ...(b.place ? { place: b.place } : {}), ...(b.open ? { open: true as const } : {}), ...whom(b, self) };
  // A ticket for one day needs no "starts": its time says so.
  const happens = [b.to || !["ticket", "other"].includes(b.type) ? starts : "", !b.to && b.toTime ? `${ends} ${b.toTime}` : ""].filter(Boolean).join(", ");
  const first: Entry = { ...base, day: b.from, ...(b.fromTime ? { time: b.fromTime } : {}), ...(happens ? { what: capital(happens) } : {}) };
  return b.to ? [first, { ...base, day: b.to, ...(b.toTime ? { time: b.toTime } : {}), what: capital(ends) }] : [first];
}

/** Who a booking is for, as `self` reads it. Nothing for one that is for everyone. */
function whom(b: Booking, self: string | undefined): Pick<Entry, "forYou" | "forOthers"> {
  if (!b.for || !self) return {};
  const others = b.for.filter((p) => p.id !== self).map((p) => p.name);
  return { ...(others.length < b.for.length ? { forYou: true as const } : {}), ...(others.length ? { forOthers: others } : {}) };
}
/** What happens with an entry then, or that it is not booked yet: until it is, that matters more. */
export const whatOf = (e: Pick<Entry, "open" | "what">): string | undefined => (e.open ? "Not booked yet" : e.what);
/** The same behind its title, in a text: " (check in, not booked yet)". */
export const whatText = (e: Pick<Entry, "open" | "what">): string => { const all = [e.what?.toLowerCase(), e.open && "not booked yet"].filter(Boolean); return all.length ? ` (${all.join(", ")})` : ""; };
/** "For you and Ben", or nothing when it is for everyone. */
export const forText = ({ forYou, forOthers = [] }: Pick<Entry, "forYou" | "forOthers">): string => (forYou || forOthers.length ? `For ${names([...(forYou ? ["you"] : []), ...forOthers])}` : "");

/** By time; what has none comes after, in the order it was added. */
const byTime = (a: Entry, b: Entry): number => { const x = a.time ?? "99", y = b.time ?? "99"; return x < y ? -1 : x > y ? 1 : 0; };
const byDay = (a: Entry, b: Entry): number => { const x = a.day ?? "", y = b.day ?? ""; return x < y ? -1 : x > y ? 1 : byTime(a, b); };

/** Who wants an idea, as `self` reads it. Once it is on a day, that is settled. */
function wantedBy({ day, wants = [] }: PlanItem, self: string | undefined): Pick<Entry, "iWant" | "wants"> {
  if (day || !self) return {};
  const others = wants.filter((w) => w.id !== self).map((w) => w.name);
  return { ...(others.length < wants.length ? { iWant: true as const } : {}), ...(others.length ? { wants: others } : {}) };
}
/** Who sits something out, as `self` reads it. */
function satOutBy(item: PlanItem, self: string | undefined): Pick<Entry, "iSitOut" | "sitOut"> {
  if (!item.day || !self) return {};
  const others = (item.out ?? []).filter((w) => w.id !== self).map((w) => w.name);
  return { ...(sitsOut(item, self) ? { iSitOut: true as const } : {}), ...(others.length ? { sitOut: others } : {}) };
}
/** "Asha sits this out", "You and Ben sit this out", or nothing when nobody does. */
export function sitText({ iSitOut, sitOut = [] }: Pick<Entry, "iSitOut" | "sitOut">): string {
  const all = [...(iSitOut ? ["you"] : []), ...sitOut];
  return all.length ? `${capital(names(all))} ${all.length === 1 && !iSitOut ? "sits" : "sit"} this out` : "";
}
export const wanting = (e: Pick<Entry, "iWant" | "wants">): number => (e.wants?.length ?? 0) + (e.iWant ? 1 : 0);

/** `self`: who the person is on a shared trip. The ideas that most of them want come first. */
export function layOut(trip: Pick<Trip, "from" | "to">, c: Pick<Contents, "plan" | "bookings">, today: string, self?: string): Layout {
  const all: Entry[] = [...c.bookings.flatMap((b) => bookingEntries(b, self)), ...c.plan.map((item): Entry => { const { by, wants: _wants, out: _out, ...p } = item; return { kind: "item", ...p, ...(by ? { addedBy: by.name } : {}), ...wantedBy(item, self), ...satOutBy(item, self) }; })];
  const on = new Map<string, Entry[]>();
  const outside: Entry[] = [], ideas: Entry[] = [];
  const { from, to } = trip;
  for (const e of all) {
    if (!e.day) ideas.push(e);
    else if (!from || !to || e.day < from || e.day > to) outside.push(e);
    else on.set(e.day, [...(on.get(e.day) ?? []), e]);
  }
  const days: Day[] = [];
  for (let day = from, number = 1; day && to && day <= to; day = addDays(day, 1), number++) {
    days.push({ day, title: dayTitle(day), number, today: day === today, past: day < today, entries: (on.get(day) ?? []).sort(byTime) });
  }
  return { days, outside: outside.sort(byDay), ideas: ideas.sort((a, b) => wanting(b) - wanting(a)) };
}

/** What comes next from `today`, `now` on: the next time of today, else something of today without one, else the first of a later day. */
export function nextEntries(l: Layout, today: string, now: string, many = 1): Entry[] {
  const ahead = l.days.filter((d) => d.day >= today).flatMap((d) => (d.today ? d.entries.filter((e) => !e.time || e.time >= now) : d.entries));
  return ahead.slice(0, many);
}

/** The bookings in the order they are needed: by when they start, those without a day last. */
export const byStart = (a: Booking, b: Booking): number => {
  const x = `${a.from ?? "9999"} ${a.fromTime ?? "99"}`, y = `${b.from ?? "9999"} ${b.fromTime ?? "99"}`;
  return x < y ? -1 : x > y ? 1 : 0;
};
/** "Fri 14 May, 10:15 to 12:40", "Fri 14 May, 15:00 to Mon 17 May, 11:00". */
export function whenText(b: Booking): string {
  if (!b.from) return "No date yet";
  const at = (day: string, time?: string) => `${dayTitle(day)}${time ? `, ${time}` : ""}`;
  if (b.to) return `${at(b.from, b.fromTime)} to ${at(b.to, b.toTime)}`;
  return `${at(b.from, b.fromTime)}${b.toTime ? `${b.fromTime ? "" : ","} to ${b.toTime}` : ""}`;
}
export const isOver = (b: Booking, today: string): boolean => !!b.from && lastDayOf(b) < today;

/** The morning reminder for these trips. It can be seen by others, so it says neither where nor what. `due`: what the person has to do before one, due about now. */
export function reminderText(trips: readonly { row: TripRow; contents: Contents; /** How many things the person still has to book. */ toBook?: number; /** And to do before it. */ toDo?: number }[], today: string, due: readonly Due[] = []): string | null {
  const tomorrow = trips.filter((t) => t.row.from === addDays(today, 1));
  const planned = trips.filter((t) => t.row.status === "now").reduce((n, { row, contents }) => n + (layOut(row, contents, today).days.find((d) => d.today)?.entries.length ?? 0), 0);
  const unpacked = tomorrow.reduce((n, t) => n + t.contents.packing.filter((p) => !p.packed).length, 0);
  const unbooked = tomorrow.reduce((n, t) => n + (t.toBook ?? 0), 0), undone = tomorrow.reduce((n, t) => n + (t.toDo ?? 0), 0), are = (n: number, what: string) => (n ? [`${n === 1 ? "1 thing is" : `${n} things are`} not ${what} yet`] : []);
  const starts = tomorrow.length ? ["Your trip starts tomorrow", names([...are(unpacked, "packed"), ...are(unbooked, "booked"), ...are(undone, "done")])].filter(Boolean).join(", ") : "";
  return [planned ? `${planned === 1 ? "1 thing" : `${planned} things`} on your trip's plan today` : "", starts, dueText(due, today)].filter(Boolean).join(". ") || null;
}

const EVENT_MINUTES = 60;
const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
/** Something with a day and a time, as an event for Schedule: until its own end when that is later the same day, else an hour. Never a code. */
export interface TripEvent { title: string; date: string; time: string; minutes: number }
function eventOf(title: string, day?: string, time?: string, end?: string): TripEvent | null {
  if (!day || !time) return null;
  const long = isTime(end) ? minutesOf(end) - minutesOf(time) : 0;
  return { title: clip(title, 120), date: day, time, minutes: long >= 5 ? long : EVENT_MINUTES };
}
export const itemEvent = (e: Pick<Entry, "text" | "day" | "time">): TripEvent | null => { const until = /, until ([\d:]{5})$/.exec(e.text); return eventOf(until ? e.text.slice(0, until.index) : e.text, e.day, e.time, until?.[1]); };
/** Where a booking has two ends, its event is about the first one: "Hotel Giotto: check in". */
export const bookingEvent = (b: Omit<Booking, "who" | "for" | "taker">): TripEvent | null => eventOf(b.type === "stay" || b.type === "car" ? `${b.title}: ${MOMENTS[b.type][0]}` : b.title, b.from, b.fromTime, b.to || b.type === "car" ? undefined : b.toTime);

/** The plan as plain text to send to someone. A booking says what, when and where; its code only when asked, its phone and note never. */
export function planText(row: Pick<TripRow, "name" | "dates" | "when" | "status" | "places">, l: Layout, codes: boolean): string {
  const say = (e: Entry): string => {
    const words = e.kind === "booking" ? [`${e.text}${whatText(e)}`, e.place, codes && e.code ? `code ${e.code}` : ""].filter(Boolean).join(", ") : e.text;
    return `${e.time ? `${e.time} ` : "- "}${words}${e.note ? `\n${e.note.replace(/^/gm, "  ")}` : ""}`;
  };
  const dated = new Map<string, Entry[]>();
  for (const e of [...l.days.flatMap((d) => d.entries), ...l.outside]) if (e.day) dated.set(e.day, [...(dated.get(e.day) ?? []), e]);
  const blocks = [...dated].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, entries]) => `${dayTitle(day)}\n${entries.map(say).join("\n")}`);
  const head = [row.name, [row.dates ?? row.when, row.places].filter(Boolean).join(" · ")].filter(Boolean).join("\n");
  return [head, ...blocks, ...(l.ideas.length ? [`Ideas\n${l.ideas.map(say).join("\n")}`] : [])].join("\n\n");
}

