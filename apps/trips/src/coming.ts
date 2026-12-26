// Who gets to a shared trip when, read from its bookings: how each person who goes gets there, and who has nothing booked for it yet.
// Once everyone is there it says the same about the way home. Pure.
import type { Booking, Contents, Trip } from "./core";
import { daysBetween, dayTitle } from "./days";
import { capital } from "./core";
import { byStart, momentsOf } from "./plan";
import { driverOf, freeSeats } from "./seats";

export interface Way {
  /** The booking that says it: the last one on the way there, the first one on the way home. */
  booking: string; title: string; type: Booking["type"];
  /** "Arrives Fri 14 May, 12:40" */
  text: string;
  /** Who comes this way, by their ids among the trip's people. */
  who: string[];
  /** For a car with seats left: how many. `driver`: whose it is, by their id. `fits`: who has no way of their own, and would have one with a seat in it. */
  free?: number; driver?: string; fits?: string[];
}
export interface Coming {
  way: "there" | "home";
  /** The first ones to arrive, or to leave, first. */
  ways: Way[];
  /** Who has nothing booked for it. */
  none: string[];
  /** When the last one arrives, once everyone's time is known: "Fri 14 May, 18:20". */
  all?: string;
}

interface Days { from: string; to: string }
interface Point { day: string; time?: string }
/** Bookings one after another, like a flight and the train from the airport. */
interface Journey { legs: Booking[]; start: Point; end: Point; /** Only for some of them, so it says more about where they go than a train everyone takes. */ own: boolean }

const RIDES: readonly Booking["type"][] = ["flight", "train", "bus"];
/** As long as someone waits between two legs, in minutes. After a longer time there, the next one goes somewhere else. */
const WAIT = 5 * 60;
/** Whoever goes on sooner than this did not stay for a night, so that is not their way home yet. */
const NIGHT = 18 * 60;
const minutes = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const at = ({ day, time }: Point): string => `${day} ${time ?? "99"}`;
const said = ({ day, time }: Point): string => `${dayTitle(day)}${time ? `, ${time}` : ""}`;
/** The minutes from one to the other, when both have a time. Both stand at the same place, so their times can be compared. */
const between = (end: Point, next: Point): number | null => (end.time && next.time ? daysBetween(end.day, next.day) * 24 * 60 + minutes(next.time) - minutes(end.time) : null);
/** Whether someone goes straight on. Without a time that is only said of two on the day they come, or on the day they leave. */
function follows(end: Point, next: Point, { from, to }: Days): boolean {
  const wait = between(end, next);
  return wait === null ? end.day === next.day && (end.day <= from || end.day >= to) : wait >= 0 && wait <= WAIT;
}
/** Whether someone leaves so soon after they came that they are still on their way. */
function soon(end: Point, next: Point): boolean {
  const wait = between(end, next);
  return wait === null ? daysBetween(end.day, next.day) <= 0 : wait < NIGHT;
}

/** The bookings of one person that take them somewhere: what they ride in, and cars that are for some only. */
function movesOf(bookings: readonly Booking[], id: string): { rides: Booking[]; cars: Booking[] } {
  const theirs = bookings.filter((b) => b.from && !b.open && (!b.for || b.for.some((p) => p.id === id)));
  return { rides: theirs.filter((b) => RIDES.includes(b.type)), cars: theirs.filter((b) => b.type === "car" && b.for) };
}
/** The journeys of one person, in the order they are made. */
function journeysOf(all: readonly Booking[], days: Days): Journey[] {
  const out: Journey[] = [], sorted = [...all].sort(byStart);
  // There and back on one day: the last one goes back, however soon that is.
  const back = days.from === days.to && sorted.length > 1 ? sorted.at(-1) : undefined;
  for (const b of sorted) {
    const start: Point = { day: b.from ?? "", time: b.fromTime }, end: Point = { day: b.to ?? b.from ?? "", time: b.toTime }, last = out.at(-1);
    if (last && b !== back && b.type !== "car" && follows(last.end, start, days)) { last.legs.push(b); last.end = end; last.own ||= !!b.for; } else out.push({ legs: [b], start, end, own: !!b.for });
  }
  return out;
}

/** How one person gets there and home. */
interface Trails { id: string; there?: Journey; home?: Journey; /** Nothing says whether that is their way home. */ unsure: boolean }
function waysOf(id: string, bookings: readonly Booking[], days: Days, today: string): Trails {
  const { from, to } = days, { rides, cars } = movesOf(bookings, id);
  // Their own car is a journey when they have nothing else: the one they come with.
  const its = journeysOf(rides.length ? rides : cars, days), first = its[0], last = its.at(-1);
  // Beside a flight, a car is the one they rent there. One that offers seats still brings along whoever has nothing else for that way.
  const lifts = rides.length ? journeysOf(cars.filter((b) => b.seats), days) : [];
  // One that everyone takes in the middle of the trip brings nobody there, and nobody home. One of their own does, until half of the
  // trip is over: from then on it is rather the way home of someone who has nothing for the way there.
  const comes = first && (first.start.day <= from || (first.own && first.start.day < to && daysBetween(from, first.start.day) * 2 <= daysBetween(from, to))) ? first : undefined;
  const there = comes ?? lifts.find((j) => j.start.day <= from);
  // A car stays with them until they are home.
  const drives = comes?.legs[0]?.type === "car" && its.length === 1;
  const goes = last && last !== comes && (last.start.day >= to || (last.own && !(comes && soon(comes.end, last.start)))) ? last : undefined;
  const home = drives ? comes : (goes ?? lifts.find((j) => j !== there && j.start.day >= to));
  // One of their own that left before today and before the end: they are home, or went somewhere for a day. Nothing says which.
  return { id, there, home, unsure: !drives && !!home && home.start.day < to && home.start.day < today };
}

export function comingOf({ team, from, to }: Pick<Trip, "team" | "from" | "to">, { bookings }: Pick<Contents, "bookings">, today: string): Coming | null {
  if (!team || !from || !to || today > to || team.going.length < 2) return null;
  const gets = (id: string, all: readonly Booking[] = bookings) => waysOf(id, all, { from, to }, today), all = team.going.map(({ id }) => gets(id));
  const arrived = all.every((p) => !p.there || p.there.legs[0]?.type === "car" || p.there.end.day < today);
  const way = today > from && arrived ? "home" as const : "there" as const, ways = new Map<string, Way & { sort: string }>(), none: string[] = [];
  let latest: Point | null = null, known = true;
  for (const p of all) {
    const j = p[way], leg = way === "there" ? j?.legs.at(-1) : j?.legs[0];
    if (way === "home" && p.unsure) continue;
    if (!j || !leg) { none.push(p.id); continue; }
    const words = momentsOf(leg.type), ends = way === "there" ? leg.type !== "car" : leg.type === "car";
    // Without the time it ends at, the time it starts at says more than the day alone.
    const end: Point = { day: leg.to ?? leg.from ?? "", time: leg.toTime }, start: Point = { day: leg.from ?? "", time: leg.fromTime };
    const tellsEnd = ends && (!!end.time || !start.time), point = tellsEnd ? end : start;
    if (way === "there" && (!ends || !end.time)) known = false; else if (!latest || at(end) > at(latest)) latest = end;
    const one = ways.get(leg.id) ?? { booking: leg.id, title: leg.title, type: leg.type, text: `${capital(tellsEnd ? words.end : words.start)} ${said(point)}`, who: [], sort: at(point) };
    // Nobody can count on a car whose driver does not go.
    const free = leg.type === "car" ? freeSeats(leg) : 0, driver = free ? driverOf(leg)?.id : undefined;
    if (free && team.going.some((g) => g.id === driver)) { one.free = free; one.driver = driver; }
    one.who.push(p.id);
    ways.set(leg.id, one);
  }
  // Whether a seat in it would be their way: tried out, since a flight to somewhere else or a car for the way home changes what counts.
  for (const w of ways.values()) {
    if (!w.free) continue;
    const fits = none.filter((id) => gets(id, bookings.map((b) => (b.id === w.booking ? { ...b, for: [...(b.for ?? []), { id, name: "" }] } : b)))[way]?.legs.some((b) => b.id === w.booking));
    if (fits.length) w.fits = fits;
  }
  // When everyone comes together, or nobody has anything yet, the bookings themselves say it all.
  if (!ways.size || (ways.size === 1 && !none.length)) return null;
  const sorted = [...ways.values()].sort((a, b) => (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0)).map(({ sort: _sort, ...w }) => w);
  return { way, ways: sorted, none, ...(way === "there" && known && !none.length && latest ? { all: said(latest) } : {}) };
}
