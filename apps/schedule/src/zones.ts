// Time zones by their IANA names ("Europe/Berlin"), worked out with Intl.DateTimeFormat: no table of rules ships with
// Schedule, so a zone is known when this device knows it. Pure.
//
// A "wall" time is what a clock in a zone reads, held as the epoch milliseconds that would read the same in UTC. Calendar
// maths on a wall time is plain UTC arithmetic; `instantOf` takes it back to the real instant. Two rules at the edges:
//  - a clock time that is skipped when clocks go forward (02:30 on that night) is read as the time the same distance
//    after the change (03:30, or 02:45 where the clocks move 30 minutes);
//  - a clock time that happens twice when clocks go back is the first of the two.
// Both are what RFC 5545 asks of a calendar file and what a browser does with its own zone.

const SHAPE = /^[A-Za-z0-9_+\-/]{1,64}$/;
const DAY_MS = 86_400_000;
const QUARTER_HOUR = 900_000;

/** Whether a value could be the name of a zone at all: what is kept on an event. A device may still not know it. */
export const zoneShape = (x: unknown): x is string => typeof x === "string" && SHAPE.test(x);

const formats = new Map<string, Intl.DateTimeFormat | null>();
function formatOf(zone: string): Intl.DateTimeFormat | null {
  let f = formats.get(zone);
  if (f === undefined) {
    try {
      f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    } catch { f = null; }
    if (formats.size > 600) formats.clear();
    formats.set(zone, f);
  }
  return f;
}

/** Whether this device knows a zone by that name. */
export const knownZone = (zone: unknown): zone is string => zoneShape(zone) && formatOf(zone) !== null;

/** This device's own zone, or undefined when it cannot be told. */
export function deviceZone(): string | undefined {
  try {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return knownZone(zone) ? zone : undefined;
  } catch { return undefined; }
}

const offsets = new Map<string, number>();

/** How far a zone's clocks are ahead of UTC at an instant, in milliseconds. The zone must be known. */
export function offsetAt(ts: number, zone: string): number {
  // Clocks change on a quarter hour everywhere they still change, so one answer serves each quarter hour.
  const key = `${zone}|${Math.floor(ts / QUARTER_HOUR)}`;
  const cached = offsets.get(key);
  if (cached !== undefined) return cached;
  const format = formatOf(zone);
  if (!format) throw new RangeError(`Unknown time zone: ${zone}`);
  const whole = Math.floor(ts / 1000) * 1000;
  const p: Record<string, number> = {};
  for (const part of format.formatToParts(whole)) if (part.type !== "literal") p[part.type] = Number(part.value);
  const part = (name: string) => p[name] ?? 0;
  const offset = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour") % 24, part("minute"), part("second")) - whole;
  if (offsets.size > 20_000) offsets.clear();
  offsets.set(key, offset);
  return offset;
}

/** What a clock in the zone reads at an instant, as a wall time. */
export const wallOf = (ts: number, zone: string): number => ts + offsetAt(ts, zone);

/** The instant a clock in the zone reads a wall time. See the two rules at the top for a time that is skipped or happens twice. */
export function instantOf(wall: number, zone: string): number {
  const before = offsetAt(wall - DAY_MS, zone);
  const after = offsetAt(wall + DAY_MS, zone);
  const [first, second] = [wall - Math.max(before, after), wall - Math.min(before, after)];
  if (wallOf(first, zone) === wall) return first;
  if (wallOf(second, zone) === wall) return second;
  return wall - before;
}

/** What this device's own clock reads at an instant, as a wall time. */
export function localWallOf(ts: number): number {
  const d = new Date(ts);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
}

/** The instant this device's own clock reads a wall time. */
export function localInstantOf(wall: number): number {
  const d = new Date(wall);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()).getTime();
}

/** "GMT+5:30", "GMT-4", "GMT": how far ahead of UTC, in words. */
export function offsetSaid(offset: number): string {
  const minutes = Math.round(Math.abs(offset) / 60_000);
  if (minutes === 0) return "GMT";
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return `GMT${offset < 0 ? "-" : "+"}${h}${m ? `:${String(m).padStart(2, "0")}` : ""}`;
}

/** A zone's name as people read it: "America/New_York" is "America/New York". */
export const zoneLabel = (zone: string): string => zone.replace(/_/g, " ");
/** The place a zone is named after: "New York" for "America/New_York". */
export const zonePlace = (zone: string): string => zoneLabel(zone.slice(zone.lastIndexOf("/") + 1));

let listed: string[] | undefined;
/** The zones this device can offer to choose from, by name. */
export function zoneChoices(): string[] {
  if (!listed) {
    let all: string[] = [];
    try { all = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone") ?? []; } catch { all = []; }
    if (all.length === 0) all = [...new Set(Object.values(WINDOWS_ZONES))].filter(knownZone).sort();
    listed = all.includes("UTC") ? all : ["UTC", ...all];
  }
  return listed;
}

// ------------------------------------------------------------------ changes of the clocks

export interface ZoneChange { /** The instant the clocks change. */ at: number; from: number; to: number }

/** Every change of a zone's clocks from `start` up to `end`, in order. Bounded: it looks once a day and then narrows. */
export function zoneChanges(zone: string, start: number, end: number): ZoneChange[] {
  const out: ZoneChange[] = [];
  const minute = (ts: number) => Math.floor(ts / 60_000) * 60_000;
  const stop = minute(end);
  let at = minute(start);
  let offset = offsetAt(at, zone);
  while (at < stop && out.length < 64) {
    const next = Math.min(stop, at + DAY_MS);
    const then = offsetAt(next, zone);
    if (then !== offset) {
      // `lo` is before the change and `hi` at or after it; both are whole minutes.
      let [lo, hi] = [at, next];
      while (hi - lo > 60_000) {
        const mid = lo + Math.max(1, Math.floor((hi - lo) / 120_000)) * 60_000;
        if (offsetAt(mid, zone) === offset) lo = mid; else hi = mid;
      }
      out.push({ at: hi, from: offset, to: then });
      offset = then;
    }
    at = next;
  }
  return out;
}

// ------------------------------------------------------------------ names other calendars use

/** The zones Windows and Outlook name their own way, for the names a calendar file is most likely to carry. */
export const WINDOWS_ZONES: Record<string, string> = {
  "Dateline Standard Time": "Etc/GMT+12", "UTC-11": "Etc/GMT+11", "Hawaiian Standard Time": "Pacific/Honolulu", "Alaskan Standard Time": "America/Anchorage",
  "Pacific Standard Time": "America/Los_Angeles", "Pacific Standard Time (Mexico)": "America/Tijuana", "US Mountain Standard Time": "America/Phoenix",
  "Mountain Standard Time": "America/Denver", "Mountain Standard Time (Mexico)": "America/Mazatlan", "Central Standard Time": "America/Chicago",
  "Central Standard Time (Mexico)": "America/Mexico_City", "Canada Central Standard Time": "America/Regina", "Central America Standard Time": "America/Guatemala",
  "Eastern Standard Time": "America/New_York", "US Eastern Standard Time": "America/Indiana/Indianapolis", "SA Pacific Standard Time": "America/Bogota",
  "Venezuela Standard Time": "America/Caracas", "Atlantic Standard Time": "America/Halifax", "SA Western Standard Time": "America/La_Paz",
  "Pacific SA Standard Time": "America/Santiago", "Newfoundland Standard Time": "America/St_Johns", "E. South America Standard Time": "America/Sao_Paulo",
  "Argentina Standard Time": "America/Argentina/Buenos_Aires", "SA Eastern Standard Time": "America/Cayenne", "Greenland Standard Time": "America/Nuuk",
  "Montevideo Standard Time": "America/Montevideo", "UTC-02": "Etc/GMT+2", "Azores Standard Time": "Atlantic/Azores", "Cape Verde Standard Time": "Atlantic/Cape_Verde",
  "UTC": "UTC", "Coordinated Universal Time": "UTC", "GMT Standard Time": "Europe/London", "Greenwich Standard Time": "Atlantic/Reykjavik", "Morocco Standard Time": "Africa/Casablanca",
  "W. Europe Standard Time": "Europe/Berlin", "Central Europe Standard Time": "Europe/Budapest", "Romance Standard Time": "Europe/Paris",
  "Central European Standard Time": "Europe/Warsaw", "W. Central Africa Standard Time": "Africa/Lagos", "GTB Standard Time": "Europe/Bucharest",
  "Middle East Standard Time": "Asia/Beirut", "Egypt Standard Time": "Africa/Cairo", "South Africa Standard Time": "Africa/Johannesburg",
  "FLE Standard Time": "Europe/Kyiv", "Israel Standard Time": "Asia/Jerusalem", "E. Europe Standard Time": "Europe/Chisinau", "Jordan Standard Time": "Asia/Amman",
  "Turkey Standard Time": "Europe/Istanbul", "Arabic Standard Time": "Asia/Baghdad", "Arab Standard Time": "Asia/Riyadh", "Russian Standard Time": "Europe/Moscow",
  "Belarus Standard Time": "Europe/Minsk", "E. Africa Standard Time": "Africa/Nairobi", "Iran Standard Time": "Asia/Tehran", "Arabian Standard Time": "Asia/Dubai",
  "Azerbaijan Standard Time": "Asia/Baku", "Georgian Standard Time": "Asia/Tbilisi", "Caucasus Standard Time": "Asia/Yerevan", "Afghanistan Standard Time": "Asia/Kabul",
  "West Asia Standard Time": "Asia/Tashkent", "Pakistan Standard Time": "Asia/Karachi", "India Standard Time": "Asia/Kolkata", "Sri Lanka Standard Time": "Asia/Colombo",
  "Nepal Standard Time": "Asia/Kathmandu", "Central Asia Standard Time": "Asia/Almaty", "Bangladesh Standard Time": "Asia/Dhaka", "Myanmar Standard Time": "Asia/Yangon",
  "SE Asia Standard Time": "Asia/Bangkok", "China Standard Time": "Asia/Shanghai", "Singapore Standard Time": "Asia/Singapore", "W. Australia Standard Time": "Australia/Perth",
  "Taipei Standard Time": "Asia/Taipei", "Tokyo Standard Time": "Asia/Tokyo", "Korea Standard Time": "Asia/Seoul", "Cen. Australia Standard Time": "Australia/Adelaide",
  "AUS Central Standard Time": "Australia/Darwin", "E. Australia Standard Time": "Australia/Brisbane", "AUS Eastern Standard Time": "Australia/Sydney",
  "Tasmania Standard Time": "Australia/Hobart", "Lord Howe Standard Time": "Australia/Lord_Howe", "West Pacific Standard Time": "Pacific/Port_Moresby",
  "Central Pacific Standard Time": "Pacific/Guadalcanal", "New Zealand Standard Time": "Pacific/Auckland", "Fiji Standard Time": "Pacific/Fiji",
  "Tonga Standard Time": "Pacific/Tongatapu", "Samoa Standard Time": "Pacific/Apia",
};
const WINDOWS_LOWER = new Map(Object.entries(WINDOWS_ZONES).map(([k, v]) => [k.toLowerCase(), v]));
/** Kyiv was Kiev until 2022, and a device may know only one of the two. */
const OLDER_NAME: Record<string, string> = { "Europe/Kyiv": "Europe/Kiev", "America/Nuuk": "America/Godthab", "Asia/Yangon": "Asia/Rangoon", "Asia/Kolkata": "Asia/Calcutta", "Asia/Kathmandu": "Asia/Katmandu" };

/**
 * One-word names IANA keeps for clocks that never change (UTC-5, -7, -10). A file that says "EST" nearly always means a
 * place whose clocks do change, and describes it in its own VTIMEZONE block: that is read instead, so these are not taken.
 */
const FIXED_ABBREVIATION = /^(EST|MST|HST)$/i;

/**
 * The IANA zone a calendar file's TZID means, or undefined when it cannot be told: an IANA name as it is, one inside
 * a longer id ("/mozilla.org/20050126_1/Europe/Berlin"), a zone named by one word ("Japan", "CET"), or a name Windows
 * uses ("W. Europe Standard Time").
 */
export function zoneOfTzid(tzid: string): string | undefined {
  const name = tzid.trim().replace(/^"|"$/g, "").trim();
  if (!name || name.length > 120) return undefined;
  const windows = WINDOWS_LOWER.get(name.toLowerCase());
  if (windows) return knownZone(windows) ? windows : knownZone(OLDER_NAME[windows]) ? OLDER_NAME[windows] : undefined;
  if (/^(UTC|GMT)$/i.test(name)) return "UTC";
  const parts = name.split("/").filter(Boolean);
  // The longest name first: Region/Area/City, Region/City, then a zone named by one word ("Japan", "CET", "Singapore").
  for (const take of [3, 2, 1]) {
    if (parts.length < take) continue;
    const tail = parts.slice(-take).join("/");
    if (take === 1 && FIXED_ABBREVIATION.test(tail)) continue;
    if (knownZone(tail)) return tail;
  }
  return undefined;
}

