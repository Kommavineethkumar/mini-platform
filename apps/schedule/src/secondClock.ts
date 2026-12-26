// "Second clock" (Labs, `labsSecondClock`, off by default): the hours of Week and Day, and the times of an event, read in one
// other time zone as well. Pure: SecondClockView.tsx draws it. Every time is worked out for its own instant with the time zone
// data of the browser, never from a fixed difference, so half-hour zones and clock changes on either side are right on each day.
import { atMinute, type Span } from "./model";

/** The zone (an IANA name) and what the person calls it. */
export interface ClockChoice { zone: string; name: string }

/** The `storage.kv` key the choice is remembered under, on this device. */
export const CLOCK_KEY = "schedule:secondClock";
export const NAME_MAX = 16;

// ------------------------------------------------------------------ zones

const formats = new Map<string, Intl.DateTimeFormat>();
/** The calendar fields of an instant in a zone. Making a format is slow and a week needs 168 readings: each zone keeps its own. */
function fieldsFormat(zone: string): Intl.DateTimeFormat {
  let f = formats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
    formats.set(zone, f);
  }
  return f;
}

export function isZone(x: unknown): x is string {
  if (typeof x !== "string" || !x || x.length > 64) return false;
  try { fieldsFormat(x); return true; } catch { return false; }
}

/** What was remembered, or null: anything that is not a zone this browser knows is as good as nothing chosen. */
export function parseClock(v: unknown): ClockChoice | null {
  if (typeof v !== "object" || v === null) return null;
  const { zone, name } = v as Record<string, unknown>;
  if (!isZone(zone)) return null;
  const said = typeof name === "string" ? name.trim().slice(0, NAME_MAX) : "";
  return { zone, name: said || zoneOf(zone).city.slice(0, NAME_MAX) };
}

/** Browsers keep some old names for zones. People look for, and read, the name in use now. */
const NAMED_NOW: Record<string, string> = {
  "Asia/Calcutta": "Kolkata", "Asia/Katmandu": "Kathmandu", "Asia/Rangoon": "Yangon", "Asia/Saigon": "Ho Chi Minh City", "Europe/Kiev": "Kyiv",
  "Atlantic/Faeroe": "Faroe", "America/Godthab": "Nuuk", "Africa/Asmera": "Asmara", "Pacific/Enderbury": "Kanton", "Pacific/Ponape": "Pohnpei", "Pacific/Truk": "Chuuk",
};
/** A zone is named after one city, and most people live in another: what else each is looked for by. */
const ALSO: Record<string, string> = {
  "Kolkata": "India, Mumbai, Delhi, New Delhi, Bangalore, Bengaluru, Hyderabad, Chennai, Pune, IST",
  "Los Angeles": "San Francisco, Seattle, San Diego, Portland, Las Vegas, California, Pacific time, PST, PDT",
  "Denver": "Colorado, Salt Lake City, Mountain time, MST, MDT", "Phoenix": "Arizona",
  "Chicago": "Texas, Austin, Dallas, Houston, Minneapolis, Central time, CST, CDT",
  "New York": "Boston, Washington, Atlanta, Miami, Philadelphia, Eastern time, EST, EDT",
  "Toronto": "Ottawa, Montreal, Canada", "Vancouver": "Canada", "Sao Paulo": "Brazil, Rio de Janeiro", "Buenos Aires": "Argentina", "Mexico City": "Mexico",
  "London": "United Kingdom, UK, England, Scotland, Edinburgh, Manchester, GMT, BST", "Dublin": "Ireland", "Lisbon": "Portugal, Porto",
  "Berlin": "Germany, Munich, Hamburg, Frankfurt, Cologne, CET, CEST", "Paris": "France, Lyon", "Madrid": "Spain, Barcelona, Valencia", "Rome": "Italy, Milan",
  "Amsterdam": "Netherlands", "Brussels": "Belgium", "Zurich": "Switzerland, Geneva", "Vienna": "Austria", "Stockholm": "Sweden", "Warsaw": "Poland, Krakow",
  "Kyiv": "Ukraine, Kiev", "Istanbul": "Turkey, Ankara", "Athens": "Greece", "Cairo": "Egypt", "Lagos": "Nigeria, Abuja", "Nairobi": "Kenya", "Johannesburg": "South Africa, Cape Town",
  "Dubai": "United Arab Emirates, UAE, Abu Dhabi", "Riyadh": "Saudi Arabia", "Jerusalem": "Israel, Tel Aviv", "Karachi": "Pakistan, Lahore, Islamabad", "Dhaka": "Bangladesh",
  "Kathmandu": "Nepal", "Colombo": "Sri Lanka", "Bangkok": "Thailand", "Ho Chi Minh City": "Vietnam, Saigon, Hanoi", "Jakarta": "Indonesia", "Manila": "Philippines", "Kuala Lumpur": "Malaysia",
  "Singapore": "SGT", "Hong Kong": "HKT", "Shanghai": "China, Beijing, Shenzhen, Guangzhou", "Taipei": "Taiwan", "Tokyo": "Japan, Osaka, Kyoto, JST", "Seoul": "Korea, South Korea",
  "Sydney": "Australia, Canberra", "Brisbane": "Queensland", "Auckland": "New Zealand, Wellington", "UTC": "GMT, Coordinated Universal Time",
};
/** For a browser that cannot list its zones: enough of the world to choose from. */
const FALLBACK = [
  "Pacific/Honolulu", "America/Anchorage", "America/Los_Angeles", "America/Vancouver", "America/Denver", "America/Phoenix", "America/Chicago", "America/Mexico_City", "America/New_York",
  "America/Toronto", "America/Bogota", "America/Lima", "America/Halifax", "America/Santiago", "America/St_Johns", "America/Sao_Paulo", "America/Argentina/Buenos_Aires", "Atlantic/Azores",
  "Europe/London", "Europe/Dublin", "Europe/Lisbon", "Africa/Lagos", "Europe/Berlin", "Europe/Paris", "Europe/Madrid", "Europe/Rome", "Europe/Amsterdam", "Europe/Brussels", "Europe/Zurich",
  "Europe/Vienna", "Europe/Stockholm", "Europe/Warsaw", "Europe/Athens", "Europe/Kyiv", "Africa/Cairo", "Africa/Johannesburg", "Asia/Jerusalem", "Europe/Istanbul", "Africa/Nairobi",
  "Asia/Riyadh", "Asia/Tehran", "Asia/Dubai", "Asia/Kabul", "Asia/Karachi", "Asia/Kolkata", "Asia/Colombo", "Asia/Kathmandu", "Asia/Dhaka", "Asia/Yangon", "Asia/Bangkok",
  "Asia/Ho_Chi_Minh", "Asia/Jakarta", "Asia/Singapore", "Asia/Kuala_Lumpur", "Asia/Manila", "Asia/Hong_Kong", "Asia/Shanghai", "Asia/Taipei", "Australia/Perth", "Asia/Tokyo", "Asia/Seoul",
  "Australia/Adelaide", "Australia/Darwin", "Australia/Brisbane", "Australia/Sydney", "Pacific/Auckland",
];

export interface Zone { id: string; city: string; region: string; also: string[] }

export function zoneOf(id: string): Zone {
  const parts = id.replace(/_/g, " ").split("/");
  const last = parts[parts.length - 1] ?? id;
  // "America/Indiana/Knox" is Knox, Indiana.
  const city = NAMED_NOW[id] ?? (id === "Asia/Ho_Chi_Minh" ? "Ho Chi Minh City" : parts.length > 2 && !ALSO[last] ? `${last}, ${parts[1]}` : last);
  return { id, city, region: parts.length > 1 ? parts[0] ?? "" : "", also: ALSO[city]?.split(", ") ?? [] };
}

/** Every zone there is to choose from, by city. `list` is the browser's own list, when it has one. */
export function allZones(list: readonly string[] | undefined): Zone[] {
  const ids = list?.length ? list : FALLBACK.filter(isZone);
  return [...new Set([...ids, "UTC"])].map(zoneOf).sort((a, b) => (a.city < b.city ? -1 : a.city > b.city ? 1 : 0));
}

const plain = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** The zones a few typed letters could mean, the likeliest first: a known name for it, then a city starting so, then the rest. */
export function findZones(zones: Zone[], text: string): Zone[] {
  const q = plain(text).replace(/[_/,]+/g, " ").trim();
  if (!q) return [];
  const words = q.split(/\s+/);
  const ranked = zones.flatMap((z) => {
    const city = plain(z.city);
    const also = z.also.map(plain);
    const all = `${city} ${also.join(" ")} ${plain(z.id)}`.split(/[\s,/_]+/);
    if (!words.every((w) => all.some((x) => x.startsWith(w)))) return [];
    return [{ z, rank: city === q || also.includes(q) ? 0 : city.startsWith(q) ? 1 : also.some((a) => a.startsWith(q)) ? 2 : 3 }];
  });
  return ranked.sort((a, b) => a.rank - b.rank).map((r) => r.z);
}

const OFTEN = ["Los Angeles", "New York", "London", "Berlin", "Dubai", "Kolkata", "Singapore", "Tokyo"];
/** What is offered before anything is typed: a few zones around the world, without this device's own. */
export const oftenChosen = (zones: Zone[], own: string): Zone[] =>
  OFTEN.flatMap((city) => zones.find((z) => z.city === city) ?? []).filter((z) => z.id !== own && z.city !== zoneOf(own).city);

// ------------------------------------------------------------------ reading a time in the zone

export interface Reading { hour: number; minute: number; /** Days since 1970 of the calendar date there. */ day: number }

export function readIn(ts: number, zone: string): Reading {
  const v: Record<string, number> = {};
  for (const p of fieldsFormat(zone).formatToParts(ts)) if (p.type !== "literal") v[p.type] = Number(p.value);
  const { year = 1970, month = 1, day = 1, hour = 0, minute = 0 } = v;
  return { hour: hour % 24, minute, day: Date.UTC(year, month - 1, day) / 86_400_000 };
}
const localDay = (ts: number): number => {
  const d = new Date(ts);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
};

/** The same words Schedule uses for a time (model.ts, `clock`): "9 AM", "9:30 AM", or "09:30" on a 24-hour clock. */
function words(r: Reading, hour12: boolean): string {
  const two = (n: number) => String(n).padStart(2, "0");
  if (!hour12) return `${two(r.hour)}:${two(r.minute)}`;
  return `${r.hour % 12 || 12}${r.minute ? `:${two(r.minute)}` : ""} ${r.hour < 12 ? "AM" : "PM"}`;
}
export const clockIn = (ts: number, zone: string, hour12: boolean): string => words(readIn(ts, zone), hour12);

const dayFormats = new Map<string, Intl.DateTimeFormat>();
function dayIn(ts: number, zone: string): string {
  let f = dayFormats.get(zone);
  if (!f) { f = new Intl.DateTimeFormat(undefined, { timeZone: zone, weekday: "short", month: "short", day: "numeric" }); dayFormats.set(zone, f); }
  return f.format(ts);
}

/** "7:30 PM to 8 PM in New York", with the day there when it is not the day here, or when it ends on another one. */
export function spanIn(s: Span, c: ClockChoice, hour12: boolean, dayWords = dayIn): string {
  const [a, b] = [readIn(s.start, c.zone), readIn(s.end, c.zone)];
  const from = a.day !== localDay(s.start) || b.day !== a.day ? `${dayWords(s.start, c.zone)}, ` : "";
  const to = b.day !== a.day ? `${dayWords(s.end, c.zone)}, ` : "";
  return `${from}${words(a, hour12)} to ${to}${words(b, hour12)} in ${c.name}`;
}

// ------------------------------------------------------------------ beside the hours of the grid

export interface HourLabel { hour: number; text: string; /** Said where the date there changes against the day of the column. */ day?: string }

const DAY_WORDS: Record<string, string> = { "-1": "day before", "0": "same day", "1": "next day" };

/** The time there at each hour of one local day, from 1 to 23 (the grid draws no label at midnight). */
export function hoursOf(dayStart: number, zone: string, hour12: boolean): HourLabel[] {
  const out: HourLabel[] = [];
  let was = 0;
  for (let hour = 1; hour < 24; hour++) {
    const at = atMinute(dayStart, hour * 60);
    const r = readIn(at, zone);
    const shift = r.day - localDay(at);
    out.push({ hour, text: words(r, hour12), ...(shift !== was ? { day: DAY_WORDS[String(shift)] ?? "" } : {}) });
    was = shift;
  }
  return out;
}

export interface ColumnPlan {
  /** What stands beside the hours, right for most of the days shown. */
  gutter: HourLabel[];
  /** For a day on which the clocks here or there differ from that: the hours that read otherwise, drawn in the day itself. */
  own: { day: number; labels: HourLabel[] }[];
}

/** One column of hours serves a whole week except when clocks change in it. Then most days share it and the others carry their own. */
export function planColumn(days: number[], zone: string, hour12: boolean): ColumnPlan {
  const read = days.map((day) => ({ day, labels: hoursOf(day, zone, hour12) }));
  const same = (a: HourLabel[], b: HourLabel[]) => a.every((x, i) => x.text === b[i]?.text && x.day === b[i]?.day);
  const shared = read.map((r) => read.filter((o) => same(r.labels, o.labels)).length);
  const gutter = read[shared.indexOf(Math.max(...shared))]?.labels ?? [];
  return {
    gutter,
    own: read.map((r) => ({ day: r.day, labels: r.labels.filter((x, i) => x.text !== gutter[i]?.text || x.day !== gutter[i]?.day) })).filter((r) => r.labels.length > 0),
  };
}

/** This device's own zone, or "" when the browser cannot say. */
export function ownZone(): string {
  try { return new Intl.DateTimeFormat().resolvedOptions().timeZone ?? ""; } catch { return ""; }
}

/** The list the browser keeps, or undefined for one too old to have it. */
export function browserZones(): string[] | undefined {
  try { return (Intl as { supportedValuesOf?: (key: "timeZone") => string[] }).supportedValuesOf?.("timeZone"); } catch { return undefined; }
}
