// Who gets to a shared trip when, read from its bookings: how each person who goes gets there, and who has nothing booked for it yet.
// Once everyone is there it says the same about the way home. Pure.
import type { Booking, Contents, Trip } from "./core";
import { daysBetween, dayTitle } from "./days";
import { capital } from "./core";
import { byStart, momentsOf } from "./plan";

export interface Way {
  /** The booking that says it: the last one on the way there, the first one on the way home. */
  booking: string; title: string; type: Booking["type"];
  /** "Arrives Fri 14 May, 12:40" */
  text: string;
  /** Who comes this way, by their ids among the trip's people. */
  who: string[];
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

interface Point { day: string; time?: string }
/** Bookings one after another, like a flight and the train from the airport. */
interface Journey { legs: Booking[]; start: Point; end: Point; /** Only for some of them, so it says more about where they go than a train everyone takes. */ own: boolean }

const RIDES: readonly Booking["type"][] = ["flight", "train", "bus"];
/** As long as someone waits between two legs, in minutes. After a longer time there, the next one goes somewhere else. */
const WAIT = 5 * 60;
const minutes = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const at = ({ day, time }: Point): string => `${day} ${time ?? "99"}`;
const said = ({ day, time }: Point): string => `${dayTitle(day)}${time ? `, ${time}` : ""}`;
/** Both stand at the same place, so the times between them can be compared. */
function follows(end: Point, next: Point): boolean {
  const days = daysBetween(end.day, next.day);
  if (!end.time || !next.time) return days === 0;
  const wait = days * 24 * 60 + minutes(next.time) - minutes(end.time);
  return wait >= 0 && wait <= WAIT;
}

/** The journeys of one person, in the order they are made. Their own car is one when they have nothing else: the one they come with. */
function journeysOf(bookings: readonly Booking[], id: string): Journey[] {
  const theirs = bookings.filter((b) => b.from && !b.open && (!b.for || b.for.some((p) => p.id === id)));
  const rides = theirs.filter((b) => RIDES.includes(b.type)), all = rides.length ? rides : theirs.filter((b) => b.type === "car" && b.for);
  const out: Journey[] = [];
  for (const b of [...all].sort(byStart)) {
    const start: Point = { day: b.from ?? "", time: b.fromTime }, end: Point = { day: b.to ?? b.from ?? "", time: b.toTime }, last = out.at(-1);
    if (last && b.type !== "car" && follows(last.end, start)) { last.legs.push(b); last.end = end; last.own ||= !!b.for; } else out.push({ legs: [b], start, end, own: !!b.for });
  }
  return out;
}

export function comingOf({ team, from, to }: Pick<Trip, "team" | "from" | "to">, { bookings }: Pick<Contents, "bookings">, today: string): Coming | null {
  if (!team || !from || !to || today > to || team.going.length < 2) return null;
  const all = team.going.map(({ id }) => {
    const its = journeysOf(bookings, id), first = its[0], last = its.at(-1);
    // One that everyone takes in the middle of the trip brings nobody there, and nobody home.
    const there = first && (first.start.day <= from || (first.own && first.start.day < to)) ? first : undefined;
    // A car stays with them until they are home.
    const drives = there?.legs[0]?.type === "car" && its.length === 1;
    return { id, there, home: drives ? there : last && last !== there && (last.start.day >= to || last.own) ? last : undefined };
  });
  const arrived = all.every((p) => !p.there || p.there.legs[0]?.type === "car" || p.there.end.day < today);
  const way = today > from && arrived ? "home" as const : "there" as const, ways = new Map<string, Way & { sort: string }>(), none: string[] = [];
  let latest: Point | null = null, known = true;
  for (const p of all) {
    const j = p[way], leg = way === "there" ? j?.legs.at(-1) : j?.legs[0];
    if (!j || !leg) { none.push(p.id); continue; }
    const words = momentsOf(leg.type), ends = way === "there" ? leg.type !== "car" : leg.type === "car";
    // Without the time it ends at, the time it starts at says more than the day alone.
    const end: Point = { day: leg.to ?? leg.from ?? "", time: leg.toTime }, start: Point = { day: leg.from ?? "", time: leg.fromTime };
    const tellsEnd = ends && (!!end.time || !start.time), point = tellsEnd ? end : start;
    if (way === "there" && (!ends || !end.time)) known = false; else if (!latest || at(end) > at(latest)) latest = end;
    const one = ways.get(leg.id) ?? { booking: leg.id, title: leg.title, type: leg.type, text: `${capital(tellsEnd ? words.end : words.start)} ${said(point)}`, who: [], sort: at(point) };
    one.who.push(p.id);
    ways.set(leg.id, one);
  }
  // When everyone comes together, or nobody has anything yet, the bookings themselves say it all.
  if (!ways.size || (ways.size === 1 && !none.length)) return null;
  const sorted = [...ways.values()].sort((a, b) => (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0)).map(({ sort: _sort, ...w }) => w);
  return { way, ways: sorted, none, ...(way === "there" && known && !none.length && latest ? { all: said(latest) } : {}) };
}
