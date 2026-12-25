// "Add a booking to Trips": what the page script answered (core/pageBookingScript.ts), checked and put in the one shape Trips takes
// (`pick.booking`, docs/CONTRACT.md § 3.8). Pure. Everything in the answer is page data: each value is checked for its kind, cut to a
// size, and only ever shown as text. Trips shows it in a form, and only the person's press keeps any of it.
//
// The page's own reservation data comes first: it says the day, the time and the place's own clock exactly. The lines a person sees go
// along only where that data leaves the start or the booking code open; Trips reads them with the reader it has for a pasted mail.
//
// Who travels is not read at all. A line about a passport, an identity card, a birthday or a payment card is left out, in the page
// already and here once more, so that none of it reaches Trips.
import { pageMoment } from "./pageDates";
import { cellText } from "./pageTables";

/** What is read at most. */
export const BOOKING_LIMITS = { bookings: 12, things: 40, nodes: 4000, depth: 7, lines: 400, line: 300, chars: 20_000, tag: 400_000, tags: 30, text: 300, elements: 40_000, ms: 3000, ask: 20 } as const;

export type PageBookingType = "flight" | "train" | "bus" | "car" | "stay" | "ticket" | "other";
export interface PageBooking {
  type: PageBookingType; title: string;
  /** `YYYY-MM-DD`, or `YYYY-MM-DDTHH:MM` by the clock of the place, with `Z` or `+HH:MM` after it when the page says so. */
  start?: string; end?: string;
  code?: string; place?: string; phone?: string;
  off?: "cancelled";
  /** The page shows times to people, and the one its data gives for the start is not among them. */
  unseen?: true;
}
export interface PageBookings { url: string; lang?: string; bookings: PageBooking[]; lines: string[]; /** The page's data says that these are reservations, and not only flights or events. */ own?: true }

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

// ------------------------------------------------------------------ what is never taken

/** Words over something that says who a person is, or how they paid. The page script uses these too, by their source. */
export const PERSONAL = {
  label: "(?<![\\p{L}])(?:passports?|passeport|pasaporte|passaporto|reisepass\\p{L}*|passnummer|visa (?:no|number)|national id\\p{L}*|identity (?:card|document|no|number)|id (?:card|document)|travel document|aadhaar|ausweis\\p{L}*|social security|ssn|driv\\p{L}+ licen[cs]e|date of birth|birth ?date|dob|born|geburtsdatum|date de naissance|fecha de nacimiento|(?:credit|debit|payment|bank) ?card|card (?:number|no|ending|holder)|cardholder|kreditkarte\\p{L}*|carte bancaire|cvv|cvc|iban|account (?:number|no)|sort code)(?![\\p{L}])",
  /** "**** 4242", "XXXX-XXXX-1234", "ending in 4242". */
  masked: "(?:[*•·●xX]{2,}[ -]*){1,4}\\d{2,4}(?!\\d)|\\bending (?:in|with) \\d{2,4}\\b",
  /** The two lines of letters at the foot of a passport's page. */
  strip: "[A-Z0-9<]{5,}<<[A-Z0-9<]{3,}",
  digits: "(?<![\\d])\\d(?:[ -]?\\d){12,18}(?![\\d])",
  /** How a passport or an identity card is numbered. Only on a page that asks for one: elsewhere it may be the booking. */
  number: "(?<![A-Za-z0-9])(?:[A-Z]{1,3}\\d{6,8}|\\d{8,9})(?![A-Za-z0-9])",
  booked: "\\b(?:booking|reservation|confirmation|order|pnr|reference|record locator)\\b",
} as const;
const LABEL = new RegExp(PERSONAL.label, "iu"), MASKED = new RegExp(PERSONAL.masked, "u"), STRIP = new RegExp(PERSONAL.strip, "u"), DIGITS = new RegExp(PERSONAL.digits, "gu"), NUMBER = new RegExp(PERSONAL.number, "u"), BOOKED = new RegExp(PERSONAL.booked, "i");
/** Whether the digits add up the way a payment card's do. */
export function cardNumber(s: string): boolean {
  const d = s.replace(/\D/g, "");
  let sum = 0;
  for (let i = 0; i < d.length; i++) { const n = Number(d[d.length - 1 - i]) * (i % 2 ? 2 : 1); sum += n > 9 ? n - 9 : n; }
  return d.length >= 13 && sum % 10 === 0;
}
/** The lines without those about a person's papers or payment. What stands alone under such a word goes with it. */
export function withoutPersonal(lines: readonly string[]): string[] {
  const papers = lines.some((l) => LABEL.test(l)), out: string[] = [];
  let under = false;
  for (const l of lines) {
    const alone = under;
    under = false;
    if (LABEL.test(l)) { under = !/\d/.test(l); continue; }
    if (alone && !BOOKED.test(l)) continue;
    if (MASKED.test(l) || STRIP.test(l) || (l.match(DIGITS) ?? []).some(cardNumber) || (papers && NUMBER.test(l) && !BOOKED.test(l))) continue;
    out.push(l);
  }
  return out;
}

// ------------------------------------------------------------------ the page's own data

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘" };
const line = (v: unknown, max = 120): string => {
  const s = (typeof v === "string" ? v : typeof v === "number" ? String(v) : "").slice(0, max * 8).replace(/<[^<>]{0,200}>/g, " ")
    .replace(/&(?:#(\d{1,6})|([a-z]{2,8}));/gi, (all, n?: string, name?: string) => (name ? ENTITY[name.toLowerCase()] ?? all : Number(n) > 31 && Number(n) < 0xd800 ? String.fromCodePoint(Number(n)) : " "));
  return cellText(s.replace(/\s+/g, " "), max * 8).slice(0, max).trim();
};
const typesOf = (r: Rec): string[] => list(r["@type"]).flatMap((t) => (typeof t === "string" ? [t.replace(/^.*[/:#]/, "")] : []));
const named = (v: unknown, max?: number): string => { for (const x of list(v)) { const s = line(rec(x) ? rec(x)?.name : x, max); if (s && !/^https?:/i.test(s)) return s; } return ""; };
const first = (...v: unknown[]): unknown => v.find((x) => x !== undefined && x !== null && x !== "");
/** An airport or a station, without the word for what it is: "Chennai International Airport" is Chennai on a ticket. */
function stopOf(v: unknown): string {
  const r = rec(list(v)[0]), full = named(v), code = r ? line(r.iataCode, 4) : "";
  return full.replace(/\s*\([A-Z]{3}\)$/, "").replace(/\s+(?:international\s+)?airport$/i, "").trim() || full || code;
}
function addressOf(v: unknown): string {
  const one = list(v)[0], r = rec(one);
  if (!r) return line(one, 200);
  const a = rec(list(r.address)[0]) ?? (r.streetAddress || r.addressLocality ? r : null), parts = a ? [a.streetAddress, a.postalCode, a.addressLocality, a.addressCountry].map((x) => named(x, 120)) : [line(r.address, 200)];
  return [...new Set(parts.filter(Boolean))].join(", ").slice(0, 200);
}
/** A place by its name and its address, each said once. */
function whereOf(v: unknown): string {
  const name = named(v), address = addressOf(v);
  return (!name || address.toLowerCase().includes(name.toLowerCase()) ? address || name : address ? `${name}, ${address}` : name).slice(0, 200);
}
const CODE = /^[A-Za-z0-9][A-Za-z0-9 ./-]{1,38}[A-Za-z0-9]$/;
function codeOf(...v: unknown[]): string | undefined {
  const s = line(first(...v), 60);
  return CODE.test(s) && !cardNumber(s) ? s : undefined;
}
const PHONE = /^\+?[\d ().\-/]{5,24}$/;
const phoneOf = (v: unknown): string | undefined => { const s = line(first(...list(v)), 60).replace(/^tel:/i, ""); return PHONE.test(s) ? s : undefined; };

const clockOf = (m: string): string => m.slice(11, 16);
/** Midnight, to midnight or to nothing, is how a day is written by a page that has no hour for it. */
function wholeDays(start: string | null, end: string | null): [string | null, string | null] {
  const midnight = (m: string | null) => !m || ["", "00:00", "23:59"].includes(clockOf(m));
  return start && clockOf(start) === "00:00" && midnight(end) ? [start.slice(0, 10), end && end.slice(0, 10)] : [start, end];
}

interface Ride { type: "flight" | "train" | "bus" | "other"; word: string; number: unknown; name?: unknown; from: unknown; to: unknown; carrier?: unknown }
function rideOf(t: Rec): Ride | null {
  const types = typesOf(t), is = (s: string) => types.includes(s);
  if (is("Flight")) return { type: "flight", word: "Flight", number: t.flightNumber, from: t.departureAirport, to: t.arrivalAirport, carrier: first(t.airline, t.provider) };
  if (is("TrainTrip")) return { type: "train", word: "Train", number: t.trainNumber, name: t.trainName, from: t.departureStation, to: t.arrivalStation };
  if (is("BusTrip")) return { type: "bus", word: "Bus", number: t.busNumber, name: t.busName, from: first(t.departureBusStop, t.departureStation), to: first(t.arrivalBusStop, t.arrivalStation) };
  if (is("BoatTrip")) return { type: "other", word: "Ferry", number: "", from: t.departureBoatTerminal, to: t.arrivalBoatTerminal };
  return null;
}
/** "AI 572": the airline's letters stand before the number, once. */
function numberOf(r: Ride): string {
  const n = line(r.number, 20), carrier = rec(list(r.carrier)[0]), iata = carrier ? line(carrier.iataCode, 3).toUpperCase() : "";
  if (!n) return line(named(r.name), 60);
  const own = /^([A-Z][A-Z0-9]|\d[A-Z])\s?0*(\d{1,4}[A-Z]?)$/i.exec(n);
  if (r.type === "flight") return own ? `${own[1]?.toUpperCase()} ${own[2]}` : /^\d{1,4}[A-Z]?$/i.test(n) && iata ? `${iata} ${n}` : n;
  return [named(r.name) && !n.includes(named(r.name)) ? named(r.name, 40) : "", n].filter(Boolean).join(" ");
}
function rideBooking(t: Rec): Omit<PageBooking, "start" | "end"> & { from: unknown; to: unknown } | null {
  const r = rideOf(t);
  if (!r) return null;
  const from = stopOf(r.from), to = stopOf(r.to), way = from && to ? `${from} to ${to}` : to ? `To ${to}` : "", number = numberOf(r);
  if (!way && !number) return null;
  const terminal = line(t.departureTerminal, 20), at = named(r.from), place = [at, terminal && (/terminal/i.test(terminal) ? terminal : `Terminal ${terminal}`)].filter(Boolean).join(", ");
  return { type: r.type, title: [[r.word, number].filter(Boolean).join(" "), way].filter(Boolean).join(", ").slice(0, 160), ...(terminal || (at && at !== from) ? { place } : {}), from: t.departureTime, to: t.arrivalTime };
}

/** One thing of the page's data as a booking, or null when it is none. `sure`: the page says that it is a reservation. */
function bookingOf(t: Rec): { booking: PageBooking; sure: boolean } | null {
  const types = typesOf(t), is = (s: string) => types.includes(s), sure = types.some((x) => /Reservation$/.test(x)), of = rec(list(t.reservationFor)[0]) ?? {};
  let b: Omit<PageBooking, "start" | "end"> | null = null, start: unknown, end: unknown, days = false;
  const ride = rideBooking(sure ? of : t);
  if (ride) { const { from, to, ...rest } = ride; b = rest; start = first(from, t.departureTime); end = first(to, t.arrivalTime); }
  else if (is("LodgingReservation")) {
    const title = named(of) || named(t.provider), place = addressOf(of), phone = phoneOf(of.telephone);
    if (title) b = { type: "stay", title, ...(place && place !== title ? { place } : {}), ...(phone ? { phone } : {}) };
    start = first(t.checkinTime, t.checkinDate, t.checkInTime, t.checkInDate); end = first(t.checkoutTime, t.checkoutDate, t.checkOutTime, t.checkOutDate); days = true;
  } else if (is("RentalCarReservation") || is("TaxiReservation")) {
    const car = is("RentalCarReservation"), by = named(t.provider) || named(of.rentalCompany), place = whereOf(t.pickupLocation);
    b = { type: car ? "car" : "other", title: `${car ? "Rental car" : "Taxi"}${by ? `, ${by}` : ""}`, ...(place ? { place } : {}) };
    start = t.pickupTime; end = t.dropoffTime;
  } else if (is("FoodEstablishmentReservation")) {
    const at = named(of) || named(t.provider), place = addressOf(of), phone = phoneOf(of.telephone);
    if (at) b = { type: "other", title: `Table at ${at}`, ...(place ? { place } : {}), ...(phone ? { phone } : {}) };
    start = first(t.startTime, t.startDate); end = t.endTime;
  } else {
    const event = is("EventReservation") || sure ? of : t;
    if (!typesOf(event).some((x) => /Event$|^Festival$/.test(x)) && !is("EventReservation")) return null;
    const title = named(event), place = whereOf(event.location);
    if (title) b = { type: "ticket", title, ...(place ? { place } : {}) };
    start = first(event.startDate, t.startTime); end = event.endDate; days = true;
  }
  if (!b) return null;
  let from = pageMoment(start), to = pageMoment(end);
  if (days) [from, to] = wholeDays(from, to);
  const off = /cancell?ed/i.test([t.reservationStatus, t.eventStatus, of.eventStatus].flatMap(list).filter((x) => typeof x === "string").join(" "));
  const code = sure ? codeOf(t.reservationNumber, t.confirmationNumber, t.reservationId) : undefined;
  return { sure, booking: { ...b, ...(from ? { start: from } : {}), ...(from && to ? { end: to } : {}), ...(code ? { code } : {}), ...(off ? { off: "cancelled" as const } : {}) } };
}

// ------------------------------------------------------------------ the whole page

/** The ways a page writes 19:05 for people. */
function clocks(m: string): RegExp {
  const h = Number(m.slice(11, 13)), min = m.slice(14, 16), half = ((h + 11) % 12) + 1, ap = h < 12 ? "a" : "p";
  return new RegExp(`(?<!\\d)(?:0?${h}\\s?[:.h]\\s?${min}(?!\\d)|0?${half}${min === "00" ? "(?:[:.]00)?" : `[:.]${min}`}\\s?${ap}\\.?m)`, "i");
}
const ANY_CLOCK = /(?<!\d)(?:[01]?\d|2[0-3])[:.h][0-5]\d(?!\d)|(?<!\d)1?\d\s?[ap]\.?m\b/i;
/** Plain flights on a page are its own trip up to here; more of them are a list to choose from. Of plain events, only a page about one. */
const PLAIN = 6;

/** What a page answered, checked. Null when it is no answer. */
export function readPageBookings(raw: unknown): PageBookings | null {
  const r = rec(raw);
  if (typeof r?.url !== "string") return null;
  let left: number = BOOKING_LIMITS.chars;
  const lines = withoutPersonal(list(r.lines).slice(0, BOOKING_LIMITS.lines).map((l) => line(l, BOOKING_LIMITS.line)).filter(Boolean)).filter((l) => { left -= l.length + 1; return left >= 0; });
  const all = list(r.things).slice(0, BOOKING_LIMITS.things).flatMap((x) => { const t = rec(x), b = t && bookingOf(t); return b ? [b] : []; });
  const sure = all.filter((x) => x.sure).map((x) => x.booking), plain = all.filter((x) => !x.sure).map((x) => x.booking);
  const once = (some: readonly PageBooking[]): PageBooking[] => {
    // The same leg for two travellers, or in JSON-LD and again in the page's elements, is one. Whichever says more is kept.
    const by = new Map<string, PageBooking>();
    for (const b of some) { const k = `${b.type}|${b.title.toLowerCase()}|${b.start ?? ""}`; by.set(k, { ...b, ...by.get(k) }); }
    return [...by.values()];
  };
  const rides = once(plain.filter((b) => b.type !== "ticket")), events = once(plain.filter((b) => b.type === "ticket"));
  const found = sure.length ? once(sure) : rides.length && rides.length <= PLAIN ? rides : !rides.length && events.length === 1 ? events : [];
  const shows = lines.some((l) => ANY_CLOCK.test(l)), lang = typeof r.lang === "string" && /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/i.test(r.lang) ? r.lang : undefined;
  const bookings = found.map((b): PageBooking => {
    const at = b.start && b.start.length > 10 && !b.start.endsWith("Z") ? clocks(b.start) : null;
    return at && shows && !lines.some((l) => at.test(l)) ? { ...b, unseen: true } : b;
  }).sort((a, b) => ((a.start ?? "9") < (b.start ?? "9") ? -1 : (a.start ?? "9") > (b.start ?? "9") ? 1 : 0)).slice(0, BOOKING_LIMITS.bookings);
  return { url: r.url.slice(0, 8192), ...(lang ? { lang } : {}), bookings, lines, ...(sure.length ? { own: true as const } : {}) };
}

const WORDS = /\b(?:booking|booked|reservations?|reserved|confirmation|confirmed|itinerary|e-?tickets?|boarding|flights?|departs?|departure|check[- ]?in|check[- ]?out|pick[- ]?up|admission|your (?:trip|stay|tickets?|order))\b/i;
const DAYISH = /(?<!\d)(?:\d{1,2}(?:st|nd|rd|th|\.)?\s+(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}|\d{1,2}([./-])\d{1,2}\1(?:20)?\d\d|20\d\d-\d\d-\d\d)(?!\d)/i;
/** Whether there is anything to hand on: a booking in the page's data, or lines that speak of one and name a day. */
export const hasBooking = (p: PageBookings): boolean => p.bookings.length > 0 || (p.lines.some((l) => WORDS.test(l)) && p.lines.some((l) => DAYISH.test(l)));
/** The lines are needed only where the page's data leaves the start or the code of a booking open. */
export const needsLines = (p: PageBookings): boolean => !p.bookings.length || p.bookings.some((b) => !b.start || !b.code);
