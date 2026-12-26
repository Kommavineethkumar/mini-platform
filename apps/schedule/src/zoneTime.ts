// A clock time in a named time zone, as an instant: for calendar files (ics.ts) and for the dates of a web page (fromPage.ts). Pure.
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

/** The instant a clock time is in a named zone. Throws a RangeError for a zone this device does not know. */
export function zonedInstant(y: number, mo: number, d: number, h: number, mi: number, s: number, zone: string): number {
  const format = formatIn(zone);
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  const offsetAt = (ts: number) => {
    const p: Record<string, number> = {};
    for (const part of format.formatToParts(ts)) if (part.type !== "literal") p[part.type] = Number(part.value);
    const part = (name: string) => p[name] ?? 0;
    return Date.UTC(part("year"), part("month") - 1, part("day"), part("hour") % 24, part("minute"), part("second")) - ts;
  };
  const guess = wall - offsetAt(wall);
  return wall - offsetAt(guess);
}
