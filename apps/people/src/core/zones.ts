// What time it is for someone else: finding a time zone by a city or a country, what the clock says there and how far it is from
// here, and the hours that suit several places. Pure: the moment and the person's own zone come in as arguments. Every offset is
// asked for at a moment, so a change to or from daylight saving is right on the day. The worker reads this file too, so only
// what its small `Intl` has is used (docs/CONTRACT.md, "Worker globals").
import { fold } from "./keys";
import { ALSO, PLACES, RENAMED, SPELT } from "./places";

const MINUTE = 60_000, DAY_MINUTES = 1440;

// ---------------------------------------------------------------- which zones there are

const OLD_NAME = new Map(Object.entries(RENAMED).map(([was, is]) => [is, was]));
const clocks = new Map<string, Intl.DateTimeFormat | null>();
/** The engine's clock of a zone, under its new name or its old one; null when the engine knows neither. */
function clockOf(zone: string): Intl.DateTimeFormat | null {
  let clock = clocks.get(zone);
  if (clock !== undefined) return clock;
  clock = null;
  for (const id of [zone, OLD_NAME.get(zone)]) {
    if (!id || clock) continue;
    try { clock = new Intl.DateTimeFormat("en-US", { timeZone: id, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }); } catch { /* not a name this engine has */ }
  }
  if (clocks.size > 500) clocks.clear();
  clocks.set(zone, clock);
  return clock;
}

/**
 * "Europe/Stockholm", and "UTC". Not "EST", which people write for a clock that changes and which does not, and not "-05:00",
 * which engines take and which does not say when it holds.
 */
const ID = /^(?:UTC|[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){1,2})$/;
const newName = (id: string): string => (Object.hasOwn(RENAMED, id) ? RENAMED[id] ?? id : id);

/** The zone under the one name it is kept by, or null when there is no such zone. */
export function zoneOf(value: string): string | null {
  const id = value.trim();
  if (id.length > 64 || !ID.test(id)) return null;
  const clock = clockOf(id);
  return clock && newName(clock.resolvedOptions().timeZone);
}

let listed: string[] | undefined;
/** Every zone of a place. The table's own where the engine cannot list them. */
function zoneList(): string[] {
  if (listed) return listed;
  const all = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
  let known: string[] = [];
  try { known = all?.("timeZone") ?? []; } catch { /* an engine without this list */ }
  listed = zonesFrom(known);
  return listed;
}
/** Those of an engine's list that are a place, with the table's. */
export const zonesFrom = (known: readonly string[]): string[] =>
  [...new Set([...PLACES.map(([, zone]) => zone), ...known.map(newName).filter((id) => /^(?:Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific)\//.test(id))])].filter((zone) => clockOf(zone));

// ---------------------------------------------------------------- places by name

const cityOf = (zone: string): string => { const last = zone.slice(zone.lastIndexOf("/") + 1); return SPELT[last] ?? last.replace(/_/g, " "); };
const rowOf = new Map(PLACES.map((row) => [row[1], row]));
const zonesIn = new Map<string, number>();
for (const [country] of PLACES) zonesIn.set(country, (zonesIn.get(country) ?? 0) + 1);

/** A zone in a word: the country when it is the only clock there ("India"), else the city ("New York"). "UTC-5" for a fixed one. */
export function zoneName(zone: string): string {
  const fixed = /^Etc\/GMT([+-])(\d{1,2})$/.exec(zone);
  // The sign in these ids is the other way round: "Etc/GMT+5" is five hours behind.
  if (fixed) return `UTC${fixed[1] === "+" ? "-" : "+"}${fixed[2]}`;
  const country = rowOf.get(zone)?.[0];
  return country && zonesIn.get(country) === 1 ? country : cityOf(zone);
}

/** A place that can be chosen: "Pune", and under it "India". */
export interface Place { name: string; sub: string; zone: string }
interface Entry extends Place { /** The name, folded. */ key: string; /** What else may be typed with it, folded. */ with: string; whole: boolean }

const words = (s: string): string => fold(s).replace(/['’]/g, "").replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();
const REGIONS: Record<string, string> = { America: "Americas", Indian: "Indian Ocean", Atlantic: "Atlantic Ocean", Pacific: "Pacific Ocean" };

function entriesOf(zone: string): Entry[] {
  const city = cityOf(zone), row = rowOf.get(zone), [region = "", ...inner] = zone.split("/");
  const entry = (name: string, sub: string, more: string, whole = false): Entry => ({ name, sub: sub === name ? "" : sub, zone, key: words(name), with: words(`${more} ${region}`), whole });
  if (!row) { const sub = inner.length > 1 ? (inner[0] ?? "").replace(/_/g, " ") : (REGIONS[region] ?? region); return [entry(city, sub, sub)]; }
  const [country, , others = ""] = row, single = zonesIn.get(country) === 1;
  const cities = [entry(city, country, country), ...others.split(", ").filter(Boolean).map((name) => entry(name, single ? country : `${country}, same time as ${city}`, country))];
  // A country with one clock is a place of its own; one with several answers with a city for each.
  return [...cities.filter((e) => e.name !== country), single ? entry(country, city, "", true) : { ...entry(city, country, "", true), key: words(country) }];
}
let entries: Entry[] | undefined;
const allEntries = (): Entry[] => { entries ??= zoneList().flatMap(entriesOf); return entries; };

const startsWord = (text: string, start: string): boolean => ` ${text}`.includes(` ${start}`);
/** How well a place fits what was typed: 0 best, -1 not at all. */
function fitOf(e: Entry, q: string): number {
  if (e.key === q) return 0;
  if (e.key.startsWith(q)) return 1;
  if (startsWord(e.key, q)) return 2;
  // "Pune, India", "san francisco usa": each word starts one of the name or of what is around it, and the first is of the name.
  const typed = q.split(" ");
  return typed.length > 1 && startsWord(e.key, typed[0] ?? "") && typed.every((w) => startsWord(`${e.key} ${e.with}`, w)) ? 3 : -1;
}
const asTyped = (text: string): string => {
  const q = words(text), last = q.slice(q.lastIndexOf(" ") + 1);
  if (Object.hasOwn(ALSO, q)) return ALSO[q] ?? q;
  return last !== q && Object.hasOwn(ALSO, last) ? `${q.slice(0, -last.length)}${ALSO[last]}` : q;
};

/** Places whose name fits what was typed, the closest first. A whole country stands before a city that only starts the same. */
export function findPlaces(text: string, most = 6): Place[] {
  // "Asia/Calcutta": the id itself, in full.
  const id = text.includes("/") ? zoneOf(text) : null;
  if (id) return entriesOf(id).slice(0, 1).map(asPlace);
  const q = asTyped(text);
  if (!q) return [];
  const fits = (what: string) => allEntries().map((e, i) => ({ e, i, n: fitOf(e, what) })).filter((x) => x.n >= 0);
  let all = fits(q);
  // "scotl", on the way to "Scotland".
  const also = all.length || q.length < 3 ? undefined : Object.keys(ALSO).find((k) => k.startsWith(q));
  if (also) all = fits(ALSO[also] ?? also);
  const found = all
    .sort((a, b) => a.n - b.n || Number(b.e.whole) - Number(a.e.whole) || Number(rowOf.has(b.e.zone)) - Number(rowOf.has(a.e.zone)) || a.i - b.i);
  const seen = new Set<string>();
  return found.filter(({ e }) => { const key = `${e.name} ${e.zone}`; return !seen.has(key) && !!seen.add(key); }).slice(0, most).map(({ e }) => asPlace(e));
}
const asPlace = ({ name, sub, zone }: Place): Place => ({ name, sub, zone });

/** The zone of a place that is typed in full, when only one place is called that. "United States" is several, and none. */
export function zoneNamed(text: string): string | undefined {
  const q = asTyped(text);
  const zones = q ? new Set(allEntries().filter((e) => e.key === q).map((e) => e.zone)) : new Set<string>();
  return zones.size === 1 ? [...zones][0] : undefined;
}

let table: { countries: Set<string>; cities: Map<string, { country: string; place: Place }> } | undefined;
/** A city of the table that an address names as a part of its own, unless the address names another country. Only ever offered. */
export function placeInAddress(address: string): Place | undefined {
  // "600001 Chennai", "SE-111 22 Stockholm" and "Boston MA 02110": what has a digit is a postcode, and two capitals at the end a state.
  const parts = address.split(/[,\n]/).map((p) => words(p.split(/\s+/).filter((w) => w && !/\d/.test(w)).join(" ").replace(/\s+[A-Z]{2}$/, ""))).filter(Boolean);
  table ??= {
    countries: new Set(PLACES.map(([country]) => words(country))),
    cities: new Map(PLACES.flatMap(([country, zone, others = ""]) => [cityOf(zone), ...others.split(", ").filter(Boolean)].map((name) => [words(name), { country: words(country), place: { name, sub: country, zone } }] as const))),
  };
  const { cities } = table, countries = new Set(parts.map((p) => (Object.hasOwn(ALSO, p) ? ALSO[p] ?? p : p)).filter((p) => table?.countries.has(p)));
  for (const part of parts.reverse()) {
    const city = cities.get(part);
    if (city && (!countries.size || countries.has(city.country))) return city.place;
  }
  return undefined;
}

// ---------------------------------------------------------------- the clock there

/** Minutes since 1970 as the wall clock of a zone counts them; null when the zone is not known here. */
function wallOf(zone: string, at: number): number | null {
  const clock = clockOf(zone);
  if (!clock) return null;
  const part: Record<string, number> = {};
  for (const p of clock.formatToParts(new Date(at))) part[p.type] = Number(p.value);
  // Some engines call midnight 24.
  return (Date.UTC(part.year ?? 0, (part.month ?? 1) - 1, part.day ?? 1) + ((part.hour ?? 0) % 24) * 60 * MINUTE + (part.minute ?? 0) * MINUTE) / MINUTE;
}

export interface There {
  /** Minutes after midnight there. */
  minute: number;
  /** Minutes their clock is ahead of the person's own; less than 0 is behind. */
  ahead: number;
  /** Their day against the person's own: 1 is tomorrow. */
  day: number;
  /** From 22:00 to 7:00 there. */
  night: boolean;
}
/** What the clock says in `zone`, for someone in `here`, at `now`. */
export function timeThere(zone: string, here: string, now: number): There | null {
  const there = wallOf(zone, now), own = wallOf(here, now);
  if (there === null || own === null) return null;
  const minute = there % DAY_MINUTES;
  return { minute, ahead: there - own, day: Math.floor(there / DAY_MINUTES) - Math.floor(own / DAY_MINUTES), night: minute >= 22 * 60 || minute < 7 * 60 };
}

const two = (n: number): string => String(n).padStart(2, "0");
/** "10:45 PM", or "22:45" on a clock of 24 hours. */
export function clockWords(minute: number, hour12: boolean): string {
  const h = Math.floor(minute / 60) % 24, m = two(minute % 60);
  return hour12 ? `${h % 12 || 12}:${m} ${h < 12 ? "AM" : "PM"}` : `${two(h)}:${m}`;
}
const DAYS: Record<number, string> = { [-2]: " the day before yesterday", [-1]: " yesterday", 0: "", 1: " tomorrow", 2: " the day after tomorrow" };
/** "10:45 PM", "1:15 AM tomorrow". */
export const timeWords = (t: There, hour12: boolean): string => clockWords(t.minute, hour12) + (DAYS[t.day] ?? "");

/** "3 h 30 min behind you", "Same time as you". */
export function apartWords(ahead: number): string {
  if (!ahead) return "Same time as you";
  const all = Math.abs(ahead), h = Math.floor(all / 60), m = all % 60;
  return `${[h ? `${h} h` : "", m ? `${m} min` : ""].filter(Boolean).join(" ")} ${ahead < 0 ? "behind" : "ahead of"} you`;
}
/** The line on a person's page: "10:45 PM there, 3 h 30 min behind you. It is night there." */
export function thereWords(t: There, hour12: boolean): string {
  if (!t.ahead) return apartWords(0);
  const line = `${timeWords(t, hour12)} there, ${apartWords(t.ahead)}`;
  return t.night ? `${line}. It is night there.` : line;
}

// ---------------------------------------------------------------- an hour that suits everyone

/** The hours of a day that suit someone, on their own clock. */
const FROM = 9 * 60, TO = 18 * 60;
/** Less than this is not worth proposing. */
const LEAST = 30 * MINUTE;

/** The moment the clock of `zone` says `wall` (minutes since 1970 there). */
function momentOf(zone: string, wall: number): number {
  const guess = wall * MINUTE, off = (at: number): number => ((wallOf(zone, at) ?? 0) - Math.floor(at / MINUTE)) * MINUTE;
  // Twice, for a clock that changed between the guess and the moment.
  return guess - off(guess - off(guess));
}

export interface Shared { /** Moments, in ms. */ from: number; to: number; day: "today" | "tomorrow"; /** It has begun: `from` is now. */ begun: boolean }
/**
 * When it is 9:00 to 18:00 for the person and in every one of `zones`: what is left of it today, else tomorrow's; null when
 * there is no half hour of it on either day. Two such days are 15 hours apart on any clock, so there is never more than one piece in a day.
 */
export function sharedHours(zones: readonly string[], here: string, now: number): Shared | null {
  const own = wallOf(here, now);
  if (own === null || zones.some((z) => !clockOf(z))) return null;
  const today = Math.floor(own / DAY_MINUTES), places = [...new Set(zones)];
  for (const [i, day] of (["today", "tomorrow"] as const).entries()) {
    const start = (today + i) * DAY_MINUTES;
    let piece = { from: momentOf(here, start + FROM), to: momentOf(here, start + TO) };
    for (const zone of places) {
      // Their day can have another date than the person's, up to two away.
      const days = [-2, -1, 0, 1, 2].map((d) => ({ from: Math.max(piece.from, momentOf(zone, start + d * DAY_MINUTES + FROM)), to: Math.min(piece.to, momentOf(zone, start + d * DAY_MINUTES + TO)) }));
      piece = days.reduce((best, p) => (p.to - p.from > best.to - best.from ? p : best));
    }
    const begun = piece.from <= now, from = Math.max(piece.from, now);
    if (piece.to - from >= LEAST) return { from, to: piece.to, day, begun };
  }
  return null;
}

/** "2:30 to 5:30 PM", "11:30 AM to 2:00 PM", "14:30 to 17:30". */
export function spanWords(from: number, to: number, hour12: boolean): string {
  const [a, b] = [clockWords(from, hour12), clockWords(to, hour12)];
  return `${hour12 && a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a} to ${b}`;
}
/** The sentence for several people: a time in the person's own day, or that there is none. */
export function sharedWords(shared: Shared | null, here: string, hour12: boolean): string {
  if (!shared) return `There is no time today or tomorrow that is between ${hour12 ? "9 AM and 6 PM" : "9:00 and 18:00"} for everyone.`;
  const minute = (at: number): number => (wallOf(here, at) ?? 0) % DAY_MINUTES;
  const span = shared.begun ? `now to ${clockWords(minute(shared.to), hour12)}` : spanWords(minute(shared.from), minute(shared.to), hour12);
  return `A time that suits everyone ${shared.day}: ${span} your time.`;
}

/** Who has the same time now, together, the earliest clock first. `none`: how many have no zone on their card. */
export function timesNow<T extends { zone?: string }>(people: readonly T[], here: string, now: number): { groups: { there: There; people: T[] }[]; none: number } {
  const by = new Map<number, { there: There; people: T[] }>();
  const seen = new Map<string, There | null>();
  let none = 0;
  for (const p of people) {
    if (p.zone && !seen.has(p.zone)) seen.set(p.zone, timeThere(p.zone, here, now));
    const there = seen.get(p.zone ?? "");
    if (!there) { none++; continue; }
    const group = by.get(there.ahead);
    if (group) group.people.push(p); else by.set(there.ahead, { there, people: [p] });
  }
  return { groups: [...by.values()].sort((a, b) => a.there.ahead - b.there.ahead), none };
}
