// Reads the text of a confirmation mail and suggests a booking from it. Pure, and only in the view: the text is read on the device and
// never stored or sent. Everything suggested stands in the text; what is not there, or can be read two ways, is left empty and said so.
// The words it knows are English; dates in figures and codes are read in any mail.
import { type BookingType, endsOn, startBefore, WHICH_ONE } from "./core";
import { addDays, dayOf, MONTHS, dateText } from "./days";

export interface Suggestion {
  type?: BookingType; title?: string; from?: string; fromTime?: string; to?: string; toTime?: string; code?: string; place?: string; phone?: string;
  /** What the person should look at, in sentences. */
  notes: string[];
}
/** The dates of the trip the booking is for: they settle a date written without its year. */
interface Near { from?: string; to?: string }

const TEXT_MAX = 50_000;

// ---------------------------------------------------------------- dates and times

/** Something found on a line: a day (null when it is not sure), a time, or a word for the start or the end. */
interface Mark { kind: "day" | "time" | "start" | "end"; value: string | null; line: number; at: number }

const MONTH = `(${[...MONTHS, ...MONTHS.map((m) => m.slice(0, 3)), "Sept"].flatMap((m) => [m, m.toUpperCase()]).join("|")})`;
const YEAR = "(20\\d\\d)";
const TO = "\\s*(?:-|–|—|to)\\s*", ORD = "(?:st|nd|rd|th|\\.)?", WEEKDAY = "(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\\.?,?\\s+)?";
const DATES: readonly { re: RegExp; read: (m: RegExpExecArray, d: DateReader) => (string | null)[] }[] = [
  { re: new RegExp(`\\b${YEAR}-(\\d\\d)-(\\d\\d)\\b`, "g"), read: (m) => [dayOf(Number(m[1]), Number(m[2]), Number(m[3]))] },
  // The year said once, at the end: "28 Dec - 3 Jan 2027", "Dec 28 – Jan 3, 2027"
  { re: new RegExp(`\\b(\\d{1,2})${ORD}\\s+${MONTH}\\b\\.?${TO}${WEEKDAY}(\\d{1,2})${ORD}\\s+${MONTH}\\b\\.?,?\\s+${YEAR}\\b(?!:)`, "g"), read: (m, d) => d.stretch(m[1], m[2], m[3], m[4], m[5]) },
  { re: new RegExp(`\\b${MONTH}\\b\\.?\\s+(\\d{1,2})${ORD}${TO}${WEEKDAY}${MONTH}\\b\\.?\\s+(\\d{1,2})${ORD},?\\s+${YEAR}\\b(?!:)`, "g"), read: (m, d) => d.stretch(m[2], m[1], m[4], m[3], m[5]) },
  // "Dec 28 - 30, 2026"
  { re: new RegExp(`\\b${MONTH}\\b\\.?\\s+(\\d{1,2})${ORD}${TO}(\\d{1,2})${ORD},?\\s+${YEAR}\\b(?!:)`, "g"), read: (m, d) => d.stretch(m[2], m[1], m[3], m[1], m[4]) },
  // "14 to 17 May 2027", "14 May", "14th of May 2027"
  { re: new RegExp(`\\b(?:(\\d{1,2})\\s*(?:-|–|to)\\s*)?(\\d{1,2})(?:st|nd|rd|th|\\.)?\\s+(?:of\\s+)?${MONTH}\\b\\.?,?(?:\\s+${YEAR}\\b(?!:))?`, "g"), read: (m, d) => [...(m[1] ? [d.named(m[1], m[3], m[4])] : []), d.named(m[2], m[3], m[4])] },
  // "May 14, 2027"
  { re: new RegExp(`\\b${MONTH}\\b\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?![:.]\\d)(?:,?\\s+${YEAR}\\b(?!:))?`, "g"), read: (m, d) => [d.named(m[2], m[1], m[3])] },
  // "09-Jan-2027", "9/Jan/27", as tickets print it
  { re: new RegExp(`\\b(\\d{1,2})([-/])${MONTH}\\2(20\\d\\d|\\d\\d)\\b(?!:)`, "g"), read: (m, d) => [d.named(m[1], m[3], m[4]?.padStart(4, "20"))] },
  { re: new RegExp(`\\b(\\d{1,2})([./-])(\\d{1,2})\\2${YEAR}\\b`, "g"), read: (m, d) => [d.figures(Number(m[1]), Number(m[3]), Number(m[4]), m[2] === ".", m[0])] },
];
const TIME = /\b(\d{1,2})(?::([0-5]\d)(?::[0-5]\d)?|\.([0-5]\d)(?=\s*[ap]\.?m)|h([0-5]\d)?(?![a-z])|(?=\s*[ap]\.?m\b))(?:\s*([ap])\.?m\b\.?)?/gi;

/** Ends what is said of a day that is not sure. */
export const UNSURE = ", so fill in the day yourself.";
class DateReader {
  readonly notes = new Set<string>();
  constructor(private readonly near: Near) {}
  /** How far a day is from the trip, in no exact unit: 0 when it is in it or close by. */
  private fits(day: string | null, slack: number): boolean {
    const { from, to } = this.near;
    return !!day && !!from && !!to && day >= addDays(from, -slack) && day <= addDays(to, slack);
  }
  named(date = "", month = "", year?: string): string | null {
    const m = MONTHS.findIndex((x) => x.slice(0, 3).toLowerCase() === month.slice(0, 3).toLowerCase()) + 1, d = Number(date);
    if (year) return dayOf(Number(year), m, d);
    const y = Number(this.near.from?.slice(0, 4));
    const day = y ? [y, y + 1, y - 1].map((n) => dayOf(n, m, d)).find((x) => this.fits(x, 60)) : undefined;
    this.notes.add(day ? `The text gives no year. ${day.slice(0, 4)} comes from the dates of this trip.` : `The text gives no year for ${d} ${MONTHS[m - 1]}${UNSURE}`);
    return day ?? null;
  }
  /** Two days with one year after them: a first one that comes later in the year is of the year before. */
  stretch(d1 = "", m1 = "", d2 = "", m2 = "", year = ""): (string | null)[] {
    const at = (m: string, d: string): number => MONTHS.findIndex((x) => x.slice(0, 3).toLowerCase() === m.slice(0, 3).toLowerCase()) * 100 + Number(d);
    return [this.named(d1, m1, String(Number(year) - (at(m1, d1) > at(m2, d2) ? 1 : 0))), this.named(d2, m2, year)];
  }
  figures(a: number, b: number, year: number, dayFirst: boolean, written: string): string | null {
    const dm = dayOf(year, b, a), md = dayFirst ? null : dayOf(year, a, b);
    if (!dm || !md || dm === md) return dm ?? md;
    const fit = [dm, md].filter((x) => this.fits(x, 3));
    const say = (day: string) => dateText(day, day);
    if (fit.length === 1 && fit[0]) { this.notes.add(`${written} can be ${say(dm)} or ${say(md)}. The dates of this trip fit ${say(fit[0])}.`); return fit[0]; }
    this.notes.add(`${written} can be ${say(dm)} or ${say(md)}${UNSURE}`);
    return null;
  }
}

const STARTS = /\b(?:depart(?:s|ure|ing)?|leaves?|leaving|check[- ]?in|pick[- ]?up|starts?|doors open)\b/gi;
const ENDS = /\b(?:arriv(?:es?|al|ing)|check[- ]?out|drop[- ]?off|ends?)\b/gi;
/** Lines about the mail or the money: their dates are not the booking's. */
const ASIDE = /\b(?:cancel\w*|refund\w*|changes?|deadline|payments?|paid|pay|charged|invoice|issued|booked on|booking date|ordered|order date|due|wrote)\b|^(?:sent|received)\s*:/i;
const NOT_TIMES = /\b(?:GMT|UTC)\s?[+−-]\s?\d{1,2}(?::?\d\d)?|\b\d{1,2}\s?h(?:ours?|rs?)?\s?\d{1,2}\s?m(?:in\w*)?\b|\b(?:duration|travel time)\b[^,;|]*/gi;

/** "1:00 - 3:00 pm" and "9 - 11 am" say the half of the day once, for both. */
const HALF_ONCE = new RegExp(`(?<!\\b${WHICH_ONE}\\s+|[\\d:.])(\\d{1,2}(?::[0-5]\\d)?)(${TO})(\\d{1,2}(?::[0-5]\\d)?\\s*[ap]\\.?m\\b)`, "gi");
/** Takes out what was read, so that nothing reads it again; the rest keeps its place. */
const blank = (s: string): string => " ".repeat(s.length);

function marksIn(lines: readonly string[], dates: DateReader): Mark[] {
  // A "Date:" beside "From:" or "Subject:" is the mail's own.
  const headers = lines.flatMap((l, i) => (/^(?:from|subject|to)\s*:/i.test(l) ? [i] : []));
  return lines.flatMap((raw, line) => {
    if (ASIDE.test(raw) || (/^date\s*:/i.test(raw) && headers.some((h) => Math.abs(h - line) <= 3))) return [];
    let l = raw.replace(NOT_TIMES, blank);
    const marks: Mark[] = [];
    for (const { re, read } of DATES) {
      for (const m of l.matchAll(re)) for (const day of read(m, dates)) marks.push({ kind: "day", value: day, line, at: m.index });
      l = l.replace(re, blank);
    }
    l = l.replace(HALF_ONCE, (all: string, from: string, to: string, end: string) => { const start = startBefore(from, end); return start ? `${start.time}${to}${end}` : all; });
    for (const m of l.matchAll(TIME)) {
      let hour = Number(m[1]);
      const half = m[5]?.toLowerCase();
      if (half ? hour < 1 || hour > 12 : hour > 23) continue;
      if (half) hour = (hour % 12) + (half === "p" ? 12 : 0);
      marks.push({ kind: "time", value: `${String(hour).padStart(2, "0")}:${m[2] ?? m[3] ?? m[4] ?? "00"}`, line, at: m.index });
    }
    for (const m of l.matchAll(STARTS)) marks.push({ kind: "start", value: null, line, at: m.index });
    for (const m of l.matchAll(ENDS)) marks.push({ kind: "end", value: null, line, at: m.index });
    return marks.sort((a, b) => a.at - b.at);
  });
}

/** A value stands within this many lines of the word it belongs to. */
const REACH = 3;
/** `null` is a day the text has but that is not sure. */
interface Side { day?: string | null; time?: string | null }

function readTimes(marks: readonly Mark[]): { start: Side; end: Side; more: boolean } {
  const start: Side = {}, end: Side = {};
  let side: "start" | "end" | "both" | null = null, since = 0, again = false, more = false;
  let startTime: Mark | undefined;
  marks.forEach((m, i) => {
    if (m.kind === "start" || m.kind === "end") {
      const before = marks[i - 1];
      // "Check-in   Check-out" over a row of values: the first is the one's, the second the other's.
      side = m.kind === "end" && before?.kind === "start" && before.line === m.line ? "both" : m.kind;
      since = m.line;
      again = m.kind === "start" && startTime !== undefined;
      return;
    }
    if (!side || m.line - since > REACH) return;
    if (again) more = true;
    const to = side === "end" || (side === "both" && start[m.kind] !== undefined) ? end : start;
    if (to[m.kind] !== undefined) return;
    to[m.kind] = m.value;
    if (m.kind === "time" && to === start) startTime = m;
  });
  const days = marks.filter((m) => m.kind === "day"), times = marks.filter((m) => m.kind === "time");
  if (start.day === undefined) {
    // The day often stands above: "Friday 14 May 2027", then "Departure 10:15".
    const above = startTime ? days.slice(0, days.filter((d) => marks.indexOf(d) < marks.indexOf(startTime as Mark)).length).pop() : undefined;
    start.day = (above ?? days[0])?.value;
  }
  if (!startTime && end.time === undefined) { startTime = times[0]; start.time = startTime?.value; }
  if (!marks.some((m) => m.kind === "end")) {
    // "10:15 – 12:40" and "14 May 2027 to 17 May 2027" without a word for the end.
    end.time = times.find((t) => startTime && t.line === startTime.line && t.at > startTime.at)?.value;
    const at = days.findIndex((d) => d.value === start.day), next = days[at + 1];
    if (at >= 0 && next && next.line === days[at]?.line) end.day = next.value;
  }
  return { start, end, more };
}

// ---------------------------------------------------------------- the rest

const KINDS: readonly [BookingType, RegExp][] = [
  ["flight", /\b(?:flights?|boarding|airlines?|airways|terminal|airport)\b/gi],
  ["train", /\b(?:trains?|rail(?:way)?|platform|carriage)\b/gi],
  ["bus", /\b(?:bus|coach)\b/gi],
  ["car", /\b(?:car (?:hire|rental)|rental car|hire car|pick[- ]?up|drop[- ]?off|vehicle)\b/gi],
  ["stay", /\b(?:hotel|hostel|apartment|guest ?house|check[- ]?out|nights?|rooms?|accommodation)\b/gi],
  ["ticket", /\b(?:admission|museum|gallery|concert|theat(?:re|er)|tour|entry|entrance|event|your tickets?)\b/gi],
];
/** What kind of booking the words are about. */
export function typeOf(text: string): BookingType | undefined {
  const scores = KINDS.map(([type, re]) => ({ type, n: new Set((text.match(re) ?? []).map((w) => w.toLowerCase().replace(/s$/, ""))).size })).sort((a, b) => b.n - a.n);
  return scores[0]?.n ? scores[0].type : undefined;
}

const CODE = "(\\d{3,4}(?:[. ]\\d{3}){1,3}|[A-Z0-9][A-Z0-9-]{3,19})(?![A-Za-z0-9])";
export const MANY_CODES = "There is more than one code in the text. Check that this is the one you need.";
const LABELS = [
  "(?:[Bb]ooking|[Rr]eservation|[Cc]onfirmation|BOOKING|RESERVATION|CONFIRMATION)(?:\\s+(?:[Rr]eference|REFERENCE|[Rr]ef|REF|[Cc]ode|CODE|[Nn]umber|NUMBER|[Nn]o|[Nn]r|ID|id))+",
  "PNR|[Rr]ecord [Ll]ocator",
  "(?:[Oo]rder\\s+)?(?:[Rr]eference|REFERENCE|[Rr]ef)(?:\\s+(?:[Nn]umber|[Cc]ode))?|[Oo]rder\\s+(?:[Nn]umber|[Nn]o|ID)|[Cc]onfirmation",
];
function codesIn(text: string): string[] {
  for (const label of LABELS) {
    const found = [...text.matchAll(new RegExp(`\\b(?:${label})\\b[ .]*(?:\\([A-Z ]+\\))?[ :#-]*(?:is\\b[ :]*)?\\n?\\s*#?${CODE}`, "gu"))].flatMap((m) => m[1] ?? []);
    // Capitals alone are a code only at the length airlines and hotels use; "YOUR" and "BELOW" are words.
    const good = found.filter((c) => /\d/.test(c) || (/^[A-Z]{6}$/.test(c) && !/^(?:PLEASE|NUMBER|FLIGHT|TICKET)$/.test(c)));
    if (good.length) return [...new Set(good)];
  }
  return [];
}

const tidy = (s: string | undefined): string | undefined => s?.replace(/\s*\([A-Z]{3}\)/g, "").replace(/\s+/g, " ").replace(/^[\s,.:-]+|[\s,.:-]+$/g, "").slice(0, 120).replace(/[\uD800-\uDBFF]$/, "") || undefined;
/** What stands after one of these words and a colon, on its line or alone on the next. */
const labelled = (text: string, words: string): string | undefined => tidy(new RegExp(`^(?:${words})[ \\t]*:[ \\t]*\\n?[ \\t]*(\\S.*)$`, "im").exec(text)?.[1]);

/** The letters of a town or station, and of a title. */
const PLACE = "\\p{Lu}[\\p{L}'’.() -]{1,40}?", TITLE = "\\p{Lu}[\\p{L}\\p{N}'’&.() -]{2,60}?";

/** A place all in capitals, as tickets print it, without its code: "MUMBAI CSMT (CSMT)" is "Mumbai CSMT". What has no vowel is a code, and so are three letters alone. */
function placeName(written: string | undefined): string | undefined {
  const place = tidy(written?.replace(/\s*\([A-Z]{2,5}\)/g, ""));
  if (!place || place.length <= 3 || /\p{Ll}/u.test(place)) return place;
  return place.replace(/\p{Lu}+/gu, (w) => (/[AEIOU]/.test(w) ? w.charAt(0) + w.slice(1).toLowerCase() : w));
}

function titleOf(text: string, type: BookingType | undefined): string | undefined {
  if (type === "flight" || type === "train" || type === "bus") {
    const name = { flight: "Flight", train: "Train", bus: "Bus" }[type];
    const number = type === "flight" ? /\bflight(?:\s+(?:number|no\.?))?[ :]*([A-Z][A-Z0-9]|\d[A-Z])\s?(\d{1,4})\b/i.exec(text) ?? /^(?!AM|PM)([A-Z][A-Z0-9]|\d[A-Z])\s?(\d{2,4})$/m.exec(text) : null;
    const route = new RegExp(`(${PLACE})\\s*(?:→|➔|➝|->)\\s*(${PLACE})(?=\\s*(?:[,;|\\n]|\\d|$))`, "u").exec(text) ?? new RegExp(`\\b[Ff]rom:?\\s+(${PLACE})\\s+to:?\\s+(${PLACE})(?=\\s*(?:[,;|\\n]|\\.\\s|\\.$|\\d|$)|\\s+(?:on|at|is|departs?|arrives?|leaves?)\\b)`, "u").exec(text)
      // "From: MUMBAI CSMT (CSMT)  To: MADGAON (MAO)" on one line; on two they may be the mail's own.
      ?? new RegExp(`\\bFrom *: *(${PLACE}) +To *: *(${PLACE})(?=\\s*(?:[,;|\\n]|\\d|$))`, "u").exec(text)
      // "Chennai (MAA) to Goa (GOX)": the airports' letters say that these are two places.
      ?? new RegExp(`^(${PLACE}) \\([A-Z]{3}\\)\\s*(?:to|-|–)\\s*(${PLACE}) \\([A-Z]{3}\\)`, "mu").exec(text);
    const way = route && `${placeName(route[1])} to ${placeName(route[2])}`;
    const what = number ? `${name} ${number[1]?.toUpperCase()} ${number[2]}` : name;
    return way ? `${what}, ${way}` : number ? what : undefined;
  }
  const named = labelled(text, "hotel|property|accommodation|event|venue|attraction|tour|exhibition");
  if (named) return named;
  const at = new RegExp(`\\b(?:booking|reservation|stay|tickets?|visit)\\s+(?:at|with|for|to)\\s+(?:the\\s+)?(${TITLE})(?=\\s+(?:is|are|has|have|on|from|was|were|for)\\b|\\s*[,;!|\\n]|\\.\\s|\\.?$)`, "um").exec(text);
  return tidy(at?.[1]) ?? tidy(/^((?:Hotel|Hostel|Residence|Villa|Pension|Casa|Albergo)\s.{2,60})$/m.exec(text)?.[1]);
}

/** An address that stands without a word for it, right under the name of the place: "Calangute Road, Baga, Goa 403516, India". */
function addressUnder(text: string, title: string | undefined): string | undefined {
  if (!title) return undefined;
  const lines = text.split("\n"), next = lines[lines.indexOf(title) + 1];
  if (!lines.includes(title) || !next || next.length > 120) return undefined;
  return (next.match(/,/g) ?? []).length >= 2 && /\d/.test(next) && !/[:@]|https?|\b20\d\d\b(?!\d)|\b\d{1,2}[:.]\d\d\b/.test(next) ? tidy(next) : undefined;
}

const cleaned = (pasted: string): string => pasted.slice(0, TEXT_MAX).replace(/\r\n?/g, "\n").replace(/[\u00a0\t]/g, " ").split("\n").map((l) => l.replace(/^(?:>\s?)+/, "").trim()).filter(Boolean).join("\n");

/** What the text of a confirmation says about a booking. Nothing found is an empty suggestion. */
export function readBooking(pasted: string, near: Near = {}): Suggestion {
  const text = cleaned(pasted);
  const dates = new DateReader(near);
  // A mail pasted as one paragraph: each sentence stands for itself.
  const { start, end, more } = readTimes(marksIn(text.replace(/([.!?])\s+(?=\p{Lu})/gu, "$1\n").split("\n"), dates));
  const type = typeOf(text), codes = codesIn(text);
  const notes = [...dates.notes];
  const from = start.day ?? undefined, to = end.day && type && endsOn({ type, from }, end.day) ? end.day : end.day && from && end.day > from ? end.day : undefined;
  // An end on a day that is not sure would read as an end on the first day.
  const toTime = end.day === null ? undefined : (end.time ?? undefined);
  if (from && !to && start.time && toTime && toTime < start.time) notes.push("The end is earlier than the start. If it ends on another day, fill in that day.");
  if (more) notes.push("There may be more than one journey in the text. This is the first one; add the others on their own.");
  if (codes.length > 1) notes.push(MANY_CODES);
  const title = titleOf(text, type);
  const phone = /\b(?:phone|telephone|tel|call us|mobile)\b[^+\d\n]{0,16}(\+?\d[\d ()./-]{6,20}\d)/i.exec(text)?.[1];
  const all = {
    type, title, from, to, code: codes[0], phone, place: labelled(text, "address|location|pick[- ]?up location|where") ?? (type === "stay" ? addressUnder(text, title) : undefined),
    ...(from ? { fromTime: start.time ?? undefined, toTime } : {}),
  };
  if (!from && (start.time || end.time)) notes.push(`The text gives ${[start.time, end.time].filter(Boolean).join(" and ")} as the time, but no day that is sure.`);
  return { ...Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)), notes };
}

/** Where each journey after the first begins: at the first line after the last time of the one before. */
function legStarts(lines: readonly string[], near: Near): number[] {
  const marks = marksIn(lines, new DateReader(near)), out: number[] = [];
  let left = false, time = -1;
  for (const m of marks) {
    if (m.kind === "time") { time = m.line; continue; }
    if (m.kind !== "start") continue;
    if (left && time >= 0) { const at = Math.min(time + 1, m.line); if (at > (out[out.length - 1] ?? 0)) out.push(at); time = -1; }
    left = true;
  }
  return out;
}
const LEGS_MAX = 12;
/** Every journey in the text, in its order: a flight with a change, or there and back. One code often stands once for all of them. */
export function readBookings(pasted: string, near: Near = {}): Suggestion[] {
  const whole = readBooking(pasted, near), text = cleaned(pasted), lines = text.split("\n");
  if (whole.type !== "flight" && whole.type !== "train" && whole.type !== "bus") return [whole];
  const starts = [0, ...legStarts(lines, near)].slice(0, LEGS_MAX);
  const legs = starts.map((at, i) => readBooking(lines.slice(at, starts[i + 1]).join("\n"), near));
  // Only journeys that each have a time are told apart; the text is one booking otherwise, with what is to be checked said.
  if (legs.length < 2 || legs.some((l) => !l.fromTime && !l.notes.length)) return [whole];
  const codes = codesIn(text), [code] = codes;
  return legs.map((l) => ({ ...l, type: l.type === "flight" || l.type === "train" || l.type === "bus" ? l.type : whole.type, ...(l.code ?? code ? { code: l.code ?? code } : {}), notes: [...l.notes, ...(codes.length > 1 && !l.code ? [MANY_CODES] : [])] }));
}
