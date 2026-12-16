// Calendar files (.ics, RFC 5545): the events of the schedule written as VEVENTs, and a file read back into events.
// Pure: the app hands the text to the person as a file, and reads the file they choose.
//
// What a calendar file can carry of an event: its title, times, notes, join link, people, kind, how it repeats and its
// time zone. Whether it is a live session in Mini is not written: a calendar file has no word for it. Times follow the model:
//  - an event with a time zone is written as clock times in that zone (`TZID`), wherever it is exported;
//  - a single event without one is one instant, so it is written in UTC;
//  - an event from midnight to midnight is an all-day event, written as dates;
//  - a series without a zone keeps its clock time on the device reading it, so it is written in this device's zone.
// Every zone a time is written in gets a VTIMEZONE block that describes its clocks, because not every calendar knows
// the IANA names (Outlook does not). Reading takes a TZID that is an IANA name, a name Windows uses, or a zone the
// file's own VTIMEZONE block describes. `X-MINI-ZONE` carries what the times alone cannot say, so Schedule reads its
// own file back unchanged: `NONE` on a series that names no zone, and the zone's name where no TZID holds it.
import {
  KINDS, LIMITS, LOCAL, dayFromKeyIn, dayKeyIn, eventProblem, isJoinLink, isWeekendIn, lastDayIn, timeIn,
  type EventKind, type OwnTime, type Person, type ScheduleEvent,
} from "./model";
import { instantOf, knownZone, localWallOf, offsetAt, zoneChanges, zoneOfTzid, zoneShape } from "./zones";

export interface IcsEvent { id: string; value: ScheduleEvent }
export interface IcsSkipped { title: string; reason: string }
export interface IcsRead {
  events: IcsEvent[];
  /** What was in the file and is not in `events`, each with why. */
  skipped: IcsSkipped[];
  /** How many events had a title or notes cut to the length Schedule keeps. */
  shortened: number;
  /** How many events are in a zone known only from the file's own description: their times are right, but no zone is kept on them. */
  zoneless: number;
}

/** The largest file read (in characters, which is at most its size in bytes) and the most events taken from one file. */
export const ICS_LIMITS = { bytes: 5 * 1024 * 1024, events: 500, zones: 100, zoneParts: 64, zoneDates: 400 } as const;
export const ICS_MIME = "text/calendar;charset=utf-8";

const UID_HOST = "@schedule.mini";
const PERSON_URN = "urn:mini:person:";
const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const WORKDAYS = "FR,MO,TH,TU,WE";
const ZONE_MARK = "X-MINI-ZONE";
const DAY_MS = 86_400_000;
const two = (n: number) => String(n).padStart(2, "0");

/** This device's time zone by its IANA name, or undefined when it cannot be told (then times are written in UTC). */
function localZone(): string | undefined {
  try {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone && zone !== "UTC" && zone !== "Etc/UTC" && /^[A-Za-z0-9_+\-/]+$/.test(zone) ? zone : undefined;
  } catch { return undefined; }
}

// ------------------------------------------------------------------ writing

const escapeText = (s: string): string => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n?|\n/g, "\\n");
/** A parameter value (RFC 6868): always quoted, with `^` standing in for what a quoted value cannot hold. */
const param = (s: string): string => `"${s.replace(/\^/g, "^^").replace(/"/g, "^'").replace(/\r\n?|\n/g, "^n")}"`;

/** One content line folded to at most 75 bytes a line, never inside a character. Continuation lines start with a space. */
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const out: string[] = [];
  let current = "", size = 0;
  for (const ch of line) {
    const n = encoder.encode(ch).length;
    if (size + n > 75) { out.push(current); current = " "; size = 1; }
    current += ch; size += n;
  }
  out.push(current);
  return out.join("\r\n");
}

// Dates and clock times are written from wall times (see zones.ts).
const dateOf = (wall: number): string => { const d = new Date(wall); return `${String(d.getUTCFullYear()).padStart(4, "0")}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}`; };
const localOf = (wall: number): string => { const d = new Date(wall); return `${dateOf(wall)}T${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}`; };
const utcOf = (ts: number): string => `${localOf(ts)}Z`;

/** The RRULE of a series, in words another calendar expands to the same days. `e` holds times in `own.cal`. */
function ruleOf(e: ScheduleEvent, own: OwnTime, allDay: boolean): string {
  const { cal } = own;
  const [, month, dom] = cal.fields(e.start);
  const parts: string[] = [];
  switch (e.repeat) {
    case "daily": parts.push("FREQ=DAILY"); break;
    case "weekly": parts.push("FREQ=WEEKLY"); break;
    case "weekdays": parts.push("FREQ=WEEKLY"); break;
    case "monthly": parts.push("FREQ=MONTHLY"); break;
    default: parts.push("FREQ=YEARLY");
  }
  if (e.every !== undefined && e.every > 1) parts.push(`INTERVAL=${e.every}`);
  if (e.repeat === "weekdays") parts.push("BYDAY=MO,TU,WE,TH,FR");
  // A plain monthly rule on the 31st skips shorter months in RFC 5545. Schedule's rule is "or the month's last day":
  // the last one of the days 28..31 that the month has. The same for a yearly 29 February.
  if (e.repeat === "monthly" && dom > 28) parts.push(`BYMONTHDAY=${Array.from({ length: dom - 27 }, (_, i) => 28 + i).join(",")}`, "BYSETPOS=-1");
  if (e.repeat === "yearly" && month === 1 && dom === 29) parts.push("BYMONTH=2", "BYMONTHDAY=28,29", "BYSETPOS=-1");
  const last = lastDayIn(cal, e);
  if (e.count !== undefined && e.until === undefined) parts.push(`COUNT=${e.count}`);
  else if (last !== null) parts.push(`UNTIL=${allDay ? dateOf(wallIn(own, last)) : utcOf(own.toReal(cal.atMinute(last, 1439) + 59_000))}`);
  return parts.join(";");
}

/** A time in `own.cal` as a wall time. */
const wallIn = (own: OwnTime, at: number): number => (own.zone ? at : localWallOf(at));

const offsetOf = (offset: number): string => {
  const minutes = Math.round(Math.abs(offset) / 60_000);
  return `${offset < 0 ? "-" : "+"}${two(Math.floor(minutes / 60))}${two(minutes % 60)}`;
};

/** A change of the clocks as a yearly rule ("the second Sunday of March"), when the year after follows the same one. */
function yearlyRule(wall: number, nextWall: number | undefined): { rule: string; first: number } | null {
  if (nextWall === undefined) return null;
  const [a, b] = [new Date(wall), new Date(nextWall)];
  if (a.getUTCMonth() !== b.getUTCMonth() || wall % DAY_MS !== nextWall % DAY_MS) return null;
  const month = a.getUTCMonth();
  const clock = wall % DAY_MS;
  const daysIn = (year: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  if (a.getUTCDay() === b.getUTCDay()) {
    const dow = a.getUTCDay();
    const isLast = (d: Date) => d.getUTCDate() + 7 > daysIn(d.getUTCFullYear());
    const nth = (d: Date) => Math.ceil(d.getUTCDate() / 7);
    const ordinal = isLast(a) && isLast(b) ? -1 : nth(a) === nth(b) ? nth(a) : null;
    if (ordinal !== null) {
      // The rule is written as starting in 1970, the way zone files are: the same weekday of the same month that year.
      const firstOfMonth = new Date(Date.UTC(1970, month, 1)).getUTCDay();
      const firstDay = 1 + ((dow - firstOfMonth + 7) % 7);
      const day = ordinal === -1 ? firstDay + 7 * Math.floor((daysIn(1970) - firstDay) / 7) : firstDay + 7 * (ordinal - 1);
      return { rule: `FREQ=YEARLY;BYMONTH=${month + 1};BYDAY=${ordinal}${WEEKDAY_CODES[dow]}`, first: Date.UTC(1970, month, day) + clock };
    }
  }
  if (a.getUTCDate() === b.getUTCDate()) return { rule: `FREQ=YEARLY;BYMONTH=${month + 1};BYMONTHDAY=${a.getUTCDate()}`, first: Date.UTC(1970, month, a.getUTCDate()) + clock };
  return null;
}

/**
 * The VTIMEZONE block of a zone: how its clocks run in the year of `now`. Two changes a year that follow a yearly rule
 * are written as that rule; a zone whose clocks do not change is one fixed offset; anything else (a zone that changes by
 * decree) is each change from the year before to three years on, written out one by one.
 */
export function zoneBlock(zone: string, now: number): string[] {
  const year = Math.min(Math.max(new Date(now).getUTCFullYear(), 1971), 9000);
  const yearOf = (y: number) => zoneChanges(zone, Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1));
  const part = (c: { from: number; to: number }, start: number, rule?: string) => {
    const kind = c.to > c.from ? "DAYLIGHT" : "STANDARD";
    return [`BEGIN:${kind}`, `DTSTART:${localOf(start)}`, `TZOFFSETFROM:${offsetOf(c.from)}`, `TZOFFSETTO:${offsetOf(c.to)}`, ...(rule ? [`RRULE:${rule}`] : []), `END:${kind}`];
  };
  const lines = ["BEGIN:VTIMEZONE", `TZID:${zone}`];
  const [changes, after] = [yearOf(year), yearOf(year + 1)];
  // The clock time of a change is told on the clock that is about to change.
  const rules = changes.length === 2 && after.length === 2 ? changes.map((c, i) => { const next = after[i]; return yearlyRule(c.at + c.from, next && next.at + next.from); }) : [];
  const [first, second] = rules;
  if (changes.length === 0 && after.length === 0) {
    const offset = offsetAt(now, zone);
    lines.push(...part({ from: offset, to: offset }, 0));
  } else if (first && second && changes[0] && changes[1]) {
    lines.push(...part(changes[0], first.first, first.rule), ...part(changes[1], second.first, second.rule));
  } else {
    for (const c of zoneChanges(zone, Date.UTC(year - 1, 0, 1), Date.UTC(year + 4, 0, 1))) lines.push(...part(c, c.at + c.from));
  }
  lines.push("END:VTIMEZONE");
  return lines;
}

function personLine(name: "ORGANIZER" | "ATTENDEE", p: Person): string {
  return `${name};CN=${param(p.name)}:${PERSON_URN}${encodeURIComponent(p.id)}`;
}

/** The events as one calendar file. `now` stamps each event (DTSTAMP) and picks the year each zone's clocks are described for. */
export function toIcs(events: IcsEvent[], o: { now: number }): string {
  const device = localZone();
  const body: string[] = [];
  const zones = new Set<string>();
  for (const { id, value: e } of events) {
    const series = (e.repeat ?? "none") !== "none";
    // The event's own clock: its zone when it names one this device knows, this device's otherwise.
    const own = timeIn(e.zone);
    const { cal, toOwn } = own;
    const named = knownZone(e.zone) ? e.zone : undefined;
    const mine = own.zone ? { ...e, start: toOwn(e.start), end: toOwn(e.end) } : e;
    const allDay = cal.startOfDay(mine.start) === mine.start && cal.startOfDay(mine.end) === mine.end;
    const tzid = allDay ? undefined : named ?? (series ? device : undefined);
    if (tzid) zones.add(tzid);
    const value = (at: number) => (allDay ? dateOf(wallIn(own, at)) : tzid ? localOf(wallIn(own, at)) : utcOf(own.toReal(at)));
    const stamp = (name: string, at: number) => (allDay ? `${name};VALUE=DATE:${value(at)}` : tzid ? `${name};TZID=${tzid}:${value(at)}` : `${name}:${value(at)}`);
    body.push("BEGIN:VEVENT", `UID:${escapeText(id)}${UID_HOST}`, `DTSTAMP:${utcOf(o.now)}`, stamp("DTSTART", mine.start), stamp("DTEND", mine.end));
    if (series) {
      body.push(`RRULE:${ruleOf(mine, own, allDay)}`);
      const skipped = (e.skipped ?? []).map((key) => dayFromKeyIn(cal, key)).filter((d): d is number => d !== null).map((d) => cal.atMinute(d, cal.minuteOfDay(mine.start)));
      if (skipped.length) {
        const values = skipped.map(value).join(",");
        body.push(allDay ? `EXDATE;VALUE=DATE:${values}` : tzid ? `EXDATE;TZID=${tzid}:${values}` : `EXDATE:${values}`);
      }
    }
    body.push(`SUMMARY:${escapeText(e.title)}`);
    if (e.notes) body.push(`DESCRIPTION:${escapeText(e.notes)}`);
    if (e.link) body.push(`URL:${e.link}`);
    body.push(personLine("ORGANIZER", e.host), ...e.attendees.map((p) => personLine("ATTENDEE", p)), `X-MINI-KIND:${e.kind}`);
    // What the times cannot say: a zone no TZID above holds, or that a series names none.
    if (typeof e.zone === "string" && zoneShape(e.zone)) { if (tzid !== e.zone) body.push(`${ZONE_MARK}:${e.zone}`); }
    else if (series) body.push(`${ZONE_MARK}:NONE`);
    body.push("END:VEVENT");
  }
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Mini//Schedule//EN", "CALSCALE:GREGORIAN"];
  for (const zone of [...zones].sort()) lines.push(...zoneBlock(zone, o.now));
  lines.push(...body, "END:VCALENDAR");
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}

// ------------------------------------------------------------------ reading

interface Line { name: string; params: Record<string, string>; value: string }

/** One unfolded content line: `NAME;PARAM=value;PARAM="quoted: value":value`. Null when it is not one. */
function parseLine(line: string): Line | null {
  let i = 0;
  while (i < line.length && line[i] !== ";" && line[i] !== ":") i++;
  const name = line.slice(0, i).toUpperCase();
  if (!name || i >= line.length) return null;
  const params: Record<string, string> = {};
  while (line[i] === ";") {
    const eq = line.indexOf("=", i);
    if (eq < 0) return null;
    const key = line.slice(i + 1, eq).toUpperCase();
    let j = eq + 1, value = "";
    if (line[j] === '"') {
      const close = line.indexOf('"', j + 1);
      if (close < 0) return null;
      value = line.slice(j + 1, close);
      j = close + 1;
      // A list of quoted values: only the first is kept.
      while (j < line.length && line[j] !== ";" && line[j] !== ":") j++;
    } else {
      while (j < line.length && line[j] !== ";" && line[j] !== ":") j++;
      value = line.slice(eq + 1, j);
    }
    params[key] = value.replace(/\^([n^'])/gi, (_, c: string) => (c === "^" ? "^" : c === "'" ? '"' : "\n"));
    i = j;
  }
  return line[i] === ":" ? { name, params, value: line.slice(i + 1) } : null;
}

const unescapeText = (s: string): string => s.replace(/\\([\\;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));

/** FNV-1a over the UTF-16 units, twice with different seeds: 16 hex characters that are the same for the same text. */
function hash16(text: string): string {
  const one = (seed: number) => {
    let h = seed >>> 0;
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, "0");
  };
  return one(0x811c9dc5) + one(0x9747b28c);
}

/** The id an event from a file is kept under: its own when Schedule wrote the file, else one made from its UID, so the same file read twice names the same events. */
function idOf(uid: string, fallback: string): string {
  if (uid.endsWith(UID_HOST)) {
    const own = uid.slice(0, -UID_HOST.length);
    if (/^[A-Za-z0-9._-]{1,128}$/.test(own)) return own;
  }
  return `ics-${hash16(uid || fallback)}`;
}

// ---- zones a file describes itself (VTIMEZONE)

interface ZonePart {
  /** Clock time the part first applies from, as a wall time on the clock before the change. */
  start: number;
  from: number;
  to: number;
  /** A yearly change: on the `ordinal`th `weekday` of `month` (-1 is the last), or on day `monthDay` of it. */
  rule?: { month: number; ordinal?: number; weekday?: number; monthDay?: number; until?: number };
  dates: number[];
}
interface FileZone { parts: ZonePart[]; /** The IANA zone the block says it stands for, when it does. */ place?: string; /** It holds something this reader cannot follow. */ bad: boolean }

const stampOf = (value: string): { wall: number; date: boolean; utc: boolean } | null => {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [y, mo, d, h, mi, sec] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0)];
  // Built with setUTCFullYear so the years before 100 that Outlook writes (1601) are not taken for 19xx.
  const day = new Date(Date.UTC(2000, mo - 1, d));
  day.setUTCFullYear(y);
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d || h > 23 || mi > 59 || sec > 60) return null;
  return { wall: day.getTime() + ((h * 60 + mi) * 60 + sec) * 1000, date: m[4] === undefined, utc: m[7] !== undefined };
};

const offsetFrom = (value: string): number | null => {
  const m = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(value.trim());
  return m ? (m[1] === "-" ? -1 : 1) * ((Number(m[2]) * 60 + Number(m[3])) * 60 + Number(m[4] ?? 0)) * 1000 : null;
};

/** The yearly rule of one part of a VTIMEZONE, or null when it is not one this reader follows. */
function zoneRule(value: string, start: number): ZonePart["rule"] | null {
  const r: Record<string, string> = {};
  for (const piece of value.trim().toUpperCase().split(";")) {
    const eq = piece.indexOf("=");
    if (eq > 0) r[piece.slice(0, eq)] = piece.slice(eq + 1);
  }
  const known = new Set(["FREQ", "INTERVAL", "BYMONTH", "BYDAY", "BYMONTHDAY", "UNTIL", "WKST"]);
  if (r.FREQ !== "YEARLY" || (r.INTERVAL ?? "1") !== "1" || Object.keys(r).some((k) => !known.has(k))) return null;
  const month = r.BYMONTH === undefined ? new Date(start).getUTCMonth() : /^\d{1,2}$/.test(r.BYMONTH) ? Number(r.BYMONTH) - 1 : -1;
  if (month < 0 || month > 11) return null;
  let until: number | undefined;
  if (r.UNTIL !== undefined) { const u = stampOf(r.UNTIL); if (!u) return null; until = u.wall; }
  const extra = until !== undefined ? { until } : {};
  if (r.BYDAY !== undefined && r.BYMONTHDAY === undefined) {
    const m = /^(-1|[1-5])(SU|MO|TU|WE|TH|FR|SA)$/.exec(r.BYDAY);
    return m ? { month, ordinal: Number(m[1]), weekday: WEEKDAY_CODES.indexOf(m[2] ?? ""), ...extra } : null;
  }
  if (r.BYDAY !== undefined) return null;
  if (r.BYMONTHDAY !== undefined && !/^([1-9]|[12]\d|3[01])$/.test(r.BYMONTHDAY)) return null;
  return { month, monthDay: r.BYMONTHDAY !== undefined ? Number(r.BYMONTHDAY) : new Date(start).getUTCDate(), ...extra };
}

/** When a yearly part takes effect in one year, as a wall time; null when it does not that year. */
function onsetIn(part: ZonePart, year: number): number | null {
  const rule = part.rule;
  if (!rule) return null;
  const clock = ((part.start % DAY_MS) + DAY_MS) % DAY_MS;
  const daysIn = new Date(Date.UTC(year, rule.month + 1, 0)).getUTCDate();
  let day: number;
  if (rule.ordinal !== undefined && rule.weekday !== undefined) {
    const first = 1 + ((rule.weekday - new Date(Date.UTC(year, rule.month, 1)).getUTCDay() + 7) % 7);
    day = rule.ordinal === -1 ? first + 7 * Math.floor((daysIn - first) / 7) : first + 7 * (rule.ordinal - 1);
  } else day = rule.monthDay ?? 1;
  if (day > daysIn) return null;
  const at = Date.UTC(year, rule.month, day) + clock;
  // `until` is told in UTC; a day either way does not matter to a change that happens once a year.
  return at < part.start || (rule.until !== undefined && at > rule.until + DAY_MS) ? null : at;
}

/** How far ahead of UTC a file's zone is at a clock time there. The two rules for a skipped or doubled time are those of zones.ts. */
function fileOffset(zone: FileZone, wall: number): number {
  let best: { at: number; part: ZonePart } | null = null;
  const year = new Date(wall).getUTCFullYear();
  for (const part of zone.parts) {
    const onsets = part.rule ? [onsetIn(part, year), onsetIn(part, year - 1)] : [part.start, ...part.dates];
    for (const at of onsets) if (at !== null && at <= wall && (!best || at > best.at)) best = { at, part };
  }
  if (!best) return zone.parts.reduce((a, b) => (b.start < a.start ? b : a)).from;
  const { at, part } = best;
  // Inside the stretch the clocks skipped: read on the clock from before the change, which lands the same distance after it.
  return part.to > part.from && wall - at < part.to - part.from ? part.from : part.to;
}

/** The VTIMEZONE blocks of a file, by TZID. Bounded: no more zones, parts of a zone or listed dates than `ICS_LIMITS` allows. */
function fileZones(raw: string[]): Map<string, FileZone> {
  const zones = new Map<string, FileZone>();
  let zone: (FileZone & { tzid?: string }) | null = null;
  let part: (Partial<ZonePart> & { ruleLine?: string }) | null = null;
  for (const rawLine of raw) {
    if (zone === null) {
      if (/^BEGIN:VTIMEZONE\s*$/i.test(rawLine)) zone = { parts: [], bad: false };
      continue;
    }
    const line = parseLine(rawLine);
    if (!line) continue;
    const what = line.value.trim().toUpperCase();
    if (line.name === "END" && what === "VTIMEZONE") {
      if (zone.tzid && zones.size < ICS_LIMITS.zones && !zones.has(zone.tzid)) zones.set(zone.tzid, { parts: zone.parts, bad: zone.bad || zone.parts.length === 0, ...(zone.place ? { place: zone.place } : {}) });
      zone = null; part = null;
    } else if (line.name === "BEGIN") {
      if (what === "STANDARD" || what === "DAYLIGHT") part = { dates: [] };
    } else if (line.name === "END") {
      if (part && zone.parts.length < ICS_LIMITS.zoneParts) {
        const rule = part.ruleLine !== undefined && part.start !== undefined ? zoneRule(part.ruleLine, part.start) : undefined;
        if (part.start === undefined || part.from === undefined || part.to === undefined || rule === null) zone.bad = true;
        else zone.parts.push({ start: part.start, from: part.from, to: part.to, dates: part.dates ?? [], ...(rule ? { rule } : {}) });
      }
      part = null;
    } else if (!part) {
      if (line.name === "TZID") zone.tzid = line.value.trim();
      else if (line.name === "X-LIC-LOCATION") { const place = zoneOfTzid(line.value); if (place) zone.place = place; }
    } else if (line.name === "DTSTART") { const at = stampOf(line.value); if (at) part.start = at.wall; }
    else if (line.name === "TZOFFSETFROM") { const x = offsetFrom(line.value); if (x !== null) part.from = x; }
    else if (line.name === "TZOFFSETTO") { const x = offsetFrom(line.value); if (x !== null) part.to = x; }
    else if (line.name === "RRULE") part.ruleLine = part.ruleLine === undefined ? line.value : "TWICE";
    else if (line.name === "RDATE") for (const v of line.value.split(",")) {
      const at = stampOf(v);
      if (at && part.dates && part.dates.length < ICS_LIMITS.zoneDates) part.dates.push(at.wall);
    }
  }
  return zones;
}

/** What reading one event needs to know about the file and the event's own clock. */
interface Reading { zones: Map<string, FileZone>; own: OwnTime }

type Moment = { ts: number; date: boolean; /** The IANA zone the value named. */ zone?: string; /** It named a zone known only from the file. */ unnamed?: boolean; utc?: boolean };
class UnknownZone extends Error {}

/** A DATE or DATE-TIME value as an instant. Null when it does not name a real day and time. */
function momentOf(value: string, params: Record<string, string>, r: Reading): Moment | null {
  const at = stampOf(value);
  if (!at) return null;
  // A date is a day on the event's own clock: this device's, or the zone Schedule wrote next to it.
  if (at.date) return { ts: r.own.toReal(r.own.zone ? at.wall : LOCAL.dayAt(new Date(at.wall).getUTCFullYear(), new Date(at.wall).getUTCMonth(), new Date(at.wall).getUTCDate())), date: true };
  if (at.utc) return { ts: at.wall, date: false, utc: true };
  const local = (): number => { const d = new Date(at.wall); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()).getTime(); };
  const tzid = params.TZID;
  // No zone is a "floating" time: that clock time wherever it is read.
  if (!tzid) return { ts: local(), date: false };
  const described = r.zones.get(tzid.trim());
  const zone = zoneOfTzid(tzid) ?? described?.place;
  // This device's own zone is read with this device's own clock.
  if (zone) return { ts: timeIn(zone).zone ? instantOf(at.wall, zone) : local(), date: false, zone };
  if (described && !described.bad) return { ts: at.wall - fileOffset(described, at.wall), date: false, unnamed: true };
  throw new UnknownZone(tzid.slice(0, 60));
}

/** `P1W`, `P1DT2H30M`, `PT45M` in milliseconds; null when it is not a duration. */
function durationOf(value: string): number | null {
  const m = /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
  if (!m || value.trim().length < 3) return null;
  const n = (x: string | undefined) => Number(x ?? 0);
  return ((n(m[1]) * 7 + n(m[2])) * 24 * 3600 + n(m[3]) * 3600 + n(m[4]) * 60 + n(m[5])) * 1000;
}

type Rule = Pick<ScheduleEvent, "repeat" | "every" | "count" | "until">;
const RULE_KEYS = new Set(["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS", "WKST"]);

/**
 * An RRULE as one of Schedule's repeats, or null when it asks for days Schedule cannot show ("the second Tuesday",
 * two days a week, every hour). A plain monthly rule on the 29th to the 31st is read as Schedule's own monthly repeat,
 * which also falls on the last day of a shorter month.
 */
function ruleFrom(value: string, start: number, reading: Reading): Rule | null {
  const { cal, toOwn } = reading.own;
  const r: Record<string, string> = {};
  for (const part of value.trim().split(";")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    const key = part.slice(0, eq).toUpperCase();
    if (eq < 1 || !RULE_KEYS.has(key) || key in r) return null;
    r[key] = part.slice(eq + 1).toUpperCase();
  }
  const whole = (x: string | undefined): number | null | undefined => (x === undefined ? undefined : /^\d+$/.test(x) && Number(x) >= 1 ? Number(x) : null);
  const [every, count] = [whole(r.INTERVAL), whole(r.COUNT)];
  if (every === null || count === null) return null;
  const [, month0, dom, weekday] = cal.fields(toOwn(start));
  const month = month0 + 1;
  const days = r.BYDAY?.split(",").sort().join(",");
  const monthDays = r.BYMONTHDAY?.split(",").map(Number).sort((a, b) => a - b).join(",");
  const lastOf = (list: string) => r.BYSETPOS === "-1" && monthDays === list;
  let repeat: Rule["repeat"];
  if (r.FREQ === "DAILY" || r.FREQ === "WEEKLY") {
    if (r.BYMONTHDAY !== undefined || r.BYMONTH !== undefined || r.BYSETPOS !== undefined) return null;
    if (days === WORKDAYS && (every ?? 1) === 1) repeat = "weekdays";
    else if (days === undefined) repeat = r.FREQ === "DAILY" ? "daily" : "weekly";
    else if (r.FREQ === "WEEKLY" && days === WEEKDAY_CODES[weekday]) repeat = "weekly";
    else return null;
  } else if (r.FREQ === "MONTHLY") {
    if (r.BYDAY !== undefined || r.BYMONTH !== undefined) return null;
    const clamped = dom > 28 && lastOf(Array.from({ length: dom - 27 }, (_, i) => 28 + i).join(","));
    const plain = r.BYSETPOS === undefined && (monthDays === undefined || monthDays === String(dom) || (monthDays === "-1" && dom === 31));
    if (!clamped && !plain) return null;
    repeat = "monthly";
  } else if (r.FREQ === "YEARLY") {
    if (r.BYDAY !== undefined || (r.BYMONTH !== undefined && r.BYMONTH !== String(month))) return null;
    const leap = month === 2 && dom === 29 && lastOf("28,29");
    const plain = r.BYSETPOS === undefined && (monthDays === undefined || monthDays === String(dom));
    if (!leap && !plain) return null;
    repeat = "yearly";
  } else return null;
  let until: string | undefined;
  if (r.UNTIL !== undefined) {
    let end: Moment | null;
    try { end = momentOf(r.UNTIL, {}, reading); } catch { end = null; }
    if (!end) return null;
    until = dayKeyIn(cal, toOwn(end.ts));
  }
  return {
    repeat, ...(every !== undefined && every > 1 && repeat !== "weekdays" ? { every } : {}),
    ...(count !== undefined ? { count } : {}), ...(until !== undefined ? { until } : {}),
  };
}

function personFrom(line: Line): Person | null {
  const value = line.value.trim();
  if (value.toLowerCase().startsWith(PERSON_URN)) {
    try {
      const id = decodeURIComponent(value.slice(PERSON_URN.length));
      if (id) return { id, name: line.params.CN ?? id };
    } catch { /* not one of ours after all */ }
  }
  const name = (line.params.CN ?? value.replace(/^mailto:/i, "")).trim().replace(/\s+/g, " ");
  return name ? { id: `name:${name.toLowerCase()}`, name } : null;
}

/** One VEVENT's lines as an event, or why it cannot be kept. */
function eventFrom(lines: Line[], host: Person, zones: Map<string, FileZone>): { id: string; value: ScheduleEvent; shortened: boolean; zoneless: boolean } | { reason: string } {
  const one = (name: string) => lines.find((l) => l.name === name);
  const text = (name: string) => unescapeText(one(name)?.value ?? "");
  if (one("RECURRENCE-ID")) return { reason: "It changes one date of a repeating event, which Schedule cannot keep." };
  if (one("STATUS")?.value.trim().toUpperCase() === "CANCELLED") return { reason: "It was cancelled." };
  try {
    const startLine = one("DTSTART");
    if (!startLine) return { reason: "Its start time cannot be read." };
    // Schedule's own note of the zone, where the times do not hold it. "NONE": a series that names no zone.
    const mark = one(ZONE_MARK)?.value.trim();
    const marked = mark !== undefined && mark !== "NONE" && zoneShape(mark) ? mark : undefined;
    const first = momentOf(startLine.value, startLine.params, { zones, own: timeIn(marked) });
    if (!first) return { reason: "Its start time cannot be read." };
    // A series another calendar wrote in UTC keeps its clock time in UTC.
    const zone = mark === "NONE" ? undefined : marked ?? first.zone ?? (first.utc && one("RRULE") ? "UTC" : undefined);
    const reading: Reading = { zones, own: timeIn(zone) };
    const { cal, toOwn, toReal } = reading.own;
    const start = first;
    const addDays = (ts: number, n: number): number => toReal(cal.addDays(toOwn(ts), n));
    const endLine = one("DTEND");
    const durationLine = one("DURATION");
    const length = durationLine ? durationOf(durationLine.value) : null;
    let end: number;
    if (endLine) {
      const m = momentOf(endLine.value, endLine.params, reading);
      if (!m) return { reason: "Its end time cannot be read." };
      end = m.ts;
    } else if (length !== null) end = start.date ? addDays(start.ts, Math.max(1, Math.round(length / 86_400_000))) : start.ts + length;
    else if (start.date) end = addDays(start.ts, 1);
    else return { reason: "It has no end time." };
    // An all-day event is whole days: one that "ends" on the day it starts lasts that day.
    if (start.date && end <= start.ts) end = addDays(start.ts, 1);

    let rule: Rule | null = {};
    const ruleLine = one("RRULE");
    if (lines.some((l) => l.name === "RDATE") || lines.filter((l) => l.name === "RRULE").length > 1) rule = null;
    else if (ruleLine) rule = ruleFrom(ruleLine.value, start.ts, reading);
    if (rule === null) return { reason: "It repeats in a way Schedule cannot show." };
    if (rule.repeat === "weekdays" && isWeekendIn(cal, toOwn(start.ts))) return { reason: "It repeats in a way Schedule cannot show." };
    const skipped = new Set<string>();
    if (rule.repeat) for (const ex of lines.filter((l) => l.name === "EXDATE")) for (const v of ex.value.split(",")) {
      const m = momentOf(v, ex.params, reading);
      if (m) skipped.add(dayKeyIn(cal, toOwn(m.ts)));
    }

    let shortened = false;
    let title = text("SUMMARY").replace(/\s+/g, " ").trim() || "Untitled event";
    if (title.length > LIMITS.title) { title = title.slice(0, LIMITS.title); shortened = true; }
    const url = one("URL")?.value.trim() ?? "";
    const link = isJoinLink(url) ? url : undefined;
    let notes = text("DESCRIPTION").trim();
    // A link Schedule cannot use as a join link (not https) is kept where it can still be read.
    if (url && !link) notes = notes ? `${notes}\n${url}` : url;
    if (notes.length > LIMITS.notes) { notes = notes.slice(0, LIMITS.notes); shortened = true; }
    const organizer = one("ORGANIZER");
    const own = organizer?.value.trim().toLowerCase().startsWith(PERSON_URN) ? personFrom(organizer) : null;
    const eventHost = own ?? host;
    const attendees = new Map<string, Person>();
    for (const l of lines) if (l.name === "ATTENDEE") { const p = personFrom(l); if (p && p.id !== eventHost.id) attendees.set(p.id, p); }
    const kind = one("X-MINI-KIND")?.value.trim().toLowerCase();
    const value: ScheduleEvent = {
      title, kind: (KINDS as readonly string[]).includes(kind ?? "") ? kind as EventKind : "meeting", start: start.ts, end, host: eventHost, attendees: [...attendees.values()],
      ...(notes ? { notes } : {}), ...(link ? { link } : {}), ...rule, ...(skipped.size ? { skipped: [...skipped].sort() } : {}), ...(zone ? { zone } : {}),
    };
    const problem = eventProblem(value);
    if (problem) return { reason: problem };
    const uid = text("UID").trim();
    return { id: idOf(uid, `${title}|${startLine.value}`), value, shortened, zoneless: first.unnamed === true };
  } catch (e) {
    if (e instanceof UnknownZone) return { reason: `It uses a time zone Schedule does not know (${e.message}).` };
    throw e;
  }
}

/**
 * The events of a calendar file. `host` is the person importing: an event another calendar wrote is theirs here.
 * Nothing is half-read: a file that is not a calendar gives a `problem` and no events, and every VEVENT in a calendar
 * is either in `events` or in `skipped` with the reason.
 */
export function parseIcs(text: string, o: { host: Person }): IcsRead | { problem: string } {
  if (text.length > ICS_LIMITS.bytes) return { problem: `This file is too large to import. The limit is ${ICS_LIMITS.bytes / (1024 * 1024)} MB.` };
  const raw = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n").filter((l) => l.trim() !== "");
  if (raw.length === 0) return { problem: "This file is empty." };
  if (raw[0]?.trim().toUpperCase() !== "BEGIN:VCALENDAR") return { problem: "This is not a calendar file. Choose a file that ends in .ics." };
  const out: IcsRead = { events: [], skipped: [], shortened: 0, zoneless: 0 };
  const zones = fileZones(raw);
  const seen = new Set<string>();
  const titleOf = (lines: Line[]) => unescapeText(lines.find((l) => l.name === "SUMMARY")?.value ?? "").replace(/\s+/g, " ").trim().slice(0, LIMITS.title) || "Untitled event";
  let current: Line[] | null = null;
  /** Inside a VALARM or another part of an event: its lines are not the event's. */
  let nested = 0;
  let found = 0;
  for (const rawLine of raw) {
    const line = parseLine(rawLine);
    if (!line) continue;
    const what = line.value.trim().toUpperCase();
    if (current === null) {
      if (line.name === "BEGIN" && what === "VEVENT") { current = []; nested = 0; }
      continue;
    }
    if (line.name === "BEGIN") { nested++; continue; }
    if (line.name === "END" && nested > 0) { nested--; continue; }
    if (line.name !== "END") { if (nested === 0) current.push(line); continue; }
    const lines = current;
    current = null;
    if (what !== "VEVENT") { out.skipped.push({ title: titleOf(lines), reason: "The file ends in the middle of it." }); continue; }
    if (++found > ICS_LIMITS.events) {
      out.skipped.push({ title: titleOf(lines), reason: `The file has more than ${ICS_LIMITS.events} events. Import the rest from a smaller file.` });
      continue;
    }
    const read = eventFrom(lines, o.host, zones);
    if ("reason" in read) { found--; out.skipped.push({ title: titleOf(lines), reason: read.reason }); continue; }
    if (seen.has(read.id)) { found--; out.skipped.push({ title: read.value.title, reason: "The file lists it more than once." }); continue; }
    seen.add(read.id);
    out.events.push({ id: read.id, value: read.value });
    if (read.shortened) out.shortened++;
    if (read.zoneless) out.zoneless++;
  }
  if (current !== null) out.skipped.push({ title: titleOf(current), reason: "The file ends in the middle of it." });
  return out;
}

/** "3 were skipped: …" with the commonest reasons first; empty when nothing was. */
export function skippedSaid(skipped: IcsSkipped[], most = 3): string {
  if (skipped.length === 0) return "";
  const counts = new Map<string, number>();
  for (const s of skipped) counts.set(s.reason, (counts.get(s.reason) ?? 0) + 1);
  const ranked = [...counts].sort((a, b) => b[1] - a[1]);
  const told = ranked.slice(0, most);
  const rest = skipped.length - told.reduce((n, [, c]) => n + c, 0);
  return `${skipped.length} ${skipped.length === 1 ? "was" : "were"} skipped: ${told.map(([reason, n]) => (n > 1 ? `${reason} (${n})` : reason)).join(" ")}${rest > 0 ? ` And ${rest} more for other reasons.` : ""}`;
}

const sameEvent = (a: ScheduleEvent, b: ScheduleEvent): boolean => {
  const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted)
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v;
  // A live session is not in a calendar file, so it is not a difference.
  const plain = ({ live: _live, ...rest }: ScheduleEvent) => JSON.stringify(sorted(rest));
  return plain(a) === plain(b);
};

export interface ImportPlan {
  /** Not in the schedule yet. */
  add: IcsEvent[];
  /** Already there, exactly as in the file. */
  same: number;
  /** Already there and different (changed here, or in the file): never overwritten. */
  changed: IcsEvent[];
}

/** What reading a file would add. `existing` looks an id up where the events would be kept. */
export function planImport(events: IcsEvent[], existing: (id: string) => ScheduleEvent | undefined): ImportPlan {
  const plan: ImportPlan = { add: [], same: 0, changed: [] };
  for (const e of events) {
    const here = existing(e.id);
    if (!here) plan.add.push(e);
    else if (sameEvent(here, e.value)) plan.same++;
    else plan.changed.push(e);
  }
  return plan;
}
