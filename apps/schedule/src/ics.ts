// Calendar files (.ics, RFC 5545): the events of the schedule written as VEVENTs, and a file read back into events.
// Pure: the app hands the text to the person as a file, and reads the file they choose.
//
// What a calendar file can carry of an event: its title, times, notes, join link, people, kind and how it repeats.
// Whether it is a live session in Mini is not written: a calendar file has no word for it. Times follow the model:
//  - a single event is one instant, so it is written in UTC;
//  - an event from midnight to midnight is an all-day event, written as dates;
//  - a series keeps its clock time across a daylight-saving change, so it is written in this device's time zone by
//    name (`TZID`), or in the zone whose clock it keeps. How the clocks
//    of that zone go is in the file too (VTIMEZONE, fileZones.ts), for calendars that do not know it by its name.
import {
  DAY_MINUTES, KINDS, LIMITS, MINUTE, addDays, atClock, clockZone, dayFromKey, dayKey, dayOn, daysBetween, eventProblem, isJoinLink, isWeekend, lastDay, startOfDay, timeOn,
  type EventKind, type Person, type ScheduleEvent,
} from "./model";
import { cleanWhere, splitWhere } from "./where";
import { cleanTimes, ownFor, type Own } from "./ownRemind";
import { isWholeDays } from "./wholeDays";
import { datesOfRule } from "./fileDates";
import { zoneLines, zonesOf } from "./fileZones";
import { ianaZone } from "./zoneNames";
import { knowsZone, wallIn, zonedInstant } from "./zoneTime";

export interface IcsEvent { id: string; value: ScheduleEvent; /** When to be reminded (VALARM). For the person whose calendar it is alone, so it is not on the event. */ remind?: Own }
export interface IcsSkipped { title: string; reason: string }
export interface IcsRead {
  events: IcsEvent[];
  /** What was in the file and is not in `events`, each with why. */
  skipped: IcsSkipped[];
  /** How many events had a title, notes or a list of people cut to what Schedule keeps. */
  shortened: number;
  /** Repeats Schedule has no word for ("the second Tuesday"): of each, how many of its coming dates are in `events`, one by one. */
  dated?: { title: string; dates: number }[];
  /** What the file calls this calendar, when it says. */
  name?: string;
}

/** The largest file read (in characters, which is at most its size in bytes) and the most events taken from one file. */
export const ICS_LIMITS = { bytes: 20 * 1024 * 1024, events: 20_000 } as const;
export const ICS_MIME = "text/calendar;charset=utf-8";

const UID_HOST = "@schedule.mini";
const PERSON_URN = "urn:mini:person:";
const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const WORKDAYS = "FR,MO,TH,TU,WE";
const two = (n: number) => String(n).padStart(2, "0");

/** This device's time zone by its IANA name, or undefined when it cannot be told (then times are written in UTC). */
function localZone(): string | undefined {
  try {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone && zone !== "UTC" && zone !== "Etc/UTC" && /^[A-Za-z0-9_+\-/]+$/.test(zone) ? zone : undefined;
  } catch { return undefined; }
}

/** The zone a file is being read in. Asked once as a file starts: asking for every time of a long calendar takes seconds. */
let fileZone: string | undefined;
/** The zones that only this file knows (fileZones.ts). */
let ownZones: ReadonlyMap<string, string> = new Map();
const zoneNamed = (tzid: string): string => ownZones.get(tzid) ?? ianaZone(tzid);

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

const dateOf = (ts: number): string => { const d = new Date(ts); return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}`; };
/** The clock of a zone at an instant. */
const wallOf = (zone: string, ts: number): string => utcOf(wallIn(zone, ts)).slice(0, -1);
const utcOf = (ts: number): string => {
  const d = new Date(ts);
  return `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}T${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}Z`;
};
const isMidnight = (ts: number): boolean => startOfDay(ts) === ts;

/** The RRULE of a series, in words another calendar expands to the same days. */
function ruleOf(e: ScheduleEvent, allDay: boolean): string {
  const first = new Date(dayOn(e, e.start));
  const dom = first.getDate();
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
  if (e.repeat === "yearly" && first.getMonth() === 1 && dom === 29) parts.push("BYMONTH=2", "BYMONTHDAY=28,29", "BYSETPOS=-1");
  const last = lastDay(e);
  if (e.count !== undefined && e.until === undefined) parts.push(`COUNT=${e.count}`);
  else if (last !== null) parts.push(`UNTIL=${allDay ? dateOf(last) : utcOf(atClock(e, last, 1439) + 59_000)}`);
  return parts.join(";");
}

function personLine(name: "ORGANIZER" | "ATTENDEE", p: Person): string {
  return `${name};CN=${param(p.name)}:${PERSON_URN}${encodeURIComponent(p.id)}`;
}

/** A VALARM for each reminder of its own. "None" has no word in a calendar file, and what is usual is not said. */
function alarmLines(e: ScheduleEvent, remind: Own | undefined): string[] {
  return (ownFor(remind, isWholeDays(e))?.times ?? []).flatMap((n) => {
    const m = Math.abs(n), days = Math.floor(m / DAY_MINUTES), hours = Math.floor((m % DAY_MINUTES) / 60), left = m % 60;
    const clock = `${hours ? `${hours}H` : ""}${left ? `${left}M` : ""}`;
    return ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${escapeText(e.title)}`, `TRIGGER:${n > 0 ? "-" : ""}P${days ? `${days}D` : ""}${clock ? `T${clock}` : days ? "" : "T0M"}`, "END:VALARM"];
  });
}
/** The reminders a VEVENT asks for; undefined when it asks for none, or in a way that means nothing here (after the start, by the second). */
function remindFrom(alarms: readonly Line[][], e: ScheduleEvent): Own | undefined {
  const whole = isWholeDays(e), times = alarms.flatMap((lines) => {
    const t = lines.find((l) => l.name === "TRIGGER"), action = lines.find((l) => l.name === "ACTION")?.value.trim().toUpperCase();
    // Apple writes one that never rings, far in the past, for an event without a reminder.
    if (!t || action === "NONE") return [];
    let before: number;
    if (/^\d{8}T/.test(t.value.trim())) {
      let at: Moment | null = null;
      try { at = momentOf(t.value, t.params); } catch { /* a zone nobody here knows */ }
      if (!at) return [];
      before = (e.start - at.ts) / MINUTE;
    } else {
      const value = t.value.trim(), length = durationOf(value.replace(/^[-+]/, ""));
      if (length === null) return [];
      const from = (t.params.RELATED ?? "").toUpperCase() === "END" ? (e.end - e.start) / MINUTE : 0;
      before = (value.startsWith("-") ? 1 : -1) * (length / MINUTE) - from;
    }
    return [Math.round(before)];
  });
  const kept = cleanTimes(times, whole);
  return kept.length ? { times: kept, ...(whole ? { whole: true as const } : {}) } : undefined;
}

/** The events as one calendar file. `now` stamps each event (DTSTAMP). */
export function toIcs(events: IcsEvent[], o: { now: number }): string {
  const here = localZone();
  const lines: string[] = [], zones = new Map<string, number>();
  for (const { id, value: e, remind } of events) {
    const series = (e.repeat ?? "none") !== "none";
    const zone = (series && clockZone(e)) || here, dayOf = (ts: number) => dateOf(series ? dayOn(e, ts) : ts);
    const allDay = series ? [e.start, e.end].every((ts) => atClock(e, dayOn(e, ts), 0) === ts) : isMidnight(e.start) && isMidnight(e.end);
    const zoned = series && !allDay && zone !== undefined;
    if (zoned) zones.set(zone, Math.min(zones.get(zone) ?? 9999, new Date(e.start).getUTCFullYear()));
    const stamp = (name: string, ts: number) => allDay ? `${name};VALUE=DATE:${dayOf(ts)}` : zoned ? `${name};TZID=${zone}:${wallOf(zone, ts)}` : `${name}:${utcOf(ts)}`;
    lines.push("BEGIN:VEVENT", `UID:${escapeText(id)}${UID_HOST}`, `DTSTAMP:${utcOf(o.now)}`, stamp("DTSTART", e.start), stamp("DTEND", e.end));
    if (series) {
      lines.push(`RRULE:${ruleOf(e, allDay)}`);
      const skipped = (e.skipped ?? []).map(dayFromKey).filter((d): d is number => d !== null).map((d) => timeOn(e, d).start);
      if (skipped.length) {
        const values = skipped.map((ts) => (allDay ? dayOf(ts) : zoned ? wallOf(zone, ts) : utcOf(ts))).join(",");
        lines.push(allDay ? `EXDATE;VALUE=DATE:${values}` : zoned ? `EXDATE;TZID=${zone}:${values}` : `EXDATE:${values}`);
      }
    }
    lines.push(`SUMMARY:${escapeText(e.title)}`);
    const { where, notes } = splitWhere(e);
    if (where) lines.push(`LOCATION:${escapeText(where)}`);
    if (notes) lines.push(`DESCRIPTION:${escapeText(notes)}`);
    if (e.link) lines.push(`URL:${e.link}`);
    lines.push(personLine("ORGANIZER", e.host), ...e.attendees.map((p) => personLine("ATTENDEE", p)), `X-MINI-KIND:${e.kind}`, ...alarmLines(e, remind), "END:VEVENT");
  }
  const all = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Mini//Schedule//EN", "CALSCALE:GREGORIAN", ...[...zones].flatMap(([zone, year]) => zoneLines(zone, year)), ...lines, "END:VCALENDAR"];
  return `${all.map(foldLine).join("\r\n")}\r\n`;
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
export function hash16(text: string): string {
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
    // A name every object has ("constructor") is not one Schedule gave: as an id it could be taken for something already there.
    if (/^[A-Za-z0-9._-]{1,128}$/.test(own) && !(own in {})) return own;
  }
  return `ics-${hash16(uid || fallback)}`;
}

type Moment = { ts: number; date: boolean };
class UnknownZone extends Error {}

/** A DATE or DATE-TIME value as an instant. Null when it does not name a real day and time. */
function momentOf(value: string, params: Record<string, string>): Moment | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const day = dayFromKey(`${m[1]}-${m[2]}-${m[3]}`);
  if (day === null) return null;
  if (m[4] === undefined) return { ts: day, date: true };
  const [h, mi, s] = [Number(m[4]), Number(m[5]), Number(m[6])];
  if (h > 23 || mi > 59 || s > 60) return null;
  if (m[7]) return { ts: Date.UTC(y, mo - 1, d, h, mi, s), date: false };
  const zone = params.TZID && zoneNamed(params.TZID);
  // No zone is a "floating" time: that clock time wherever it is read. This device's own zone is read the same way.
  if (!zone || zone === fileZone) return { ts: new Date(y, mo - 1, d, h, mi, s).getTime(), date: false };
  try { return { ts: zonedInstant(y, mo, d, h, mi, s, zone), date: false }; }
  catch { throw new UnknownZone(zone.slice(0, 60)); }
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
 * which also falls on the last day of a shorter month. `written` is the DTSTART: the day the event starts on where it was
 * written can be another one here.
 */
function ruleFrom(value: string, start: number, written: Line): Rule | null {
  const weekday = weekdayOf(written.value);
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
  const clock = clockIn(written), first = new Date(dayOn(clock, start));
  const [dom, month] = [first.getDate(), first.getMonth() + 1];
  const days = r.BYDAY?.split(",").sort().join(",");
  const monthDays = r.BYMONTHDAY?.split(",").map(Number).sort((a, b) => a - b).join(",");
  const lastOf = (list: string) => r.BYSETPOS === "-1" && monthDays === list;
  let repeat: Rule["repeat"];
  if (r.FREQ === "DAILY" || r.FREQ === "WEEKLY") {
    if (r.BYMONTHDAY !== undefined || r.BYMONTH !== undefined || r.BYSETPOS !== undefined) return null;
    if (days === WORKDAYS && (every ?? 1) === 1) {
      // Monday to Friday there is not Monday to Friday here when the start falls on another day here.
      if (weekday !== weekdayHere(dayOn(clock, start))) return null;
      repeat = "weekdays";
    }
    else if (days === undefined) repeat = r.FREQ === "DAILY" ? "daily" : "weekly";
    else if (r.FREQ === "WEEKLY" && days === weekday) repeat = "weekly";
    else return null;
  } else if (r.FREQ === "MONTHLY") {
    if (r.BYDAY !== undefined || r.BYMONTH !== undefined) return null;
    const clamped = dom > 28 && lastOf(Array.from({ length: dom - 27 }, (_, i) => 28 + i).join(","));
    const plain = r.BYSETPOS === undefined && (monthDays === undefined || monthDays === String(dom) || (monthDays === "-1" && dom === 31));
    if (!clamped && !plain) return null;
    // Around the end of a month the days there and here do not stay the same number of days apart: 28 February there can be
    // 1 March here, and 28 March is not 1 April.
    const away = awayOf(start, written), there = new Date(addDays(startOfDay(start), -away));
    if (away !== 0 && (Math.max(dom, there.getDate()) > 28 || there.getMonth() !== first.getMonth())) return null;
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
    const last = untilDay(r.UNTIL, start, written);
    if (last === null) return null;
    until = last;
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

/**
 * The day a time names for an event of whole days. Some calendars write a day there as its midnight or its last second, often in
 * UTC, which is another day here: then the day is the one that is written.
 */
const wholeDay = (value: string, at: Moment): string => {
  const day = /T(?:000000|235959)Z?$/.test(value.trim()) ? momentOf(value.trim().slice(0, 8), {}) : null;
  return dayKey((day ?? at).ts);
};

/** The clock a series keeps: that of the zone its DTSTART is written in, when it is another one than here. */
function clockIn(written: Line): { zone?: string } {
  if (!/^\d{8}T/.test(written.value.trim())) return {};
  const zone = /Z$/i.test(written.value.trim()) ? undefined : written.params.TZID && zoneNamed(written.params.TZID);
  return zone && zone !== fileZone && knowsZone(zone) ? { zone } : {};
}
/** How many days on from the day a DTSTART names the event starts, on the clock it keeps: 0, or one more or less for one in UTC. */
const awayOf = (start: number, written: Line): number => {
  const first = momentOf(written.value.trim().slice(0, 8), {});
  return first ? daysBetween(first.ts, dayOn(clockIn(written), start)) : 0;
};

/**
 * The local day of the one time of a series that an EXDATE or a RECURRENCE-ID names. As with an UNTIL below, the days are counted
 * on the clock the event was written on: when that one is changed, the same time of the series can be past midnight here.
 */
function dayOfTime(value: string, params: Record<string, string>, start: number, written: Line): string | null {
  const at = momentOf(value, params), time = written.value.trim().slice(8);
  if (!at) return null;
  if (!time) return wholeDay(value, at);
  const away = awayOf(start, written);
  if (at.date) return dayKey(addDays(at.ts, away));
  const guess = addDays(dayOn(clockIn(written), at.ts), -away);
  const off = (day: number) => Math.abs((momentOf(`${dateOf(day)}${time}`, written.params)?.ts ?? Infinity) - at.ts);
  const day = [guess, addDays(guess, 1), addDays(guess, -1)].find((d) => off(d) <= 43_200_000) ?? guess;
  return dayKey(addDays(day, away));
}

/**
 * The local day of the last time an UNTIL leaves. With a time it is an instant, and a series often ends a second before the first
 * time it no longer has ("this and all future events"), or at a midnight that is the next day here: so the days are counted on
 * the clock the event was written on, and a day whose time comes after the UNTIL is not one of them.
 */
function untilDay(value: string, start: number, written: Line): string | null {
  const end = momentOf(value, written.params);
  const time = written.value.trim().slice(8);
  if (!end || !time) return end && wholeDay(value, end);
  const away = awayOf(start, written);
  if (end.date) return dayKey(addDays(end.ts, away));
  // The date there is at most two away from the one here.
  let day = addDays(startOfDay(end.ts), 2);
  for (let i = 0; i < 5 && (momentOf(`${dateOf(day)}${time}`, written.params)?.ts ?? 0) > end.ts; i++) day = addDays(day, -1);
  const last = addDays(day, away), clock = clockIn(written), here = dayOn(clock, start);
  // The first time always counts, also when the UNTIL is earlier on that day.
  return dayKey(last < here && dayOn(clock, end.ts) >= here ? here : last);
}

const weekdayHere = (ts: number): string => WEEKDAY_CODES[new Date(ts).getDay()] ?? "";

/** The day of the week a DTSTART falls on where it was written ("MO"). */
function weekdayOf(value: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(value.trim());
  return m ? WEEKDAY_CODES[new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()] ?? "" : "";
}

/**
 * "Every Monday and Wednesday" as one weekly series for each of its days, which Schedule can keep: a number of times is shared out
 * between them. Null for any other rule, and for a number of times that begins on a day the rule does not name.
 */
function perWeekday(lines: Line[]): { lines: Line[]; code: string; shift: number }[] | null {
  const rules = lines.filter((l) => l.name === "RRULE");
  const [rule] = rules;
  const start = lines.find((l) => l.name === "DTSTART");
  if (!rule || rules.length !== 1 || !start) return null;
  const parts = rule.value.trim().toUpperCase().split(";").filter(Boolean);
  const part = (key: string) => parts.find((p) => p.startsWith(`${key}=`))?.slice(key.length + 1);
  const days = part("BYDAY")?.split(",") ?? [];
  const times = part("COUNT") === undefined ? null : /^[1-9]\d*$/.test(part("COUNT") ?? "") ? Number(part("COUNT")) : Number.NaN;
  if (part("FREQ") !== "WEEKLY" || Number.isNaN(times) || (times !== null && !days.includes(weekdayOf(start.value))) || days.length < 2 || days.length > 7 || !days.every((d) => WEEKDAY_CODES.includes(d))) return null;
  if ([...days].sort().join(",") === WORKDAYS && Number(part("INTERVAL") ?? 1) === 1) {
    let at: Moment | null = null;
    try { at = momentOf(start.value, start.params); } catch { /* a zone nobody here knows: the event itself says so */ }
    // Monday to Friday is one repeat here too, unless those are other days here.
    if (!at || weekdayHere(dayOn(clockIn(start), at.ts)) === weekdayOf(start.value)) return null;
  }
  const every = Number(part("INTERVAL") ?? 1), from = Math.max(0, WEEKDAY_CODES.indexOf(part("WKST") ?? "MO"));
  const place = (code: string) => (WEEKDAY_CODES.indexOf(code) - from + 7) % 7;
  const first = place(weekdayOf(start.value));
  const plain = parts.filter((p) => !p.startsWith("BYDAY=") && !p.startsWith("COUNT=")).join(";");
  // A day before the first one in its week comes round in the next week that counts.
  const shiftOf = (code: string) => place(code) - first + (place(code) < first ? 7 * every : 0);
  const inOrder = [...new Set(days)].sort((a, b) => shiftOf(a) - shiftOf(b));
  return [...new Set(days)].flatMap((code, _, all) => {
    const i = inOrder.indexOf(code), count = times === null ? null : Math.floor(times / all.length) + (i < times % all.length ? 1 : 0);
    return count === 0 ? [] : [{ code, shift: shiftOf(code), lines: lines.map((l) => (l === rule ? { ...l, value: count === null ? plain : `${plain};COUNT=${count}` } : l)) }];
  });
}

const HTML = /<\/?(?:a|b|i|u|p|br|em|h[1-6]|li|ol|ul|div|span|font|strong|table|html|body)(?:\s[^<>]*)?\/?>|&nbsp;/i;
/** As much of such a page is read: far more than notes can hold. */
const PAGE_MOST = 40_000;
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** Google writes the notes of an event as a piece of a web page ("<b>Agenda</b><br>"): the words of it, on their lines, and where its links go. */
function wordsOf(text: string): string {
  return text.replace(/<(style|script|head)\b[^>]*>[\s\S]*?<\/\1>|<!--[\s\S]*?-->/gi, "")
    .replace(/<a\s[^<>]*?href\s*=\s*["']([^"'<>]*)["'][^<>]*>([\s\S]*?)<\/a>/gi, (_, to: string, said: string) => {
      const words = said.replace(/<[^<>]*>/g, "").trim(), href = to.replace(/^mailto:/i, "").trim();
      return !words || words === href ? href : href ? `${said} (${href})` : said;
    })
    .replace(/<li\b[^<>]*>/gi, "\n- ").replace(/<br\b[^<>]*>|<\/(?:p|div|h[1-6]|ul|ol|tr)>/gi, "\n")
    .replace(/<\/?[a-z][^<>]*>/gi, "")
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (all, ten?: string, hex?: string, name?: string) => {
      const code = ten ? Number(ten) : hex ? Number.parseInt(hex, 16) : 0;
      return name ? ENTITIES[name.toLowerCase()] ?? all : code > 31 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    })
    .replace(/[ \t\u00a0]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");
}

/** The start of a text, never ending in half a character. */
const cut = (s: string, most: number): string => s.slice(0, most).replace(/[\ud800-\udbff]$/, "");

const NO_SUCH_REPEAT = "It repeats in a way Schedule cannot show.";
const dayAt = (value: string): number => Date.UTC(Number(value.slice(0, 4)), Number(value.slice(4, 6)) - 1, Number(value.slice(6, 8)));

/**
 * "The second Tuesday of the month", which is no repeat here, as the lines of an event for each of its coming dates. Empty for a
 * rule that cannot be told, and for one that is over.
 */
function perDate(lines: Line[], now: number): { lines: Line[]; day: string }[] {
  const rules = lines.filter((l) => l.name === "RRULE"), start = lines.find((l) => l.name === "DTSTART"), [rule] = rules;
  if (!rule || rules.length !== 1 || !start || lines.some((l) => l.name === "RDATE" || l.name === "EXRULE")) return [];
  const written = start.value.trim(), here = new Date(now), first = dayAt(written);
  const dates = datesOfRule(rule.value, first, Date.UTC(here.getFullYear(), here.getMonth(), here.getDate())) ?? [];
  const last = /(?:^|;)UNTIL=([^;]+)/i.exec(rule.value)?.[1]?.toUpperCase();
  const gone = new Set(lines.filter((l) => l.name === "EXDATE").flatMap((l) => l.value.split(",").map((v) => momentOf(v, l.params)?.ts)));
  return dates.flatMap((date) => {
    const on = (value: string) => `${utcOf(dayAt(value.trim()) + date - first).slice(0, 8)}${value.trim().slice(8)}`;
    const day = on(written).slice(0, 8), at = momentOf(on(written), start.params)?.ts;
    // An UNTIL with a time is an instant; a whole day goes by the date in it.
    const over = last !== undefined && (written.length === 8 || last.length === 8 ? day > last.slice(0, 8) : (at ?? 0) > (momentOf(last, start.params)?.ts ?? Infinity));
    if (at === undefined || over || gone.has(at)) return [];
    return [{ day, lines: lines.filter((l) => l.name !== "RRULE" && l.name !== "EXDATE").map((l) => (l.name === "DTSTART" || l.name === "DTEND" ? { ...l, value: on(l.value) } : l)) }];
  });
}

/** One VEVENT's lines as an event, or why it cannot be kept. */
function eventFrom(lines: Line[], host: Person): { id: string; value: ScheduleEvent; shortened: boolean } | { reason: string } {
  const one = (name: string) => lines.find((l) => l.name === name);
  const text = (name: string) => unescapeText(one(name)?.value ?? "");
  if (one("STATUS")?.value.trim().toUpperCase() === "CANCELLED") return { reason: "It was cancelled." };
  try {
    const startLine = one("DTSTART");
    if (!startLine) return { reason: "Its start time cannot be read." };
    const start = momentOf(startLine.value, startLine.params);
    if (!start) return { reason: "Its start time cannot be read." };
    const endLine = one("DTEND");
    const durationLine = one("DURATION");
    const length = durationLine ? durationOf(durationLine.value) : null;
    let end: number;
    if (endLine) {
      const m = momentOf(endLine.value, endLine.params);
      if (!m) return { reason: "Its end time cannot be read." };
      end = m.ts;
    } else if (length !== null) end = start.date ? addDays(start.ts, Math.max(1, Math.round(length / 86_400_000))) : start.ts + length;
    else if (start.date) end = addDays(start.ts, 1);
    else return { reason: "It has no end time." };
    // An all-day event is whole days: one that "ends" on the day it starts lasts that day.
    if (start.date && end <= start.ts) end = addDays(start.ts, 1);

    let rule: Rule | null = {};
    const ruleLine = one("RRULE");
    if (lines.some((l) => l.name === "RDATE" || l.name === "EXRULE") || lines.filter((l) => l.name === "RRULE").length > 1) rule = null;
    else if (ruleLine) rule = ruleFrom(ruleLine.value, start.ts, startLine);
    if (rule === null) return { reason: NO_SUCH_REPEAT };
    const clock = rule.repeat ? clockIn(startLine) : {};
    if (rule.repeat === "weekdays" && isWeekend(dayOn(clock, start.ts))) return { reason: NO_SUCH_REPEAT };
    const skipped = new Set<string>();
    if (rule.repeat) for (const ex of lines.filter((l) => l.name === "EXDATE")) for (const v of ex.value.split(",")) {
      const day = dayOfTime(v, ex.params, start.ts, startLine);
      if (day !== null) skipped.add(day);
    }

    let shortened = false;
    let title = text("SUMMARY").replace(/\s+/g, " ").trim() || "Untitled event";
    if (title.length > LIMITS.title) { title = cut(title, LIMITS.title); shortened = true; }
    const url = one("URL")?.value.trim() ?? "";
    const place = text("LOCATION").replace(/\s+/g, " ").trim();
    // Calendars put the video call where they have room for it: Google and Teams beside the event, many people in the place.
    const link = [url, one("X-GOOGLE-CONFERENCE")?.value.trim(), one("X-MICROSOFT-SKYPETEAMSMEETINGURL")?.value.trim(), place].find(isJoinLink);
    // Notes that Schedule wrote are the person's own words, also when those are HTML.
    const said = text("DESCRIPTION"), page = !one("X-MINI-KIND") && HTML.test(said);
    if (page && said.length > PAGE_MOST) shortened = true;
    let notes = (page ? wordsOf(said.slice(0, PAGE_MOST)) : said).trim();
    const where = place === link ? "" : cleanWhere(place);
    // A place that is longer than its field is whole in the notes.
    if (where && where.length < place.length) notes = notes ? `${place}\n${notes}` : place;
    // A link Schedule cannot use as a join link (not https) is kept where it can still be read.
    if (url && url !== link) notes = notes ? `${notes}\n${url}` : url;
    if (notes.length > LIMITS.notes) { notes = cut(notes, LIMITS.notes); shortened = true; }
    const organizer = one("ORGANIZER");
    const own = organizer?.value.trim().toLowerCase().startsWith(PERSON_URN) ? personFrom(organizer) : null;
    const eventHost = own ?? host;
    const attendees = new Map<string, Person>();
    for (const l of lines) if (l.name === "ATTENDEE") { const p = personFrom(l); if (p && p.id !== eventHost.id) attendees.set(p.id, p); }
    if (attendees.size > LIMITS.attendees) shortened = true;
    const kind = one("X-MINI-KIND")?.value.trim().toLowerCase();
    const value: ScheduleEvent = {
      title, kind: (KINDS as readonly string[]).includes(kind ?? "") ? kind as EventKind : "meeting", start: start.ts, end, host: eventHost, attendees: [...attendees.values()].slice(0, LIMITS.attendees),
      ...(notes ? { notes } : {}), ...(link ? { link } : {}), ...(where ? { where } : {}), ...rule, ...clock, ...(skipped.size ? { skipped: [...skipped].sort() } : {}),
    };
    const problem = eventProblem(value);
    if (problem) return { reason: problem };
    const uid = text("UID").trim();
    return { id: idOf(uid, `${title}|${startLine.value}`), value, shortened };
  } catch (e) {
    if (e instanceof UnknownZone) return { reason: `It uses a time zone Schedule does not know (${e.message}).` };
    throw e;
  }
}

/**
 * The events of a calendar file. `host` is the person importing: an event another calendar wrote is theirs here.
 * Nothing is half-read: a file that is not a calendar gives a `problem` and no events, and every VEVENT in a calendar
 * is either in `events` or in `skipped` with the reason. Of a repeat that is none here the dates from `now` on are taken (`dated`).
 */
export function parseIcs(text: string, o: { host: Person; now?: number }): IcsRead | { problem: string } {
  if (text.length > ICS_LIMITS.bytes) return { problem: `This file is too large to import. The limit is ${ICS_LIMITS.bytes / (1024 * 1024)} MB.` };
  // A file saved with one line end too many has an empty line after every line, also between the parts of a folded one.
  const raw = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\n+[ \t]/g, "").split("\n").filter((l) => l.trim() !== "");
  if (raw.length === 0) return { problem: "This file is empty." };
  if (raw[0]?.trim().toUpperCase() !== "BEGIN:VCALENDAR") return { problem: "This is not a calendar file. Choose a file that ends in .ics." };
  fileZone = localZone();
  // The first event says which year the clocks are compared in.
  ownZones = raw.some((l) => /^BEGIN:VTIMEZONE/i.test(l)) ? zonesOf(raw, Number(/^DTSTART[^:]*:(\d{4})/im.exec(text.slice(Math.max(0, text.search(/^BEGIN:VEVENT/im))))?.[1] ?? 2026)) : new Map();
  const out: IcsRead = { events: [], skipped: [], shortened: 0 };
  const seen = new Set<string>();
  /** The series each UID became, and the VEVENTs that change one of its dates, which may come before it. */
  const series = new Map<string, { all: ScheduleEvent[]; start: number; written: Line | undefined }>();
  const oneDates: Line[][] = [];
  /** The events made of the single dates of a repeat, by its UID. */
  const single = new Map<string, IcsEvent[]>();
  const titleOf = (lines: Line[]) => unescapeText(lines.find((l) => l.name === "SUMMARY")?.value ?? "").replace(/\s+/g, " ").trim().slice(0, LIMITS.title) || "Untitled event";
  let current: Line[] | null = null;
  /** The alarms of the event being read, and the one that is open. */
  let alarms: Line[][] = [], alarm: Line[] | null = null;
  const alarmsOf = new Map<Line[], Line[][]>();
  /** Inside a VALARM or another part of an event: its lines are not the event's. */
  let nested = 0;
  let found = 0;
  for (const rawLine of raw) {
    const line = parseLine(rawLine);
    if (!line) continue;
    const what = line.value.trim().toUpperCase();
    if (current === null) {
      if (line.name === "X-WR-CALNAME" && out.name === undefined) out.name = unescapeText(line.value).replace(/\s+/g, " ").trim().slice(0, 120) || undefined;
      if (line.name === "BEGIN" && what === "VEVENT") { current = []; nested = 0; alarms = []; alarm = null; }
      continue;
    }
    // The end of the event before is missing: this is the next one, not a part of it.
    if (line.name === "BEGIN" && what === "VEVENT") {
      out.skipped.push({ title: titleOf(current), reason: "Part of it is missing in the file." });
      current = []; nested = 0; alarms = []; alarm = null;
      continue;
    }
    if (line.name === "BEGIN") { nested++; if (what === "VALARM" && nested === 1 && alarms.length < 20) { alarm = []; alarms.push(alarm); } continue; }
    // The end of the event, or of the calendar, is the end of its alarms too, also when a file leaves theirs out.
    if (line.name === "END" && nested > 0 && what !== "VEVENT" && what !== "VCALENDAR") { nested--; if (nested === 0) alarm = null; continue; }
    if (line.name !== "END") { if (nested === 0) current.push(line); else if (nested === 1) alarm?.push(line); continue; }
    const lines = current;
    current = null;
    if (alarms.length) alarmsOf.set(lines, alarms);
    const reminds = (value: ScheduleEvent, of = lines) => { const remind = remindFrom(alarmsOf.get(of) ?? [], value); return remind ? { remind } : {}; };
    if (what !== "VEVENT") { out.skipped.push({ title: titleOf(lines), reason: "The file ends in the middle of it." }); continue; }
    if (++found > ICS_LIMITS.events) {
      out.skipped.push({ title: titleOf(lines), reason: `The file has more than ${ICS_LIMITS.events} events. Import the rest from a smaller file.` });
      continue;
    }
    if (lines.some((l) => l.name === "RECURRENCE-ID")) { oneDates.push(lines); continue; }
    const days = perWeekday(lines);
    if (days) {
      const uid = unescapeText(lines.find((l) => l.name === "UID")?.value ?? "").trim();
      const made = days.map((d) => ({ d, read: eventFrom(d.lines, o.host) }));
      const [one] = made;
      if (one && !("reason" in one.read) && !seen.has(one.read.id)) {
        seen.add(one.read.id);
        if (one.read.shortened) out.shortened++;
        const before = out.events.length;
        for (const { d, read } of made) {
          if ("reason" in read) continue;
          const value = { ...read.value, ...timeOn(read.value, addDays(dayOn(read.value, read.value.start), d.shift)) };
          // A day that would first come round after the last one never happens.
          if (eventProblem(value)) continue;
          out.events.push({ id: `${read.id}-${d.code.toLowerCase()}`, value, ...reminds(value) });
          series.set(uid, { all: [...(series.get(uid)?.all ?? []), value], start: read.value.start, written: lines.find((l) => l.name === "DTSTART") });
        }
        if (out.events.length === before) { found--; out.skipped.push({ title: titleOf(lines), reason: "The repeat ends before the event starts." }); }
        continue;
      }
    }
    const read = eventFrom(lines, o.host);
    if ("reason" in read && read.reason === NO_SUCH_REPEAT) {
      const uid = unescapeText(lines.find((l) => l.name === "UID")?.value ?? "").trim();
      const id = idOf(uid, `${titleOf(lines)}|${lines.find((l) => l.name === "DTSTART")?.value ?? ""}`);
      let shortened = false;
      const made = seen.has(id) ? [] : perDate(lines, o.now ?? Date.now()).flatMap((d): IcsEvent[] => {
        const one = eventFrom(d.lines, o.host);
        if ("reason" in one) return [];
        shortened ||= one.shortened;
        // Named by its date, so the same file read next year adds only the dates that are new.
        return [{ id: `${id}-${d.day}`, value: one.value, ...reminds(one.value) }];
      });
      if (made.length) {
        seen.add(id);
        if (shortened) out.shortened++;
        out.events.push(...made);
        single.set(uid, made);
        continue;
      }
    }
    if ("reason" in read) { found--; out.skipped.push({ title: titleOf(lines), reason: read.reason }); continue; }
    if (seen.has(read.id)) { found--; out.skipped.push({ title: read.value.title, reason: "The file lists it more than once." }); continue; }
    seen.add(read.id);
    out.events.push({ id: read.id, value: read.value, ...reminds(read.value) });
    if (read.value.repeat) series.set(unescapeText(lines.find((l) => l.name === "UID")?.value ?? "").trim(), { all: [read.value], start: read.value.start, written: lines.find((l) => l.name === "DTSTART") });
    if (read.shortened) out.shortened++;
  }
  // A date of a series that was moved or changed by itself becomes an event of its own, and the series leaves that date out.
  for (const lines of oneDates) {
    const uid = unescapeText(lines.find((l) => l.name === "UID")?.value ?? "").trim();
    const at = lines.find((l) => l.name === "RECURRENCE-ID");
    const of = series.get(uid), whole = of?.all ?? [];
    let day: string | null = null;
    try { if (at && of?.written) day = dayOfTime(at.value, at.params, of.start, of.written); } catch { /* a zone nobody here knows: said below, by the event itself */ }
    const made = single.get(uid);
    if (made && at) {
      let was: number | undefined;
      try { was = momentOf(at.value, at.params)?.ts; } catch { /* said below too */ }
      const i = made.findIndex((e) => e.value.start === was), [gone] = i < 0 ? [] : made.splice(i, 1);
      if (gone) out.events.splice(out.events.indexOf(gone), 1);
    }
    const cancelled = lines.some((l) => l.name === "STATUS" && l.value.trim().toUpperCase() === "CANCELLED");
    const read = cancelled ? null : eventFrom(lines, o.host);
    if (read && "reason" in read) { out.skipped.push({ title: titleOf(lines), reason: read.reason }); continue; }
    const id = `ics-${hash16(`${uid}\n${at?.value ?? ""}`)}`;
    if (read && seen.has(id)) { out.skipped.push({ title: read.value.title, reason: "The file lists it more than once." }); continue; }
    if (day !== null && whole.some((e) => (e.skipped?.length ?? 0) >= LIMITS.skipped)) { out.skipped.push({ title: titleOf(lines), reason: "Too many dates of its repeating event were changed one at a time." }); continue; }
    if (day !== null) for (const e of whole) e.skipped = [...new Set([...(e.skipped ?? []), day])].sort();
    if (!read) continue;
    seen.add(id);
    const remind = remindFrom(alarmsOf.get(lines) ?? [], read.value);
    out.events.push({ id, value: read.value, ...(remind ? { remind } : {}) });
    if (read.shortened) out.shortened++;
  }
  if (current !== null) out.skipped.push({ title: titleOf(current), reason: "The file ends in the middle of it." });
  const dated = [...single.values()].flatMap((made) => (made[0] ? [{ title: made[0].value.title, dates: made.length }] : []));
  if (dated.length) out.dated = dated;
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

/** "“Team lunch” is on days Schedule cannot repeat on, so its next 12 dates come in one by one. …": empty when there is no such repeat. */
export function datedSaid(dated: NonNullable<IcsRead["dated"]>): string {
  const [one] = dated, dates = dated.reduce((n, d) => n + d.dates, 0);
  if (!one) return "";
  const who = dated.length === 1 ? `“${one.title}” is` : `${dated.length} repeating events are`, whose = dated.length === 1 ? "its" : "their";
  const what = dates === 1 ? `${whose} next date comes in as a single event` : `${whose} next ${dated.length === 1 ? `${dates} ` : ""}dates come in as ${dated.length === 1 ? "single events" : `${dates} single events`}`;
  return `${who} on days Schedule cannot repeat on, so ${what}. Import the file again later for the ones after that.`;
}

const sameEvent = (a: ScheduleEvent, b: ScheduleEvent): boolean => {
  const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted)
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v;
  // A live session, what an event is for, the start a day plan gave it and where it came from are not in a calendar file, and whose clock a series keeps is not always, so they are not a difference.
  // Nor is another way to keep the same: a place in the first line of the notes, "every 1", days left out in another order.
  const plain = (e: ScheduleEvent) => {
    const { live: _live, about: _about, plan: _plan, from: _from, zone: _zone, ...rest } = e;
    return JSON.stringify(sorted({ ...rest, ...splitWhere(e), repeat: e.repeat ?? "none", every: e.every ?? 1, skipped: [...(e.skipped ?? [])].sort() }));
  };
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
