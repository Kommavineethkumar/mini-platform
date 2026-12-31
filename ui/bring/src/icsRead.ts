// Reading a calendar file (.ics, RFC 5545) that another tool made: airlines, hotels, travel planners, calendars. Only what an
// event says about itself is read; repeats are told, not expanded. Pure, and it runs in an app's worker.
//
// Times: one with a zone name (TZID) or with none keeps its clock time, because "09:40 from Lisbon" is what a ticket says. One in
// UTC (ending in Z) names an instant and no place, so it becomes this device's own clock time, and `utc` tells the caller.

export interface IcsMoment {
  /** "2026-12-24" */
  day: string;
  /** "09:40". Absent for a whole day. */
  time?: string;
  /** Written as UTC, so the time is this device's and may not be the one at the place. */
  utc?: true;
}

export interface IcsFound {
  uid: string;
  title: string;
  start: IcsMoment;
  /** For a whole day event the last day, included. Absent when the file gives no end. Before the start only where each has the clock of another place. */
  end?: IcsMoment;
  place: string;
  note: string;
  /** Only an http or https address. */
  url: string;
  /** The rule after "RRULE:" when it repeats. */
  repeat: string;
  cancelled: boolean;
  categories: string;
}

export interface IcsFile {
  /** What the file calls the calendar, or "". */
  name: string;
  events: IcsFound[];
  /** Events that were left out: no day that exists, or damaged. */
  unread: number;
  /** There were more events than were read. */
  more: boolean;
}

export const ICS_READ_MAX = 2000;
const TITLE_MAX = 500, NOTE_MAX = 20_000;

interface Line { name: string; params: Map<string, string>; value: string }

function readLine(line: string): Line | null {
  let i = 0;
  const until = (stop: string): string => {
    const from = i;
    while (i < line.length && !stop.includes(line[i] ?? "")) i++;
    return line.slice(from, i);
  };
  const name = until(";:").toUpperCase();
  if (!name || i >= line.length) return null;
  const params = new Map<string, string>();
  while (line[i] === ";") {
    i++;
    const key = until("=;:").toUpperCase();
    if (line[i] !== "=") continue;
    i++;
    let value: string;
    if (line[i] === '"') {
      i++;
      value = until('"');
      if (line[i] !== '"') return null;
      i++;
      until(";:");
    } else value = until(";:");
    params.set(key, value);
  }
  return line[i] === ":" ? { name, params, value: line.slice(i + 1) } : null;
}

const plain = (s: string): string => s.replace(/\\([\\;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));
const two = (n: number): string => String(n).padStart(2, "0");

const DAY_MS = 86_400_000;
const shift = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** An instant as this device's own clock shows it. */
const momentHere = (at: Date): IcsMoment => ({ day: `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`, time: `${two(at.getHours())}:${two(at.getMinutes())}`, utc: true });

function moment(value: string): IcsMoment | null {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/i.exec(value.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const place = new Date(Date.UTC(y, mo - 1, d));
  if (y < 1900 || y > 2199 || place.getUTCMonth() !== mo - 1 || place.getUTCDate() !== d) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  if (m[4] === undefined) return { day };
  const h = Number(m[4]), mi = Number(m[5]);
  if (h > 23 || mi > 59) return null;
  if (!m[7]) return { day, time: `${two(h)}:${two(mi)}` };
  return momentHere(new Date(Date.UTC(y, mo - 1, d, h, mi)));
}

/** "PT2H30M", "P3D", "P1W" in minutes. */
function minutes(value: string): number | null {
  const m = /^\+?P(?:(\d{1,4})W)?(?:(\d{1,5})D)?(?:T(?:(\d{1,5})H)?(?:(\d{1,6})M)?(?:\d{1,7}S)?)?$/i.exec(value.trim());
  if (!m || value.trim().length < 3) return null;
  const n = (s: string | undefined): number => Number(s ?? 0);
  return ((n(m[1]) * 7 + n(m[2])) * 24 + n(m[3])) * 60 + n(m[4]);
}

function after(start: IcsMoment, mins: number): IcsMoment {
  if (!start.time) return { day: shift(start.day, Math.max(0, Math.ceil(mins / 1440) - 1)) };
  // A time that was written as UTC is a moment on this device's clock, which can change its hour before the end.
  if (start.utc) return momentHere(new Date(Date.parse(`${start.day}T${start.time}:00`) + mins * 60_000));
  const at = new Date(Date.parse(`${start.day}T${start.time}:00Z`) + mins * 60_000).toISOString();
  return { day: at.slice(0, 10), time: at.slice(11, 16) };
}

/** Whether a text is a calendar file at all. */
export const isIcs = (text: string): boolean => /^\ufeff?\s*BEGIN:VCALENDAR\b/i.test(text.slice(0, 200));

export function readIcs(text: string, max = ICS_READ_MAX): IcsFile {
  const out: IcsFile = { name: "", events: [], unread: 0, more: false };
  // A line that begins with a space or tab goes on from the one before it. Some tools leave blank lines between.
  const lines = text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  // Blocks inside an event (an alarm) have lines of the same names, so only the event's own level is read.
  const open: string[] = [];
  let props = new Map<string, Line>();
  for (const raw of lines) {
    if (!raw.trim()) continue;
    const line = readLine(raw);
    if (!line) continue;
    if (line.name === "BEGIN") {
      open.push(line.value.trim().toUpperCase());
      if (open[open.length - 1] === "VEVENT") props = new Map();
      if (open.length > 20) break;
      continue;
    }
    const inside = open[open.length - 1];
    if (line.name === "END") {
      const kind = line.value.trim().toUpperCase();
      if (kind === "VEVENT" && inside === "VEVENT") {
        if (out.events.length >= max) { out.more = true; break; }
        const event = eventOf(props);
        if (event) out.events.push(event);
        else out.unread++;
      }
      const at = open.lastIndexOf(kind);
      if (at >= 0) open.length = at;
      continue;
    }
    if (inside === "VEVENT") { if (!props.has(line.name)) props.set(line.name, line); }
    else if (inside === "VCALENDAR" && (line.name === "X-WR-CALNAME" || line.name === "NAME") && !out.name) out.name = plain(line.value).trim().slice(0, TITLE_MAX);
  }
  return out;
}

function eventOf(props: ReadonlyMap<string, Line>): IcsFound | null {
  const words = (name: string, max: number): string => plain(props.get(name)?.value ?? "").trim().slice(0, max);
  const start = moment(props.get("DTSTART")?.value ?? "");
  if (!start) return null;
  const given = props.get("DTEND"), lasts = minutes(props.get("DURATION")?.value ?? "");
  let end = given ? moment(given.value) : lasts === null ? null : after(start, lasts);
  // The end of a whole day event is the first day after it.
  if (given && end && !end.time && !start.time) end = { day: shift(end.day, -1) };
  // A flight west lands by another clock than it left by: that can be earlier, over the date line even the day before.
  const zones = [props.get("DTSTART"), given].map((l) => l?.params.get("TZID") ?? ""), west = !!end?.time && !!start.time && !!zones[0] && !!zones[1] && zones[0] !== zones[1] && end.day >= shift(start.day, -1);
  if (end && !west && `${end.day}${end.time ?? ""}` < `${start.day}${end.time ? start.time ?? "" : ""}`) end = null;
  const url = (props.get("URL")?.value ?? "").trim();
  return {
    uid: words("UID", 1000), title: words("SUMMARY", TITLE_MAX).replace(/\s+/g, " "), start, ...(end ? { end } : {}),
    place: words("LOCATION", TITLE_MAX).replace(/\s*\n\s*/g, ", ").replace(/\s+/g, " "), note: words("DESCRIPTION", NOTE_MAX),
    url: /^https?:\/\/[^\s]+$/i.test(url) && url.length <= 2000 ? url : "",
    repeat: (props.get("RRULE")?.value ?? "").trim().slice(0, TITLE_MAX), cancelled: words("STATUS", 40).toUpperCase() === "CANCELLED",
    categories: words("CATEGORIES", TITLE_MAX),
  };
}
