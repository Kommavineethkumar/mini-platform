// A clock time in a named time zone, as an instant: for a series that keeps the clock of where it was made (model.ts), for calendar
// files (ics.ts) and for the dates of a web page (fromPage.ts). Pure.
/** One per zone: making one is slow, and a long calendar asks for the same few thousands of times. */
const formats = new Map<string, Intl.DateTimeFormat>();
function formatIn(zone: string): Intl.DateTimeFormat {
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    formats.set(zone, format);
  }
  return format;
}

const HOUR = 3_600_000;
/** How far each zone's clocks are from UTC, by quarter of an hour: no zone changes its clocks between two of those. */
const offsets = new Map<string, number>();
function offsetAt(zone: string, ts: number): number {
  const at = Math.floor(ts / (HOUR / 4)), key = `${zone} ${at}`;
  let offset = offsets.get(key);
  if (offset === undefined) {
    const p: Record<string, number> = {}, from = at * (HOUR / 4);
    for (const part of formatIn(zone).formatToParts(from)) if (part.type !== "literal") p[part.type] = Number(part.value);
    const part = (name: string) => p[name] ?? 0;
    offset = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour") % 24, part("minute"), part("second")) - from;
    if (offsets.size > 20_000) offsets.clear();
    offsets.set(key, offset);
  }
  return offset;
}

const unknown = new Set<string>();
/** Whether this device knows the time zone. */
export function knowsZone(x: unknown): x is string {
  if (typeof x !== "string" || !x || x.length > 64 || unknown.has(x)) return false;
  try { formatIn(x); return true; } catch { if (unknown.size > 200) unknown.clear(); unknown.add(x); return false; }
}

/** This device's time zone by its IANA name, or undefined when it cannot be told. */
export const zoneHere = (): string | undefined => { try { return new Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; } };

/** What the clocks of a zone read at an instant, as the milliseconds that reading would be in UTC. */
export const wallIn = (zone: string, ts: number): number => ts + offsetAt(zone, ts);

/** The instant the clocks of a zone read this. As `Date` does here: a time that clocks skip moves on by as much, of one they show twice it is the first. */
export function instantOf(zone: string, wall: number): number {
  const before = offsetAt(zone, wall - 24 * HOUR), after = offsetAt(zone, wall + 24 * HOUR);
  return offsetAt(zone, wall - before) !== before && offsetAt(zone, wall - after) === after ? wall - after : wall - before;
}

/** The instant a clock time is in a named zone. Throws a RangeError for a zone this device does not know. */
export const zonedInstant = (y: number, mo: number, d: number, h: number, mi: number, s: number, zone: string): number => instantOf(zone, Date.UTC(y, mo - 1, d, h, mi, s));
