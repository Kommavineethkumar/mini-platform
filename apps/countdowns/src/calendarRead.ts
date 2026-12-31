// A calendar file (iCalendar, RFC 5545) read into countdowns: what each event is called, its day on this computer's clock, and how it
// comes round. A rule that a countdown has no word for gives the next time alone. Nothing is added here. Pure.
import { canonicalZone } from "@mini/types/zones";
import { type Fields, problem } from "./core";
import { addDays, dayOf, daysBetween, isDay, isTime, localDay, nextEvery, nextYearly, parts, weekdayOf } from "./days";

export const FILE_MAX = 10 * 1024 * 1024;
export interface Found { fields: Fields & { name: string; date: string }; /** It repeats in a way that a countdown cannot: this is the next time alone. */ next?: true }
export interface CalendarRead { found: Found[]; /** Left out: without a name or a day that can be read, cancelled, or a series that is over. */ left: number }

interface Line { params: Map<string, string>; value: string }
/** An event, or a part of a time zone: its lines by their names, the first of each, and the days taken out of a series. */
interface Block { lines: Map<string, Line>; except: Moment[] }
const DAY = 86_400_000, WEEK = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

function lineOf(raw: string): [string, Line] | null {
  const m = /^([\w-]+)((?:;[\w-]+=(?:"[^"]*"|[^";:,]*)(?:,(?:"[^"]*"|[^";:,]*))*)*):(.*)$/.exec(raw);
  if (!m) return null;
  return [(m[1] ?? "").toUpperCase(), { params: new Map([...(m[2] ?? "").matchAll(/;([\w-]+)=(?:"([^"]*)"|([^";:]*))/g)].map((p) => [(p[1] ?? "").toUpperCase(), p[2] ?? p[3] ?? ""])), value: m[3] ?? "" }];
}
const words = (b: Block, name: string): string => (b.lines.get(name)?.value ?? "").replace(/\\([\\;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c)).trim();
/** Notes of some calendars are a web page's text. */
const plain = (s: string): string => (/<\/?(?:br|p|div|a|b|i|ul|li|span|html)\b[^>]*>/i.test(s) ? s.replace(/<(?:br|\/p|\/div|\/li)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\n{3,}/g, "\n\n").trim() : s);

/** Whether a day is one that a countdown takes. */
const known = (day: string): boolean => isDay(day);
interface Moment { day: string; time?: string; utc?: true }
function momentIn(value: string): Moment | null {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(?:\d\d)?(Z)?)?$/i.exec(value.trim());
  if (!m) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`, time = m[4] ? `${m[4]}:${m[5]}` : undefined;
  // Some address books give a birthday without a year as one long ago, which is no day here but comes round as well.
  if (!known(day) && !known(`2000${day.slice(4)}`)) return null;
  return time && !isTime(time) ? null : { day, ...(time ? { time } : {}), ...(m[6] ? { utc: true } : {}) };
}

// ---------------------------------------------------------------- how it comes round

interface Rule { freq: string; interval: number; count?: number; until?: string; byDay: { n: number; day: number }[]; byMonth: number[]; byMonthDay: number[]; last: boolean; /** The day its weeks begin on: every second week is another one from Sunday than from Monday. */ from: number; /** It has a part that is not known here. */ odd: boolean }
/** `dayAt`: the day that an end told in UTC falls on where the series is. */
function ruleIn(value: string, dayAt = (m: Moment): string => m.day): Rule {
  const p = new Map(value.toUpperCase().split(";").map((x) => x.split("=") as [string, string | undefined])), numbers = (k: string) => (p.get(k) ?? "").split(",").filter(Boolean).map(Number);
  const byDay = (p.get("BYDAY") ?? "").split(",").filter(Boolean).map((x) => ({ n: Number(x.slice(0, -2)) || 0, day: WEEK.indexOf(x.slice(-2)) }));
  const byMonthDay = numbers("BYMONTHDAY"), setPos = p.get("BYSETPOS"), from = WEEK.indexOf(p.get("WKST") ?? ""), until = momentIn(p.get("UNTIL") ?? "");
  return { freq: p.get("FREQ") ?? "", interval: Math.max(1, Number(p.get("INTERVAL")) || 1), byDay, byMonth: numbers("BYMONTH"), byMonthDay, last: setPos === "-1", from: from < 0 ? 1 : from, ...(p.has("COUNT") ? { count: Number(p.get("COUNT")) || 1 } : {}), ...(p.has("UNTIL") ? { until: until ? dayAt(until) : "0000" } : {}),
    odd: !/^(?:DAILY|WEEKLY|MONTHLY|YEARLY)$/.test(p.get("FREQ") ?? "") || byDay.some((d) => d.day < 0) || (setPos !== undefined && !(setPos === "-1" && byMonthDay.length > 0 && !byDay.length)) || ["BYWEEKNO", "BYYEARDAY", "BYHOUR", "BYMINUTE", "BYSECOND"].some((k) => p.has(k)) };
}
const monthLength = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** Whether a series that began on `start` is on `day` too. */
function isOn(r: Rule, start: string, day: string): boolean {
  const [y1, m1, d1] = parts(start), [y, m, d] = parts(day), months = (y - y1) * 12 + m - m1, length = monthLength(y, m), week = weekdayOf(day), intoWeek = (w: number) => (w - r.from + 7) % 7;
  const steps = r.freq === "DAILY" ? daysBetween(start, day) : r.freq === "WEEKLY" ? (daysBetween(start, day) + intoWeek(weekdayOf(start)) - intoWeek(week)) / 7 : r.freq === "MONTHLY" ? months : y - y1;
  if (steps < 0 || steps % r.interval) return false;
  if (r.byMonth.length ? !r.byMonth.includes(m) : r.freq === "YEARLY" && !r.byDay.some((x) => x.n) && m !== m1) return false;
  if (r.byMonthDay.length) {
    const fits = r.byMonthDay.map((x) => (x < 0 ? length + 1 + x : x)).filter((x) => x >= 1 && x <= length);
    if (r.last ? d !== Math.max(0, ...fits) : !fits.includes(d)) return false;
  } else if (!r.byDay.length && (r.freq === "MONTHLY" || r.freq === "YEARLY") && d !== d1) return false;
  if (!r.byDay.length) return r.freq !== "WEEKLY" || week === weekdayOf(start);
  // "The second Sunday": counted in its month, or in the year when no month is named.
  const whole = r.freq === "YEARLY" && !r.byMonth.length, at = whole ? daysBetween(dayOf(y, 1, 1), day) + 1 : d, of = whole ? daysBetween(dayOf(y, 1, 1), dayOf(y + 1, 1, 1)) : length;
  return r.byDay.some((x) => x.day === week && (!x.n || x.n === (x.n > 0 ? Math.ceil(at / 7) : -Math.ceil((of - at + 1) / 7))));
}
/** How far ahead the next time is looked for. */
const AHEAD = 366 * 5;
/** The next day of a series from `today` on, or null when it is over. */
function nextOf(r: Rule, start: string, today: string, except: ReadonlySet<string>): string | null {
  let left = r.count ?? Number.POSITIVE_INFINITY;
  const to = addDays(today > start ? today : start, AHEAD), end = r.until && r.until < to ? r.until : to;
  // Of a long series most days are on none of its weekdays, and those are passed over without another look.
  const weekdays = new Set(r.byDay.length ? r.byDay.map((x) => x.day) : r.freq === "WEEKLY" ? [weekdayOf(start)] : [0, 1, 2, 3, 4, 5, 6]);
  // Counted from its first day only when it ends after so many times.
  const from = r.count || start > today ? start : today;
  for (let day = from, week = weekdayOf(from); day <= end && left > 0; day = addDays(day, 1), week = (week + 1) % 7) {
    if (day !== start && (!weekdays.has(week) || !isOn(r, start, day))) continue;
    left--;
    if (day >= today && !except.has(day)) return day;
  }
  return null;
}
/** The same in a countdown's own words, when it has them. */
function roundOf(r: Rule, start: string): Pick<Fields, "yearly" | "every"> | null {
  const [, m, d] = parts(start), only = <T,>(all: readonly T[], x: T) => all.every((y) => y === x);
  if (r.odd || r.interval > 1 || r.count || r.until) return null;
  if (r.freq === "WEEKLY") return !r.byMonth.length && !r.byMonthDay.length && only(r.byDay.map((x) => x.day), weekdayOf(start)) ? { every: "week" } : null;
  if (r.byDay.length) return null;
  // The 31st, or the last day of a month without one, is written as the last of several days.
  const same = only(r.byMonthDay, d) || (r.last && Math.max(...r.byMonthDay) === d);
  // Every month "on the 31st" leaves the shorter months out, and a countdown would come on their last day.
  if (r.freq === "MONTHLY") return same && (d < 29 || r.last) && !r.byMonth.length ? { every: "month" } : null;
  return r.freq === "YEARLY" && only(r.byMonth, m) && (same || (m === 2 && d === 29 && only(r.byMonthDay, -1))) ? { yearly: true } : null;
}

// ---------------------------------------------------------------- whose clock

const formats = new Map<string, Intl.DateTimeFormat>();
/** What the clocks of a zone read at an instant, as the milliseconds that reading would be in UTC. */
function wallIn(zone: string, at: number): number {
  const format = formats.get(zone) ?? new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
  formats.set(zone, format);
  const p = new Map(format.formatToParts(at).map((x) => [x.type, Number(x.value)])), part = (name: Intl.DateTimeFormatPartTypes) => p.get(name) ?? 0;
  return Date.UTC(part("year"), part("month") - 1, part("day"), part("hour") % 24, part("minute"), part("second"));
}
function instantIn(zone: string, wall: number): number {
  const offset = (at: number) => wallIn(zone, at) - at, before = offset(wall - DAY), after = offset(wall + DAY);
  return before !== after && offset(wall - before) !== before && offset(wall - after) === after ? wall - after : wall - before;
}
/** How far a zone that the file describes itself is from UTC on a day: what its last change of clocks before that day set. Outlook names zones in its own way and gives them so. */
function offsetFrom(zone: readonly Block[], day: string): number | null {
  let at = "", offset: number | null = null;
  for (const b of zone) {
    const m = /^([+-])(\d\d)(\d\d)/.exec(b.lines.get("TZOFFSETTO")?.value ?? ""), from = momentIn(b.lines.get("DTSTART")?.value ?? ""), rule = b.lines.get("RRULE");
    if (!m || !from) continue;
    let last = from.day;
    if (rule) { const r = ruleIn(rule.value); for (let d = day; d > from.day && daysBetween(d, day) < 370; d = addDays(d, -1)) if ((!r.until || d <= r.until) && isOn(r, from.day, d)) { last = d; break; } }
    if (offset === null || (last <= day && last > at)) { at = last <= day ? last : ""; offset = (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 60_000; }
  }
  return offset;
}

const zoneNamed = (tzid: string): string | undefined => canonicalZone(tzid) ?? canonicalZone(/([A-Za-z_]+\/[A-Za-z_-]+(?:\/[A-Za-z_-]+)?)$/.exec(tzid)?.[1] ?? "?") ?? undefined;
/** The day in a zone at a moment told in UTC, as the end of a series and the days left out of it often are. */
function dayThere(m: Moment, tzid: string | undefined, zones: ReadonlyMap<string, readonly Block[]>): string {
  if (!m.utc || !m.time || !tzid) return m.day;
  const [y, mo, d] = parts(m.day), at = Date.UTC(y, mo - 1, d, Number(m.time.slice(0, 2)), Number(m.time.slice(3))), zone = zoneNamed(tzid);
  return new Date(zone ? wallIn(zone, at) : at + (offsetFrom(zones.get(tzid) ?? [], m.day) ?? 0)).toISOString().slice(0, 10);
}

/** The day and time on this computer's clock. A time in no zone, or in one that nobody here knows, is taken as it stands. */
function here(day: string, time: string, utc: boolean, tzid: string | undefined, zones: ReadonlyMap<string, readonly Block[]>): { day: string; time: string } {
  const [y, m, d] = parts(day), wall = Date.UTC(y, m - 1, d, Number(time.slice(0, 2)), Number(time.slice(3)));
  let at: number | null = utc ? wall : null;
  if (at === null && tzid) {
    const zone = zoneNamed(tzid), offset = zone ? null : offsetFrom(zones.get(tzid) ?? [], day);
    at = zone ? instantIn(zone, wall) : offset === null ? null : wall - offset;
  }
  if (at === null) return { day, time };
  const p = new Date(at);
  return { day: localDay(at), time: `${String(p.getHours()).padStart(2, "0")}:${String(p.getMinutes()).padStart(2, "0")}` };
}

// ---------------------------------------------------------------- the file

function blocksIn(text: string): { events: Block[]; zones: Map<string, Block[]> } {
  const events: Block[] = [], zones = new Map<string, Block[]>(), open: { kind: string; block: Block; parts: Block[] }[] = [];
  for (const raw of text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n")) {
    const read = lineOf(raw);
    if (!read) continue;
    const [name, line] = read, now = open.at(-1);
    if (name === "BEGIN") open.push({ kind: line.value.trim().toUpperCase(), block: { lines: new Map(), except: [] }, parts: [] });
    else if (name === "END") {
      open.pop();
      if (now?.kind === "VEVENT") events.push(now.block);
      else if (now?.kind === "VTIMEZONE") zones.set(now.block.lines.get("TZID")?.value.trim() ?? "", now.parts);
      else if (now && open.at(-1)?.kind === "VTIMEZONE") open.at(-1)?.parts.push(now.block);
    } else if (now && name === "EXDATE") now.block.except.push(...line.value.split(",").flatMap((v) => momentIn(v) ?? []));
    else if (now && !now.block.lines.has(name)) now.block.lines.set(name, line);
  }
  return { events, zones };
}

/** A step on the way, as this app's own files have it: a day of its own that names the countdown it belongs to. */
const OWN = "@countdowns.mini";

export function readCalendar(text: string, now: number): CalendarRead {
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR\b/i.test(text)) throw problem("This is not a calendar file. Choose one that ends in .ics, saved from a calendar.");
  const { events, zones } = blocksIn(text.replace(/^\uFEFF/, "")), today = localDay(now), found: Found[] = [], own = new Map<string, Found>(), steps: Block[] = [];
  if (!events.length) throw problem("There are no events in this file.");
  const series = new Set(events.filter((e) => !e.lines.has("RECURRENCE-ID")).map((e) => words(e, "UID"))), ids = new Set(series);
  const moved = new Map<string, Block[]>();
  for (const e of events) if (e.lines.has("RECURRENCE-ID")) moved.set(words(e, "UID"), [...(moved.get(words(e, "UID")) ?? []), e]);
  let left = 0;
  for (const e of events) {
    const uid = words(e, "UID");
    // One time of a series that was moved: the series stands for it.
    if (e.lines.has("RECURRENCE-ID") && series.has(uid)) continue;
    if (uid.endsWith(OWN) && ids.has(uid.replace(/\.[\w-]+(?=@)/, "")) && /\.[\w-]+@/.test(uid)) { steps.push(e); continue; }
    const one = foundIn(e, zones, today, moved.get(uid));
    if (!one) { left++; continue; }
    found.push(one);
    if (uid.endsWith(OWN)) own.set(uid, one);
  }
  for (const e of steps) {
    const to = own.get(words(e, "UID").replace(/\.[\w-]+(?=@)/, "")), day = momentIn(e.lines.get("DTSTART")?.value ?? "")?.day, name = words(e, "SUMMARY");
    if (!to || !day) { left++; continue; }
    const behind = ` (${to.fields.name})`;
    to.fields.steps = [...(to.fields.steps ?? []), { text: name.endsWith(behind) ? name.slice(0, -behind.length) : name, date: day }];
  }
  return { found: found.sort((a, b) => (a.fields.date < b.fields.date ? -1 : a.fields.date > b.fields.date ? 1 : 0)), left };
}

/** `moved`: single times of the series that were moved or called off. */
function foundIn(e: Block, zones: ReadonlyMap<string, readonly Block[]>, today: string, moved: readonly Block[] = []): Found | null {
  const line = e.lines.get("DTSTART"), start = momentIn(line?.value ?? ""), name = words(e, "SUMMARY").replace(/\s+/g, " ");
  if (!line || !start || !name || /^CANCELLED$/i.test(words(e, "STATUS"))) return null;
  const end = momentIn(e.lines.get("DTEND")?.value ?? ""), rrule = e.lines.get("RRULE")?.value, place = words(e, "LOCATION").replace(/\s+/g, " "), about = plain(words(e, "DESCRIPTION"));
  // From midnight to midnight is how some calendars write a whole day, and it is one wherever it is read.
  const whole = !start.time || /^TRUE$/i.test(words(e, "X-MICROSOFT-CDO-ALLDAYEVENT")) || (start.time === "00:00" && end?.time === "00:00" && end.day > start.day && !start.utc);
  const onClock = (day: string): { day: string; time?: string } => (whole || !start.time ? { day } : here(day, start.time, !!start.utc, line.params.get("TZID"), zones));
  const made = (date: string, time: string | undefined, more: Partial<Found["fields"]>, next?: true): Found | null =>
    isDay(date) ? { fields: { name, date, ...(time ? { time } : {}), ...more, ...(place || about ? { note: [place, about].filter(Boolean).join("\n") } : {}) }, ...(next ? { next } : {}) } : null;
  if (!rrule) { const at = onClock(start.day); return made(at.day, at.time, {}); }
  // A year before the days known here says only that there is none.
  const there = (m: Moment) => (start.time ? dayThere(m, line.params.get("TZID"), zones) : m.day), rule = ruleIn(rrule, there), said = momentIn(e.lines.get("X-MINI-DATE")?.value ?? "")?.day, first = known(start.day) ? start.day : `${start.day.endsWith("-02-29") ? "2000" : String(Number(today.slice(0, 4)) - 1)}${start.day.slice(4)}`;
  // This app's own files say the day it was counted from: a birthday keeps its year, and the 31st stays the 31st.
  const day = said && isDay(said) && (rule.freq === "YEARLY" || rule.freq === "MONTHLY") ? said : first, round = roundOf(rule, day);
  if (round) {
    // On another clock it can fall on the day before or after, each time.
    const comes = round.yearly ? nextYearly(day, today) : nextEvery(day, round.every as "week" | "month", today), at = onClock(comes);
    return made(addDays(day, daysBetween(comes, at.day)), at.time, round);
  }
  const except = new Set([...e.except, ...moved.flatMap((m) => momentIn(m.lines.get("RECURRENCE-ID")?.value ?? "") ?? [])].map(there));
  // Today here may be yesterday there, or tomorrow.
  const next = (from: string): { day: string; time?: string } | null => { const comes = rule.odd ? null : nextOf(rule, first, from, except), at = comes ? onClock(comes) : null; return !comes || !at || at.day >= today ? at : next(addDays(comes, 1)); };
  const at = next(whole ? today : addDays(today, -1)), one = at && made(at.day, at.time, {}, true);
  return [...(one ? [one] : []), ...moved.flatMap((m) => { const f = foundIn(m, zones, today); return f && f.fields.date >= today ? [{ ...f, next: true as const }] : []; })].sort((a, b) => (a.fields.date < b.fields.date ? -1 : a.fields.date > b.fields.date ? 1 : 0))[0] ?? null;
}
