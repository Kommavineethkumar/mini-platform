// A booking on a web page (`pick.booking`, CONTRACT § 3.8), as something to check in a form: what the page's own reservation data says,
// and the lines of the page where that leaves something open. Pure. A page is untrusted: only the fields named here are read, each cut
// to a length, and nothing is kept by reading it. The Browser finds them (apps/browser/src/core/pageBooking.ts) and leaves out who
// travels, their papers and their cards. Which trip it belongs to, and whether it is there already, is worked out here.
import { BOOKING_TYPES, type Booking, type BookingType, clip, endsOn, type TripRow } from "./core";
import { addDays, dayTitle, isDay, isTime } from "./days";
import { plainName } from "./files";
import { MANY_CODES, readBookings, UNSURE, type Suggestion } from "./paste";
import { pageUrl } from "./pages";

export const PAGE_INTENT = "pick.booking";
const FINDS_MAX = 12, LINES_MAX = 400, LINE_MAX = 300;

export interface Find extends Suggestion {
  note?: string;
  /** The page says that it is cancelled. */
  off?: true;
}
export interface FromPage {
  title: string;
  /** The page's address, where Mini could look at it by itself. */
  url?: string;
  /** Whether the text or the data named a booking at all. */
  finds: Find[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const say = (v: unknown, max: number): string => (typeof v === "string" ? clip(v.slice(0, max * 4).replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u00ad]/g, "").replace(/[\s\p{Cc}]+/gu, " ").trim(), max) : "");

const MOMENT = /^(\d{4}-\d\d-\d\d)(?:T(\d\d:\d\d)(Z|[+-]\d\d:\d\d)?)?$/;
interface Moment { day: string; time?: string; zone?: string }
function momentOf(v: unknown): Moment | undefined {
  const m = MOMENT.exec(typeof v === "string" ? v : "");
  if (!m?.[1] || !isDay(m[1])) return undefined;
  return isTime(m[2]) ? { day: m[1], time: m[2], ...(m[3] ? { zone: m[3] } : {}) } : { day: m[1] };
}
/** "+05:30" as people write it. */
const zoneText = (z: string): string => { const m = /^([+-])0?(\d+):(\d\d)$/.exec(z); return m ? (m[2] === "0" && m[3] === "00" ? "UTC" : `UTC${m[1]}${m[2]}${m[3] === "00" ? "" : `:${m[3]}`}`) : z; };

/** One booking of the page's data. A time stays what the clock at the place shows, and is never worked out for another one. */
function findOf(x: Record<string, unknown>): Find | null {
  const title = say(x.title, 160), type = BOOKING_TYPES.find((t) => t === x.type);
  if (!title || !type) return null;
  const notes: string[] = [], start = momentOf(x.start), end = momentOf(x.end), out: Find = { type, title, notes };
  // World time is not what a clock at the place shows, and which place that is only the person can say.
  const world = [start, end].filter((m) => m?.zone === "Z").map((m) => m?.time);
  if (world.length) notes.push(`The page gives ${world.join(" and ")} in world time (UTC), not in the time of the place. Fill in the local time from your ticket.`);
  if (start) {
    out.from = start.day;
    if (start.time && start.zone !== "Z") out.fromTime = start.time;
    if (end && end.day < start.day && !(endsOn({ type, from: start.day }, end.day) && end.zone !== "Z")) {
      // What a booking has no way to say, its note does.
      out.note = `Arrives ${dayTitle(end.day)}${end.time ? `, ${end.time}` : ""}, by the clock there`;
      notes.push(`It arrives on ${dayTitle(end.day)}, a day before it leaves by the calendar. That is in the note below.`);
    } else if (end) {
      if (end.day !== start.day) out.to = end.day;
      if (end.day < start.day) notes.push(`It arrives on ${dayTitle(end.day)}, a day before it leaves by the calendar: it flies over the date line.`);
      if (end.time && end.zone !== "Z") out.toTime = end.time;
    }
    const zones = [start.time && start.zone, end?.time && end.zone].filter((z): z is string => !!z && z !== "Z");
    if (zones.length === 2 && zones[0] !== zones[1]) notes.push(`The two places are on different clocks: ${zoneText(zones[0] ?? "")} where it starts, ${zoneText(zones[1] ?? "")} where it ends. Each time is the local one.`);
    if (x.unseen === true && out.fromTime) notes.push(`The page does not show ${out.fromTime} anywhere. It comes from data behind the page, so check it.`);
  } else if (!world.length) notes.push("The page gives no day for it.");
  const code = say(x.code, 40), place = say(x.place, 200), phone = say(x.phone, 40);
  return { ...out, ...(code ? { code } : {}), ...(place ? { place } : {}), ...(phone ? { phone } : {}), ...(x.off === "cancelled" ? { off: true as const } : {}) };
}

/** What the Browser sent, or null when it was something else. Never throws. `near`: the days of the trip on its way, which settle a day without its year. */
export function readFromPage(data: unknown, near: { from?: string; to?: string } = {}): FromPage | null {
  if (!isObj(data)) return null;
  const finds = (Array.isArray(data.bookings) ? data.bookings : []).slice(0, FINDS_MAX).flatMap((x) => { const f = isObj(x) ? findOf(x) : null; return f ? [f] : []; });
  const lines = (Array.isArray(data.lines) ? data.lines : []).slice(0, LINES_MAX).map((l) => say(l, LINE_MAX)).filter(Boolean);
  const read = lines.length ? readBookings(lines.join("\n"), near) : [];
  let url: string | undefined;
  try { if (data.cut !== true) url = pageUrl(data.url); } catch { /* a page that Mini could not open by itself */ }
  const page = { title: say(data.title, 200), ...(url ? { url } : {}) };
  if (!finds.length) return { ...page, finds: read };
  // The page's data is exact where it speaks. What it leaves open is taken from the lines: the one code for all, and the rest of a single booking.
  const [only] = read, codes = new Set(read.flatMap((r) => r.code ?? [])), [code] = codes;
  return { ...page, finds: finds.map((f) => {
    const more: Partial<Find> = !f.code && codes.size === 1 && code && !read.some((r) => r.notes.includes(MANY_CODES)) ? { code } : {};
    if (finds.length === 1 && read.length === 1 && only && !f.from && only.from) Object.assign(more, Object.fromEntries((["from", "fromTime", "to", "toTime"] as const).flatMap((k) => (only[k] ? [[k, only[k]]] : []))), { notes: [...f.notes.filter((n) => !n.startsWith("The page gives no day")), ...only.notes] });
    return { ...f, ...more };
  }) };
}

// ------------------------------------------------------------------ which trip

const RIDES: ReadonlySet<BookingType | undefined> = new Set(["flight", "train", "bus"]);
const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** The words of a trip's name and places that say where it goes. */
const wordsOf = (t: TripRow): string[] => [...new Set(fold(`${t.name} ${t.places ?? ""}`).split(/[^\p{L}]+/u).filter((w) => w.length > 3 && !/^(?:trip|with|weekend|holiday|vacation|visit|summer|winter|spring|autumn|january|february|march|april|june|july|august|september|october|november|december)$/.test(w)))];
const speaksOf = (finds: readonly Find[], t: TripRow): boolean => { const all = fold(finds.map((f) => `${f.title ?? ""} ${f.place ?? ""}`).join(" ")).split(/[^\p{L}]+/u); return wordsOf(t).some((w) => all.includes(w)); };

/** The trip these bookings belong to, by their days and then by where it goes. Undefined: a new one. Without a sure day, the trip that is on or comes next. */
export function tripFor(finds: readonly Find[], trips: readonly TripRow[]): TripRow | undefined {
  const dated = finds.filter((f) => f.from);
  if (!dated.length) return trips.find((t) => speaksOf(finds, t)) ?? trips.find((t) => t.status !== "past");
  // The way there often starts the evening before, and the way home ends the morning after.
  const count = (t: TripRow, slack: number): number => (t.from ? dated.filter((f) => (f.from ?? "") <= addDays(t.to ?? t.from ?? "", slack) && (f.to ?? f.from ?? "") >= addDays(t.from ?? "", -slack)).length : 0);
  const best = trips.map((t) => ({ t, n: count(t, 1) * 4 + count(t, 0) * 2 + (count(t, 1) && speaksOf(finds, t) ? 1 : 0) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n)[0];
  // A trip that has no days yet, to the place this goes to.
  return best?.t ?? trips.find((t) => !t.from && t.status !== "past" && speaksOf(finds, t));
}

/** What the Browser sent, with the trip it goes to: a day without its year, or one that can be read two ways, is settled by a trip that has it. */
export function readForTrips(data: unknown, trips: readonly TripRow[]): { page: FromPage; trip?: TripRow } | null {
  const page = readFromPage(data);
  if (!page) return null;
  const said = (p: FromPage): number => p.finds.filter((f) => f.from).length, all = (p: FromPage, trip = tripFor(p.finds, trips)) => ({ page: p, ...(trip ? { trip } : {}) });
  if (!page.finds.some((f) => !f.from && f.notes.some((n) => n.endsWith(UNSURE)))) return all(page);
  for (const t of trips.filter((x) => x.from)) {
    const near = readFromPage(data, t);
    if (near && said(near) > said(page) && tripFor(near.finds, [t])) return all(near, t);
  }
  // The page names a day, and no trip has it.
  return said(page) ? all(page) : { page };
}

const wayOf = (f: Find): [string, string] | null => { const m = /(?:^|, )([^,]+) to ([^,]+)$/.exec(f.title ?? ""); return m?.[1] && m[2] && RIDES.has(f.type) ? [m[1], m[2]] : null; };
/** A name for a new trip: where the journeys lead to and stay, or else its month. */
export function newTrip(finds: readonly Find[]): { name: string; from?: string; to?: string } {
  const days = finds.flatMap((f) => [f.from, f.to].filter((d): d is string => !!d)).sort(), from = days[0], to = days[days.length - 1];
  const rides = finds.flatMap((f) => { const way = wayOf(f); return way && f.from ? [{ way, leaves: `${f.from} ${f.fromTime ?? ""}`, day: f.from }] : []; }).sort((a, b) => (a.leaves < b.leaves ? -1 : 1));
  const home = rides[0]?.way[0];
  let name = "", longest = -1;
  rides.forEach((r, i) => {
    const next = rides[i + 1], stay = next ? (Date.parse(next.day) - Date.parse(r.day)) / 86_400_000 : rides.slice(0, i).some((x) => x.way[1] === r.way[1]) ? 0 : Number.MAX_SAFE_INTEGER;
    if (r.way[1] !== home && stay > longest) { longest = stay; name = r.way[1]; }
  });
  return { name: (name || (from ? plainName(from) : "New trip")).slice(0, 80), ...(from ? { from } : {}), ...(to && from && to > from ? { to } : {}) };
}

// ------------------------------------------------------------------ is it there already?

const plain = (s = ""): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** The number of a flight or a train in its title: "AI 121". */
const numberIn = (title = ""): string => plain(/\b((?:[A-Z][A-Z0-9]|\d[A-Z])\s?\d{1,4}|\d{2,5})\b/.exec(title)?.[1]);
type Known = Pick<Booking, "id" | "type" | "title" | "from" | "fromTime" | "to" | "toTime" | "code" | "open">;
/** `same`: nothing to add. `moved`: the same booking with another day or time than the page gives. */
export type There = { how: "same" | "moved"; booking: Known };
export function thereAlready(f: Find, bookings: readonly Known[]): There | null {
  const differs = (b: Known): boolean => (["from", "fromTime", "to", "toTime"] as const).some((k) => !!f[k] && !!b[k] && f[k] !== b[k]);
  let moved: Known | undefined;
  for (const b of bookings) {
    // What nobody booked yet is no booking.
    if (b.open || (b.type !== f.type && b.type !== "other" && f.type !== "other")) continue;
    const code = plain(f.code).length > 3 && plain(f.code) === plain(b.code), number = numberIn(f.title), other = numberIn(b.title), sameDay = !!f.from && f.from === b.from;
    // One code covers every leg of a journey, so two numbers tell the legs apart.
    const legs = RIDES.has(f.type) && !!number && !!other && number !== other;
    if (legs) continue;
    const named = (!!number && number === other && RIDES.has(f.type)) || (!!plain(f.title) && plain(f.title) === plain(b.title));
    const ride = RIDES.has(f.type) && b.type === f.type && sameDay && !!f.fromTime && f.fromTime === b.fromTime;
    if (!(named || ride || code)) continue;
    // Without a number, legs with one code are told apart by when they leave.
    if (code && !named && !ride && RIDES.has(f.type)) { if (!f.from || !b.from || (sameDay && !differs(b))) return { how: "same", booking: b }; continue; }
    if (!f.from || !b.from || (sameDay && !differs(b))) return { how: "same", booking: b };
    // The same flight number flies every day, and people go back to a hotel: only the code, or the same day, makes it this one.
    if (code || sameDay) moved ??= b;
  }
  return moved ? { how: "moved", booking: moved } : null;
}
