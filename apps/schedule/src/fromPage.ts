// The dates of a web page (`pick.dates`, CONTRACT § 3.8), as rows to look at: what the page's own event data says, then the lines of it
// that name a day. Pure. A page is untrusted: only the fields named here are read, each cut to a length, and nothing is made by
// reading it. The Browser finds them (apps/browser/src/core/pageDates.ts); everything about calendars is decided here.
//
// A page is not a plan of the person's own, so it is read more strictly than what they paste: a weekday alone ("open Monday to Friday")
// is no date, a day without a year that has just gone by is over and not next year's, and a date that can be read two ways says so.
import { newDraft, timeInput, type Draft, type Visibility } from "./form";
import { DAY_MINUTES, LIMITS, MINUTE, addDays, atMinute, clock, dayFromKey, dayKey, daysBetween, minuteOfDay, startOfDay, type Repeat, type Stored, type WeekStart } from "./model";
import { cutTo, isRecord, oneLine, readBack, webAddress, appId, type Origin, type Origins } from "./origin";
import { CLOCK_WORDS, plainDates, spokenTimes, type Sent } from "./sentIn";
import { COUNTS, MANY_MAX, nameOf, type Many, type ManyRow } from "./sentMany";
import { readStretch } from "./stretch";
import { daySaid, readLine, repeatSaid } from "./typeEvent";
import { zonedInstant } from "./zoneTime";

export const PAGE_INTENT = "pick.dates";
const MAX_EVENTS = 60, MAX_LINES = 80, MAX_LINE = 300;

interface PageEvent {
  title: string; start: string; end: string; zone: string; place: string; url: string | null; off: "cancelled" | "postponed" | null;
  repeat: Repeat; every: number; until: string; count: number | null;
}
export interface FromPage {
  title: string; url: string | null; origin: Origin | null;
  events: PageEvent[]; lines: { text: string; under: string }[];
  /** The day the page was written, or null. */
  written: number | null;
  lang: string;
}

// ------------------------------------------------------------------ what was sent

const MOMENT = /^(\d{4}-\d\d-\d\d)(?:T(\d\d):(\d\d)(Z|[+-]\d\d:\d\d)?)?$/;
const momentText = (v: unknown): string => (typeof v === "string" && MOMENT.test(v) && dayFromKey(v.slice(0, 10)) !== null && Number(v.slice(11, 13) || 0) < 24 && Number(v.slice(14, 16) || 0) < 60 ? v : "");
const REPEAT: Record<string, Repeat> = { day: "daily", week: "weekly", month: "monthly", year: "yearly" };
const upTo = (v: unknown, max: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= max ? v : null);

/** What the Browser sent, or null when the view was opened for something else. Never throws. */
export function readFromPage(params: unknown): FromPage | null {
  if (!isRecord(params) || params.intent !== PAGE_INTENT || !isRecord(params.data)) return null;
  const { data } = params, url = webAddress(data.url), title = oneLine(data.title, LIMITS.title) || hostOf(url), app = appId(params.from), back = readBack(data.back);
  const events = (Array.isArray(data.events) ? data.events : []).slice(0, MAX_EVENTS).flatMap((x: unknown): PageEvent[] => {
    if (!isRecord(x)) return [];
    const name = oneLine(x.title, LIMITS.title), start = momentText(x.start), r = isRecord(x.repeat) ? x.repeat : {};
    const repeat = typeof r.unit === "string" && Object.hasOwn(REPEAT, r.unit) ? REPEAT[r.unit] as Repeat : "none";
    return name && start ? [{
      title: name, start, end: momentText(x.end), zone: typeof x.zone === "string" && x.zone.length <= 60 ? x.zone : "", place: oneLine(x.place, 200), url: webAddress(x.url),
      off: x.off === "cancelled" || x.off === "postponed" ? x.off : null, repeat, every: upTo(r.every, LIMITS.every) ?? 1,
      until: typeof r.until === "string" && dayFromKey(r.until) !== null ? r.until : "", count: upTo(r.count, LIMITS.count),
    }] : [];
  });
  const lines = (Array.isArray(data.lines) ? data.lines : []).slice(0, MAX_LINES).flatMap((x: unknown) => {
    const text = isRecord(x) ? oneLine(x.text, MAX_LINE) : "";
    return text ? [{ text, under: oneLine((x as Record<string, unknown>).under, LIMITS.title) }] : [];
  });
  return {
    title, url, events, lines, written: typeof data.written === "string" ? dayFromKey(data.written) : null,
    lang: typeof data.lang === "string" && /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/i.test(data.lang) ? data.lang : "",
    origin: app && title ? { app, title, ...(back ? { back } : {}), ...(url ? { url } : {}) } : null,
  };
}
const hostOf = (url: string | null): string => { try { return url ? new URL(url).hostname.replace(/^www\./, "") : ""; } catch { return ""; } };
/** It as the rest of Schedule knows what was sent. Its words are never read as one text. */
export const sentFromPage = (p: FromPage): Sent => ({ title: p.title, text: "", url: p.url, when: null, words: false, card: false, reads: false, origin: p.origin });

// ------------------------------------------------------------------ one event of the page's own data

/** `YYYY-MM-DDTHH:MM…` as an instant here, and whether the page says which clock it is on. */
function instantOf(moment: string, zone: string): { at: number; known: boolean } | null {
  const m = MOMENT.exec(moment);
  if (!m?.[1] || m[2] === undefined) return null;
  const [y, mo, d] = m[1].split("-").map(Number) as [number, number, number], h = Number(m[2]), mi = Number(m[3]);
  if (m[4]) return { at: Date.parse(moment.replace(/([+-]\d\d:\d\d|Z)$/, ":00$1")), known: true };
  if (zone) try { return { at: zonedInstant(y, mo, d, h, mi, 0, zone), known: true }; } catch { /* a zone nobody here knows: as the page writes it */ }
  return { at: new Date(y, mo - 1, d, h, mi).getTime(), known: false };
}
const zoneWord = (moment: string, zone: string): string => { const off = moment.slice(16); return off === "Z" || off === "+00:00" ? "UTC" : off ? `UTC${off}` : zone.replace(/^.*\//, "").replace(/_/g, " "); };

interface Look { now: number; hour12: boolean }
type Row = Omit<ManyRow, "key" | "include" | "there">;
const blank = { line: "", under: "", last: "", start: "", length: null as number | null };

/** The row of one event, "past" when it is over, or null when it cannot be one. */
function eventRow(e: PageEvent, page: string | null, o: Look): Row | "past" | null {
  const today = startOfDay(o.now), said: string[] = [], check: string[] = [];
  const notes = [e.place, e.url && e.url !== page ? e.url : ""].filter(Boolean).join("\n");
  const make = (r: Partial<Row> & { date: string }): Row => ({ ...blank, title: e.title, ...(notes ? { notes } : {}), ...r, said: [...(e.place ? [`${cutTo(e.place, 80)}.`] : []), ...said].join(" "), ...(check.length ? { check: check.join(" ") } : {}) });
  if (e.off) check.push(e.off === "cancelled" ? "The page says it is cancelled." : "The page says it is postponed.");
  const from = instantOf(e.start, e.zone);
  if (!from) {
    const first = dayFromKey(e.start.slice(0, 10)), last = dayFromKey(e.end.slice(0, 10)) ?? first;
    if (first === null || last === null) return null;
    if (e.repeat !== "none") return again(e, first, null, make, o);
    if (last < today) return "past";
    if (daysBetween(first, last) < LIMITS.maxDays) return make({ date: dayKey(first), last: last > first ? dayKey(last) : "" });
    // An exhibition or a season is longer than an event may be: the day it opens, or once it is open the day it ends.
    if (first >= today) { said.push(`Runs until ${daySaid(last, o.now)}; this is its first day.`); return make({ date: dayKey(first) }); }
    said.push(`Open since ${daySaid(first, o.now)}; this is its last day.`);
    return make({ title: cutTo(`Last day: ${e.title}`, LIMITS.title), date: dayKey(last) });
  }
  const to = e.end.length > 10 ? instantOf(e.end, e.zone) : null, minutes = to ? Math.round((to.at - from.at) / MINUTE) : 0;
  const here = `${dayKey(from.at)}T${timeInput(from.at)}`;
  if (from.known && here !== e.start.slice(0, 16)) {
    const theirs = dayFromKey(e.start.slice(0, 10)) ?? 0, minute = Number(e.start.slice(11, 13)) * 60 + Number(e.start.slice(14, 16));
    said.push(`${dayKey(from.at) === dayKey(theirs) ? "" : `${daySaid(theirs, o.now)}, `}${clock(atMinute(theirs, minute), o.hour12)} on the page (${zoneWord(e.start, e.zone)}).`);
  }
  const day = startOfDay(from.at), start = timeInput(from.at);
  if (e.repeat !== "none") return again(e, day, { start, length: minutes >= LIMITS.minMinutes && minutes < DAY_MINUTES ? minutes : null }, make, o);
  if (minutes >= DAY_MINUTES && to) {
    // From one day's hour to another day's: the days it is on, with the hour it begins said beside them.
    const last = startOfDay(to.at - 1);
    if (last < today) return "past";
    if (daysBetween(day, last) < LIMITS.maxDays) { said.push(`Starts at ${clock(from.at, o.hour12)}.`); return make({ date: dayKey(day), last: last > day ? dayKey(last) : "", notes: [notes, `Starts at ${clock(from.at, o.hour12)}`].filter(Boolean).join("\n") }); }
    if (from.at <= o.now) { said.push(`Open since ${daySaid(day, o.now)}; this is its last day.`); return make({ title: cutTo(`Last day: ${e.title}`, LIMITS.title), date: dayKey(last) }); }
    said.push(`Runs until ${daySaid(last, o.now)}; this is its first day.`);
    return make({ date: dayKey(day), start });
  }
  if (from.at <= o.now) return "past";
  return { ...make({ date: dayKey(day), start, length: minutes >= LIMITS.minMinutes ? minutes : null }), ...(from.known ? {} : { floating: true as const }) };
}

/** A series from its first time still ahead. */
function again(e: PageEvent, first: number, at: { start: string; length: number | null } | null, make: (r: Partial<Row> & { date: string }) => Row, o: Look): Row | "past" | null {
  const until = dayFromKey(e.until), minute = at ? Number(at.start.slice(0, 2)) * 60 + Number(at.start.slice(3)) : DAY_MINUTES - 1;
  let day = first, gone = 0;
  const d = new Date(first), step = (n: number): number => (e.repeat === "daily" ? addDays(first, n * e.every) : e.repeat === "weekly" ? addDays(first, n * e.every * 7)
    // The 31st is on the last day of a shorter month, as in Schedule's own series.
    : ((months) => { const y = d.getFullYear(), m = d.getMonth() + months; return new Date(y, m, Math.min(d.getDate(), new Date(y, m + 1, 0).getDate())).getTime(); })(n * e.every * (e.repeat === "yearly" ? 12 : 1)));
  while (atMinute(day, minute) <= o.now && gone < 4000) day = step(++gone);
  const left = e.count === null ? null : e.count - gone;
  if (atMinute(day, minute) <= o.now || (until !== null && day > until) || (left !== null && left < 1)) return "past";
  return make({ date: dayKey(day), ...(at ?? {}), repeat: e.repeat, every: e.every, until: e.until, ...(left === null ? {} : { count: left }) });
}

// ------------------------------------------------------------------ one line of the page

const EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const words = new Map<string, [RegExp, string][]>();
const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The names of months and weekdays in the page's language, each with the English word the reader knows. */
function dayNames(lang: string): [RegExp, string][] {
  const known = words.get(lang);
  if (known) return known;
  const found = new Map<string, string>();
  const take = (o: Intl.DateTimeFormatOptions, type: string, at: number, english: string) => {
    // A country may have names of its own ("Jänner" in Austria) and use the others too.
    for (const l of new Set([lang.split("-")[0] ?? lang, lang])) try { for (const p of new Intl.DateTimeFormat(l, o).formatToParts(at)) if (p.type === type && !/\d/.test(p.value)) found.set(p.value.replace(/\.$/, "").toLowerCase(), english); } catch { /* a language this device does not know */ }
  };
  for (const size of ["long", "short"] as const) {
    EN.forEach((m, i) => { const at = new Date(2024, i, 15).getTime(); take({ month: size }, "month", at, m); take({ day: "numeric", month: size }, "month", at, m); });
    ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].forEach((w, i) => { take({ weekday: size }, "weekday", new Date(2024, 0, 1 + i).getTime(), w); });
  }
  const out = [...found].filter(([w]) => w.length > 1).sort(([a], [b]) => b.length - a.length)
    .map(([w, english]): [RegExp, string] => [new RegExp(`(?<![\\p{L}\\p{M}])${escaped(w)}(?![\\p{L}\\p{M}])\\.?`, "giu"), english]);
  words.set(lang, out);
  return out;
}

export type DayOrder = "dmy" | "mdy" | null;
const NUMERIC = /(?<![\d./-])(\d{1,2})([./-])(\d{1,2})\2((?:20)?\d\d)(?![\d./-])/g;
/** Whether "03/04/2027" on this page is 3 April or 4 March: as its other dates tell, else its language. Null when nothing tells. */
export function dayOrder(lines: readonly string[], lang: string): DayOrder {
  let dmy = 0, mdy = 0;
  for (const l of lines) for (const m of l.matchAll(NUMERIC)) { const a = Number(m[1]), b = Number(m[3]); if (a > 12 && b <= 12) dmy++; else if (b > 12 && a <= 12) mdy++; }
  if (dmy !== mdy && (dmy === 0 || mdy === 0)) return dmy ? "dmy" : "mdy";
  if (/^en-(?:US|PH)$/i.test(lang)) return "mdy";
  return lang && !/^en$/i.test(lang) ? "dmy" : null;
}

/** Zones whose letters mean one place, by their IANA name, or as an offset. "IST", "BST" and "CST" are each several, so they stay to be checked. */
const ZONES: Record<string, string> = {
  UTC: "UTC", GMT: "UTC", ET: "America/New_York", EST: "America/New_York", EDT: "America/New_York", CT: "America/Chicago", CDT: "America/Chicago", MT: "America/Denver", MDT: "America/Denver",
  PT: "America/Los_Angeles", PST: "America/Los_Angeles", PDT: "America/Los_Angeles", CET: "Europe/Paris", CEST: "Europe/Paris", JST: "Asia/Tokyo", AEST: "Australia/Brisbane", AEDT: "Australia/Sydney", SGT: "Asia/Singapore",
  AOE: "-12:00", "ANYWHERE ON EARTH": "-12:00",
};
const AFTER_CLOCK = /(\d[:.]\d\d|\d\s*[ap]\.?m\.?|\b(?:noon|midnight))\s*,?\s*\(?\s*(?:((?:UTC|GMT)\s*[+−-]\s*\d{1,2}(?::?\d\d)?)|(UTC|GMT|EST|EDT|ET|CDT|CT|MDT|MT|PST|PDT|PT|CET|CEST|JST|AEST|AEDT|SGT|AoE|Anywhere on Earth)|(IST|BST|CST|MST|AST|[A-Z][a-z]+ time|local time))(?![A-Za-z])\s*\)?/i;
interface Zoned { text: string; /** An IANA name or an offset. */ zone: string; /** As the page says it. */ said: string; unsure: boolean }
function takeZone(text: string): Zoned {
  const m = AFTER_CLOCK.exec(text), said = m?.[2] ?? m?.[3] ?? m?.[4] ?? "";
  // "et" and "pt" are words too; a zone is written in capitals.
  if (!m || !said || (m[3] && said !== said.toUpperCase() && !/^(?:AoE|anywhere on earth)$/i.test(said)) || (m[4] && /^[a-z]{3}$/.test(said))) return { text, zone: "", said: "", unsure: false };
  const off = /([+−-])\s*(\d{1,2}):?(\d\d)?$/.exec(m[2] ?? ""), rest = text.slice(0, m.index) + m[1] + text.slice(m.index + m[0].length);
  if (/^local time$/i.test(said)) return { text: rest, zone: "", said: "", unsure: false };
  return { text: rest, zone: off ? `${off[1] === "+" ? "+" : "-"}${(off[2] ?? "").padStart(2, "0")}:${off[3] ?? "00"}` : ZONES[said.toUpperCase()] ?? "", said, unsure: !!m[4] };
}

/** "Jan 5, 12, 19 and 26 at 18:00" is four days: one line for each. */
const M = `(?:${EN.map((m) => `${m.slice(0, 3)}(?:${m.slice(3)}|t)?`).join("|")})\\.?`.replace("May(?:|t)?", "May");
const AFTER_MONTH = new RegExp(`\\b(${M})\\s+(\\d{1,2}(?:st|nd|rd|th)?(?:\\s*(?:,|&|and)\\s*\\d{1,2}(?:st|nd|rd|th)?(?![\\d:.]|\\s*[ap]\\.?m)){1,11})(?:,?\\s+(20\\d\\d))?`, "i");
const BEFORE_MONTH = new RegExp(`(?<![\\d:.])(\\d{1,2}(?:st|nd|rd|th)?(?:\\s*(?:,|&|and)\\s*\\d{1,2}(?:st|nd|rd|th)?){1,11})\\s+(${M})(?![\\p{L}])(?:,?\\s+(20\\d\\d))?`, "iu");
const CLOCK = "\\d{1,2}(?::\\d\\d)?\\s*[ap]\\.?m\\b\\.?|\\d{1,2}:\\d\\d";
const FULL_DAY = `(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\\.?,?\\s+)?(?:${M}\\s+\\d{1,2}(?:st|nd|rd|th)?\\s*,?\\s*20\\d\\d|\\d{1,2}(?:st|nd|rd|th)?\\s+${M}\\s*,?\\s*20\\d\\d|20\\d\\d-\\d\\d-\\d\\d)`;
const MOMENTS = new RegExp(`${FULL_DAY}\\s*,?\\s*(?:at\\s+)?(?:${CLOCK})`, "gi");
/** "12 March 2027 19:00 – 13 March 2027 02:00": the end is on a day of its own. */
const TO_MOMENT = new RegExp(`(${FULL_DAY}\\s*,?\\s*(?:at\\s+)?(?:${CLOCK}))\\s*(?:-|–|—|to|until|till)\\s*(${FULL_DAY}\\s*,?\\s*(?:at\\s+)?(?:${CLOCK}))`, "i");
function eachDay(line: string): string[] {
  // "Sat 16 Jan 2027 7pm Sun 17 Jan 2027 2pm" is two, and with "to" between them one.
  const full = TO_MOMENT.test(line) ? [] : [...line.matchAll(MOMENTS)];
  if (full.length > 1) return full.map((m, i) => `${line.slice(0, full[0]?.index)}${line.slice(m.index, full[i + 1]?.index)}`);
  const a = AFTER_MONTH.exec(line), b = a ? null : BEFORE_MONTH.exec(line), m = a ?? b;
  if (!m) return [line];
  const days = (a ? m[2] : m[1])?.match(/\d{1,2}/g) ?? [], month = a ? m[1] : m[2];
  return days.map((d) => `${line.slice(0, m.index)}${d} ${month}${m[3] ? ` ${m[3]}` : ""}${line.slice(m.index + m[0].length)}`);
}

const NAMED_DAY = new RegExp(`(?<!\\d)20\\d\\d-\\d\\d-\\d\\d|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${M}(?![\\p{L}])|\\b${M}\\s+\\d{1,2}(?!\\d)`, "iu");
const RELATIVE = /\b(?:tomorrow|(?:next|this|coming)\s+(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i;
const YEAR = /(?<!\d)20\d\d(?!\d)/;
/** A day said without its year that seems this far off has only just gone by. */
const JUST_GONE = 270;

/** The line in the words the reader of a typed event knows, and what stays unsure about its date. */
function plainLine(text: string, lang: string, order: DayOrder): { text: string; other: string } {
  // "3. Februar" begins with a day, not with the number of a list.
  let s = text.replace(/\u00a0/g, " ").replace(/^[\s•·▪*–—-]+/, ""), other = "";
  s = s.replace(/\s+,/g, ",").replace(/(20\d\d)\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?/g, (_, y: string, m: string, d: string) => ` ${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")} `)
    .replace(/(?<!\d)(\d{1,2})月(\d{1,2})日/g, (_, m: string, d: string) => ` ${EN[Number(m) - 1] ?? ""} ${d} `)
    .replace(/(?<![\d./-])(20\d\d)([./])(\d{1,2})\2(\d{1,2})(?![\d./-])/g, (_, y: string, _s, m: string, d: string) => `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`)
    .replace(NUMERIC, (all, a: string, mark: string, b: string, y: string) => {
      const year = y.length === 2 ? `20${y}` : y, dmy = mark === "." || Number(a) > 12 || (Number(b) <= 12 && order !== "mdy");
      const key = (d: string, m: string) => `${year}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`, one = dmy ? key(a, b) : key(b, a), two = dmy ? key(b, a) : key(a, b);
      if (dayFromKey(one) === null) return all;
      if (mark !== "." && order === null && one !== two && dayFromKey(two) !== null) other = two;
      return one;
    });
  if (lang && !/^en\b/i.test(lang)) {
    for (const [re, english] of dayNames(lang)) s = s.replace(re, english);
    // "12. bis 14. March", "du 12 au 14 March", "12.–14. March"; "12 et 14 March" is two days.
    const month = `(?=\\.?\\s+(?:de\\s+)?(?:${EN.join("|")}))`;
    s = s.replace(new RegExp(`(\\d{1,2})\\.?\\s+(?:und|et|y|e|en|og|och|i|и)\\s+(\\d{1,2})${month}`, "giu"), "$1 and $2")
      .replace(new RegExp(`(\\d{1,2})\\.?(?:\\s+(?!and\\b)\\p{L}{1,3}\\s+|\\s*[-–—]\\s*)(\\d{1,2})${month}`, "giu"), "$1-$2");
    // "12. March", "12 de March de 2027", "19h30", "19.30 Uhr", "19 Uhr"
    s = s.replace(new RegExp(`(\\d{1,2})\\.?(?:er|º|ª)?\\s+(?:de\\s+|d['’])?(${EN.join("|")})(?:\\s+de[l]?)?(?=\\s|,|$)`, "g"), "$1 $2")
      .replace(/(\d:\d\d)\s*h(?![\p{L}\d])/giu, "$1").replace(/(?<![\d:.])(\d{1,2})\s*h\s*(\d\d)?(?![\p{L}\d])/gu, (_, h: string, m?: string) => `${h}:${m ?? "00"}`)
      .replace(/(?<![\d:.])(\d{1,2})(?:[.:](\d\d))?\s*uhr\b/giu, (_, h: string, m?: string) => `${h}:${m ?? "00"}`);
  }
  if (lang && !/^en\b/i.test(lang)) s = s.replace(/(\d:\d\d)\s+\p{L}{1,4}\s+(\d{1,2}:\d\d)/gu, "$1-$2");
  // The weekday beside a day written in numbers says nothing more.
  s = s.replace(/\b(?:mon|tues|wednes|thurs|fri|satur|sun)day[.,]?\s+(?=20\d\d-\d\d-\d\d)/gi, "");
  s = spokenTimes(s).replace(/(\d{4}-\d\d-\d\d) (\d\d:\d\d)\s*(?:-|–|—|to|until)?\s*\1 (\d\d:\d\d)/g, "$1 $2-$3");
  return { text: s.replace(/\s+/g, " ").trim(), other };
}

/** Words that say what kind of day it is, and need the thing beside them: "Submission deadline". */
const KIND_OF_DAY = /\b(?:deadline|due|closes|closing|opens|opening|registration|submission|submit|apply|applications?|notification|notified|early[- ]bird|sale|launch(?:es)?|release|available|starts?|begins?|ends?|last day|doors|camera[- ]ready)\b/i;
/** A heading that only says a list of dates follows. */
const ONLY_DATES = /^(?:(?:important|key|upcoming|all|the|next|conference|event|related|other|more)\s+)*(?:dates?|deadlines?|events?|schedule|timeline|calendar|programme|program|agenda|when|what['’]s on)(?:\s+(?:and|&)\s+(?:dates?|deadlines?|times?|events?|location|venue|place))?\s*:?$/i;
const LABEL = /^(?:when|dates?|times?|starts?|ends?|day|on|at|the|from|until|to|and|time|date and time|saturday|sunday|monday|tuesday|wednesday|thursday|friday|posted|published|updated)(?:\s*[:&,-]?\s*(?:and\s+)?(?:times?|dates?))?\s*:?$/i;
/** A heading that names a part of the page and not what happens. */
const PART_OF_PAGE = /^(?:about|attending|attend|venue|location|where|details|additional details|overview|information|info|more info(?:rmation)?|tickets|buy tickets|contact|welcome|home|news|latest news|what to expect|summary|description)\s*:?$/i;
/** What is under it is about something else, which only its own words can name. */
const ELSEWHERE = /^(?:you (?:might|may) also like|see also|more like this|(?:related|similar|other|more)\b.*)$/i;
const nothing = (s: string): boolean => !s || ONLY_DATES.test(s) || LABEL.test(s) || PART_OF_PAGE.test(s);
/** "Important dates - Spring launch | Acme" is called "Spring launch". */
const shortTitle = (s: string): string => s.split(/\s+[|·•–—-]\s+/).find((part) => part.length >= 4 && !nothing(part)) ?? s;
/** A line that speaks ("The fair takes place in Porto."), and is no name. */
const SPEAKS = /[.!?]$|\b(?:will|takes? place|is|are|was|were|has|have|please|we|you)\b/i;

/** What a line's event is called: its own words, else the heading over it, or both when its words only say what kind of day it is. */
function lineName(left: string, under: string, page: string, alone: boolean, place: boolean): string {
  const thing = shortTitle(page), count = left.split(" ").length;
  const over = nothing(under) ? thing
    : KIND_OF_DAY.test(under) && under.split(" ").length <= 4 && !under.toLowerCase().includes(thing.toLowerCase()) ? `${under.replace(/:$/, "")}: ${thing}` : under;
  const own = /\p{L}{2}/u.test(left) && !nothing(left) && !COUNTS.test(left) && !/https?:/i.test(left) ? left : "";
  if (ELSEWHERE.test(under)) return SPEAKS.test(own) ? "" : own;
  if (!own) return over;
  if (KIND_OF_DAY.test(own) && count <= 6) return own.toLowerCase().includes(over.toLowerCase()) ? own : `${own}: ${over}`;
  // The only date in its box: the box is about it, and what is left of the line is where it is, or part of a sentence.
  return place || (alone && under && over === under) || count > 14 || (count > 4 && SPEAKS.test(own)) ? over : own;
}

interface LineLook extends Look { weekStart: WeekStart; written: number | null; lang: string; order: DayOrder; page: string; /** The clock the page's own data is on, by day: "Doors 18:00" beside an event in Lisbon is Lisbon's 18:00. */ clocks: ReadonlyMap<string, { zone: string; said: string }> }
function lineRow(raw: string, under: string, alone: boolean, o: LineLook): Row | "past" | null {
  const plain = plainLine(raw, o.lang, o.order), both = TO_MOMENT.exec(plain.text);
  const zoned = takeZone(both ? plain.text.replace(both[0], both[1] ?? "") : plain.text), text = zoned.text, check: string[] = [], today = startOfDay(o.now);
  const named = NAMED_DAY.test(text), relative = !named && RELATIVE.test(text);
  // "next Friday" counts from the day the page was written.
  const from = relative && o.written !== null && o.written <= o.now ? atMinute(o.written, 12 * 60) : o.now, reading = { now: from, weekStart: o.weekStart, names: [] };
  const several = readStretch(text, reading), typed = several?.typed ?? readLine(plainDates(text), reading), timed = typed.start !== null && CLOCK_WORDS.test(text);
  const repeats = typed.repeat !== "none";
  if (!named && !relative && !(repeats && timed && typed.dayNamed)) return null;
  if (typed.day === null || !typed.dayNamed) return null;
  if (named && !YEAR.test(text) && !repeats) {
    if (daysBetween(today, typed.day) > JUST_GONE || typed.notes.some((n) => n.startsWith("The weekday and the date"))) return "past";
  } else if (typed.notes.some((n) => n.startsWith("The weekday and the date"))) check.push("The weekday beside this date does not match it, so check the page.");
  let day = typed.day, minute = timed ? typed.start : null, length = timed ? typed.length : null;
  if (both?.[2] && minute !== null) {
    const end = readLine(both[2], reading), long = end.day === null || end.start === null ? 0 : Math.round((atMinute(end.day, end.start) - atMinute(day, minute)) / MINUTE);
    if (long >= LIMITS.minMinutes && long < DAY_MINUTES) length = long;
  }
  const saidLine: string[] = [];
  const on = zoned.zone ? zoned : zoned.said ? undefined : o.clocks.get(dayKey(day));
  if (minute !== null && on && !several) {
    const there = `${dayKey(day)}T${timeInput(atMinute(day, minute))}`, off = /^(?:[+-]|Z$)/.test(on.zone), at = instantOf(off ? there + on.zone : there, off ? "" : on.zone);
    if (at && (startOfDay(at.at) !== day || minuteOfDay(at.at) !== minute)) {
      saidLine.push(`${startOfDay(at.at) === day ? "" : `${daySaid(day, o.now)}, `}${clock(atMinute(day, minute), o.hour12)} ${zoned.zone ? `${on.said} on the page` : `on the page (${on.said})`}.`);
      day = startOfDay(at.at); minute = minuteOfDay(at.at);
    }
  } else if (minute !== null && zoned.unsure) check.push(`The page names a time zone (${zoned.said}), so check the hours.`);
  if (minute === null ? (several?.last ?? day) < today : atMinute(day, minute) <= o.now) return "past";
  if (plain.other) check.push(`This could also be ${daySaid(dayFromKey(plain.other) ?? 0, o.now)}, so check the page.`);
  if (relative) check.push(o.written !== null && o.written <= o.now ? `Counted from ${daySaid(o.written, o.now)}, when the page was written.` : "Counted from today, and the page may be older, so check the date.");
  // "16-21 May 2027, Toronto, Canada": what follows the days without a colon or a dash is where it is.
  const left = nameOf(typed).split(" ").every((w) => o.lang && !/^en\b/i.test(o.lang) && /^[\p{L}.]{1,3}$/u.test(w)) ? "" : nameOf(typed);
  const at = left ? text.lastIndexOf(left) : -1, place = !!several && at > 0 && text.endsWith(left) && /\d,?\s*$/.test(text.slice(0, at));
  const title = cutTo(lineName(left, under, o.page, alone, place), LIMITS.title);
  if (!title) return null;
  return {
    line: raw, under: "", title, date: dayKey(day), last: several ? dayKey(several.last) : "", start: minute === null ? "" : timeInput(atMinute(day, minute)), length,
    ...(repeats ? { repeat: typed.repeat, every: typed.every, until: typed.until } : {}), ...(saidLine.length ? { said: saidLine.join(" ") } : {}), ...(check.length ? { check: check.join(" ") } : {}),
    ...(minute !== null && !zoned.said && !on ? { floating: true as const } : {}),
  };
}

// ------------------------------------------------------------------ all of them

const lower = (s: string): string => s.trim().toLowerCase();
/** One name holds the other: "Spring concert" and "Spring concert, main hall". */
const alike = (a: string, b: string): boolean => { const [x, y] = [lower(a), lower(b)]; return x.includes(y) || y.includes(x); };
const startOf = (r: Pick<Row, "date" | "start">): number => atMinute(dayFromKey(r.date) ?? 0, r.start ? Number(r.start.slice(0, 2)) * 60 + Number(r.start.slice(3)) : 0);

/** The rows of a page, soonest first. One alone is ticked; of several the person ticks the ones they want. */
export function pageRows(p: FromPage, o: { now: number; weekStart: WeekStart; hour12: boolean; stored: readonly Stored[]; origins: Origins }): Many {
  const found: Row[] = [];
  let past = 0;
  /** What the event data says of each day it names, by the page's own clock: the page's words about that day say it once more. */
  const told: { day: string; clock: string; title: string; row: Row | null }[] = [];
  for (const e of p.events) {
    const r = eventRow(e, p.url, o), row = r === "past" ? null : r;
    if (r === "past") past++; else if (r) found.push(r);
    for (const m of new Set([e.start, e.end])) if (m) told.push({ day: m.slice(0, 10), clock: m.slice(11, 16), title: e.title, row });
  }
  const order = dayOrder(p.lines.map((l) => l.text), p.lang), look: LineLook = { ...o, written: p.written, lang: p.lang, order, page: p.title, clocks: new Map(p.events.flatMap((e) => {
    const zone = e.start.slice(16) || (e.start.length > 10 ? e.zone : "");
    return zone ? [[e.start.slice(0, 10), { zone, said: zoneWord(e.start, e.zone) }] as const] : [];
  })) };
  const share = new Map<string, number>();
  for (const l of p.lines) share.set(l.under, (share.get(l.under) ?? 0) + 1);
  for (const l of p.lines) for (const text of eachDay(l.text)) {
    const alone = share.get(l.under) === 1, r = lineRow(text, l.under, alone, look);
    // The same line by the clock of the page, before any zone is worked out, and also when it has just begun.
    const there = told.length ? lineRow(text.replace(AFTER_CLOCK, "$1"), l.under, alone, { ...look, clocks: new Map(), now: o.now - 2 * DAY_MINUTES * MINUTE }) : null;
    const again = there && there !== "past" ? told.filter((t) => t.day === there.date) : [];
    if (there && there !== "past" && again.length) {
      const same = again.filter((t) => alone || alike(t.title, there.title));
      const day = same.find((t) => !t.clock && t.row && !t.row.start && !t.row.last && there.start);
      // The data has only the day and the words beside it have the hour.
      if (day?.row) { Object.assign(day.row, { start: there.start, length: there.length }, r && r !== "past" && r.check ? { check: r.check } : {}); continue; }
      if (there.start ? again.some((t) => t.clock === there.start) : same.length) continue;
    }
    if (r === "past") { if (!p.events.length) past++; } else if (r) found.push(r);
  }
  const once = found.filter((r, i) => found.findIndex((x) => lower(x.title) === lower(r.title) && x.date === r.date && x.last === r.last && x.start === r.start) === i).sort((a, b) => startOf(a) - startOf(b));
  const taken = new Set(o.stored.map((x) => `${lower(x.value.title)}@${x.value.start}`));
  // What was made from this very page before: on the event when it is the person's own, else what this device kept beside it.
  const kept = new Map(o.origins), mine = p.url ? o.stored.filter((x) => (x.private || x.value.from ? x.value.from : kept.get(x.id))?.url === p.url) : [];
  const rows = once.slice(0, MANY_MAX).map((r, i): ManyRow => {
    const start = startOf(r), there = taken.has(`${lower(r.title)}@${start}`) || mine.some((x) => x.value.start === start && (!r.repeat || x.value.repeat === r.repeat));
    // The page moved it since: only where the name is said once, for a play has one name and many evenings.
    const moved = !there && !r.repeat && once.filter((x) => lower(x.title) === lower(r.title)).length === 1 ? mine.find((x) => lower(x.value.title) === lower(r.title) && x.value.start > o.now) : undefined;
    const check = [moved ? `On your schedule for ${daySaid(moved.value.start, o.now)}${r.start ? `, ${clock(moved.value.start, o.hour12)}` : ""}. The page says this now.` : "", r.check ?? ""].filter(Boolean).join(" ");
    return { ...r, key: i + 1, there, include: false, ...(check ? { check } : {}) };
  });
  const [only] = rows;
  if (rows.length === 1 && only && !only.there) only.include = true;
  return { rows, past, rest: once.length - rows.length, list: true };
}

/** What a row keeps beside its name and time: where it is, and the page, so that the others on a shared schedule find it too. */
export function pageNotes(r: ManyRow, url: string | null): string {
  return cutTo([r.notes ?? "", url && !(r.notes ?? "").includes(url) ? url : ""].filter(Boolean).join("\n"), LIMITS.notes);
}

/** Under the title of the list: what to do, and what was left out. */
export function pageSaid(m: Many): string {
  const timed = m.rows.filter((r) => r.start), every = timed.length > 0 && timed.every((r) => r.floating);
  return [
    "Tick the ones you want. Each keeps a link back to the page.",
    every ? "The page names no time zone, so check the hours if it is from somewhere else." : "",
    m.past > 0 ? `${m.past} ${m.past === 1 ? "is" : "are"} over and left out.` : "",
    m.rest > 0 ? `${m.rest} more ${m.rest === 1 ? "does" : "do"} not fit here.` : "",
  ].filter(Boolean).join(" ");
}

/** The New event form for the one date a page has, and what to say under its hours. */
export function pageDraft(r: ManyRow, p: FromPage, o: { now: number; visibility: Visibility }): { draft: Draft; said: string; exact: boolean } {
  const base = newDraft(o.now, undefined, o.visibility), from = r.start ? Number(r.start.slice(0, 2)) * 60 + Number(r.start.slice(3)) : null;
  const end = from === null ? base.end : timeInput(new Date(2000, 0, 1, 0, from + (r.length ?? 60)).getTime());
  return {
    draft: {
      ...base, title: r.title, date: r.date, ...(from === null ? { lastDay: r.last || r.date } : { start: r.start, end }), notes: pageNotes(r, p.url),
      ...(r.repeat && r.repeat !== "none" ? { repeat: r.repeat, every: String(r.every ?? 1), until: r.until ?? "", count: r.count ? String(r.count) : "" } : {}), ...(p.origin ? { from: p.origin } : {}),
    },
    said: [r.there ? "This is on your schedule already." : "", r.check ?? "", r.said ?? "", r.line ? `Read from “${cutTo(r.line, 90)}”.` : ""].filter(Boolean).join(" "),
    exact: r.length !== null || !r.start,
  };
}

/** How often a row comes back, in words. */
export const rowRepeats = (r: ManyRow, now: number): string => (r.repeat && r.repeat !== "none" ? `${repeatSaid({ repeat: r.repeat, every: r.every ?? 1, until: r.until ?? "" }, now)}.` : "");

/** What the person had ticked and changed on a page's dates when they closed the list by a press beside it, Escape or the ✕. */
export interface KeptTicks { page: string; was: ManyRow[]; rows: ManyRow[] }
/** The list of the same page as they left it: a date still written the same way is ticked and worded as it was, the rest as found. */
export function withTicks(rows: ManyRow[], kept: KeptTicks | null, page: string): ManyRow[] {
  if (!kept || kept.page !== page) return rows;
  const same = (a: ManyRow, b: ManyRow) => a.title === b.title && a.date === b.date && a.start === b.start && a.last === b.last && a.line === b.line;
  const left = kept.was.map((was, i) => ({ was, now: kept.rows[i] }));
  return rows.map((r) => {
    const at = left.findIndex((k) => same(k.was, r)), now = at < 0 ? undefined : left.splice(at, 1)[0]?.now;
    return now ? { ...r, include: now.include && !r.there, title: now.title, date: now.date, start: now.start, last: now.last } : r;
  });
}
