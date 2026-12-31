// One plain line read as a countdown: "Exam 14 March", "Wedding 6 June 2027 5 pm", "Stopped smoking 1 Jan". The day, the time and a few
// options are taken out by their words, and what is left is the name. The words are English; a line without a day says so by its
// empty `date`, and the form asks for it. Pure.
import { addDays, addMonths, dayInYear, dayOf, isDay, isTime, MONTHS, nextYearly, parts, WEEKDAYS, weekdayOf } from "./days";

export interface Read {
  name: string; /** Empty when no day was found. */ date: string; time?: string; yearly?: true; /** `yearly` was not said: birthdays and anniversaries are. */ usual?: true; weekdays?: true; /** It comes round every week or month. */ every?: "week" | "month"; /** It is a day to count up from. */ up?: true;
  /** The other day it may have meant, when the line did not say the year. */ other?: string;
}

const MONTH = `(${MONTHS.map((m) => `${m.slice(0, 3)}(?:${m.slice(3)})?`).join("|").replace("sep(?:tember)?", "sept?(?:ember)?")}|sept)\\.?`;
const WEEKDAY = `(${WEEKDAYS.map((d) => d.slice(0, 3)).join("|")})(?:s|nes|rs|ur|r)?(?:day)?`;
const DAY_NO = "(\\d{1,2})(?:st|nd|rd|th)?";
const re = (s: string) => new RegExp(`(?<![\\p{L}\\d])(?:${s})(?![\\p{L}\\d])`, "iu");

const ISO = re("(\\d{4})-(\\d{1,2})-(\\d{1,2})");
const DAY_MONTH = re(`${DAY_NO}(?:\\s+of)?\\s+${MONTH}(?:,?\\s+(\\d{4}))?`);
const MONTH_DAY = re(`${MONTH}\\s+${DAY_NO}(?:,?\\s+(\\d{4}))?`);
const TO = "\\s*(?:-|–|—|to|until|till)\\s*", YEAR = "(?:,?\\s+(\\d{4}))?";
/** "9 to 13 January", "Jan 9-13", "20 Dec to 4 Jan": days from one to another. */
const DAYS_MONTH = re(`${DAY_NO}${TO}${DAY_NO}(?:\\s+of)?\\s+${MONTH}${YEAR}`);
// "14 March 9-11 am" and "May 5 to 9 pm" end in hours.
const MONTH_DAYS = re(`(?<!\\d(?:st|nd|rd|th)?(?:\\s+of)?\\s+)${MONTH}\\s+${DAY_NO}${TO}${DAY_NO}(?!\\s*(?:[:.]\\d|[ap]\\.?m\\b))${YEAR}`);
const DAYS_APART = re(`${DAY_NO}(?:\\s+of)?\\s+${MONTH}${YEAR}${TO}${DAY_NO}(?:\\s+of)?\\s+${MONTH}${YEAR}`);
const MONTHS_APART = re(`${MONTH}\\s+${DAY_NO}${YEAR}${TO}${MONTH}\\s+${DAY_NO}${YEAR}`);
/** "25/12" is one day in every country. "24/7" is none. */
const SLASHED_SHORT = re("(?<!\\d[/.])(?!24/7)(\\d{1,2})/(\\d{1,2})(?![/.]\\d)");
/** "14.3.", with a full stop after the month too, is the day first wherever it is written. Before other words it is a heading: "1.2. Prices". */
const DOTTED = re("(?<!\\d\\.)(\\d{1,2})\\.\\s?(\\d{1,2})\\.(?=\\s*(?:$|,|at\\b|\\d{1,2}:\\d\\d))");
const THE_DAY = re("on\\s+the\\s+(\\d{1,2})(?:st|nd|rd|th)|the\\s+(\\d{1,2})(?:st|nd|rd|th)$");
const LEFT = /^(\d{1,4}|a|an|one)\s+(day|week|month|year)s?\s+(?:until|till)\s+/i;
/** A weekday said beside its date: "Fri 8 Jan". In "Good Friday 26 March" it is the name. */
const BESIDE = new RegExp(`(?<!\\b(?:good|black|cyber|easter|super|ash|shrove|palm|holy|maundy|whit|giving)\\s)(?<![\\p{L}\\d])(?:(?:on|next|this)\\s+)?${WEEKDAY.replace("(", "(?:")}[\\s,]*(?=\u0001)|(?<=\u0001)[\\s,]*${WEEKDAY.replace("(", "(?:")}(?![\\p{L}\\d])`, "iu");
/** Days that are the same every year, when the whole line is their name. */
const KNOWN: readonly [RegExp, number, number][] = [
  [/^christmas(?: day)?$/i, 12, 25], [/^christmas eve$/i, 12, 24], [/^(?:new year['’]?s eve(?: party)?|nye(?: party)?)$/i, 12, 31], [/^new year(?:['’]?s(?: day)?)?$/i, 1, 1], [/^valentine['’]?s(?: day)?$/i, 2, 14], [/^hallowe['’]?en$/i, 10, 31],
];
const SLASHED = re("(?<!\\d[/.])(\\d{1,2})[/.](\\d{1,2})[/.](\\d{4}|\\d\\d)(?![/.]\\d)");
const IN = re("in\\s+(\\d{1,4}|a|an|one)\\s+(day|week|month|year)s?(?:['’]?\\s+time)?");
const AGO = re("(\\d{1,4}|a|an|one)\\s+(day|week|month|year)s?\\s+ago");
const NEAR = re("(today|tonight|tomorrow|yesterday)");
const NEXT_WEEKDAY = re(`(?:(?:on|next|this)\\s+)?${WEEKDAY}`);
const TIME_12 = re("(?:at\\s+)?(\\d{1,2})(?:[:.](\\d{2}))?\\s*([ap])\\.?m\\.?");
/** "9 - 11 am", "1:30 to 3pm": it counts to where that starts. */
const HOURS = re("(?:at\\s+|from\\s+)?(\\d{1,2})(?:[:.](\\d{2}))?\\s*(?:([ap])\\.?m\\.?)?\\s*(?:-|–|—|to|until|till)\\s*(\\d{1,2})(?:[:.](\\d{2}))?(?:\\s*([ap])\\.?m\\.?)?");
const TIME_24 = re("(?:at\\s+)?(\\d{1,2}):(\\d{2})");
/** "at 17.30", "at 17h", "at 9h15": only after its "at", for "17.30" alone may be a price or a room. */
const TIME_AT = re("at\\s+(\\d{1,2})(?:\\.(\\d{2})|\\s?h\\s?(\\d{2})?)");
const NOON = re("(?:at\\s+)?(noon|midday)");
const YEARLY = re("every year|each year|yearly|annually|once a year");
const WEEKLY = re("every week|each week|weekly|once a week"), MONTHLY = re("every month|each month|monthly|once a month");
/** "every Friday" is every week, and "every 5th" every month: the day itself stays to be read. */
const EACH_WEEKDAY = new RegExp(`(?<![\\p{L}\\d])(?:every|each)\\s+(?=${WEEKDAY}(?![\\p{L}\\d]))`, "iu"), EACH_DAY = /(?<![\p{L}\d])(?:on )?(?:every|each)\s+(?=\d{1,2}(?:st|nd|rd|th)(?![\p{L}\d]))/iu;
const WORKING = re("(?:in\\s+)?(?:working days|work days|workdays|weekdays)(?:\\s+only)?|only (?:working days|weekdays)");
const SINCE = re("days since|since");
/** A name that begins like this tells of something that happened, so a day without its year is the last one. */
const HAPPENED = /^(?:i |we )?(?:stopped|quit|started|moved|joined|left|began|gave|bought|met|got|born|became|adopted|finished|last|married|retired|arrived|opened|launched|lost|became|signed|passed)\b/i;

/** "Mum's birthday", "Anniversary of the shop": they come round by what they are. "60th birthday" and "birthday party" come once. */
const COMES_ROUND = /(?:\b(?:birthday|b-?day|anniversary)|^(?:birthday|b-?day|anniversary) of .+)$/i, ONCE = /\b\d+(?:st|nd|rd|th)\b/i;

const monthNo = (s: string): number => MONTHS.findIndex((m) => m.slice(0, 3).toLowerCase() === s.slice(0, 3).toLowerCase()) + 1;
const step = (today: string, n: number, unit: string): string => {
  const u = unit.toLowerCase();
  return u === "day" ? addDays(today, n) : u === "week" ? addDays(today, n * 7) : addMonths(today, u === "month" ? n : n * 12);
};
/** The start of a stretch of hours. One "am" or "pm" at its end is meant for both, unless the start would then come after the end. */
function startOf([, h, m, a, h2, m2, b]: readonly (string | undefined)[]): string {
  const half = (x?: string) => x?.toLowerCase(), at = (hour: number, min: string | undefined, x?: string) => `${pad(x ? (hour % 12) + (x === "p" ? 12 : 0) : hour)}:${min ?? "00"}`;
  if (!(a || b || (m && m2))) return "";
  const [from, to] = [Number(h), Number(h2)];
  if ((a && (from < 1 || from > 12)) || (b && (to < 1 || to > 12))) return "";
  if (a || !b || from < 1 || from > 12) return at(from, m, half(a));
  const same = at(from, m, half(b));
  return same < at(to, m2, half(b)) ? same : at(from, m, half(b) === "a" ? "p" : "a");
}
const pad = (n: number): string => String(n).padStart(2, "0");
const amount = (s: string): number => (/^\d/.test(s) ? Number(s) : 1);

/** "27" as a year: one to come within twenty years, or else the last century's, as a birthday "14/3/58" is. */
const fullYear = (y: string, now: number): string => (y.length > 2 ? y : String(Number(y) + (2000 + Number(y) <= now + 20 ? 2000 : 1900)));

/** The first 29 February from the year of `today`, forwards or back. */
function leapDay(today: string, way: 1 | -1): string {
  const fits = (day: string) => isDay(day) && (way > 0 ? day >= today : day <= today);
  let year = parts(today)[0];
  while (!fits(dayOf(year, 2, 29))) year += way;
  return dayOf(year, 2, 29);
}

export function readLine(line: string, today: string): Read | null {
  let text = line.replace(/\s+/g, " ").trim();
  if (!text) return null;
  const take = (what: RegExp): RegExpExecArray | null => {
    const m = what.exec(text);
    if (m) text = `${text.slice(0, m.index)} , ${text.slice(m.index + m[0].length)}`;
    return m;
  };
  // "5 Jan 28": two figures that end the line are its year when they can be one to come.
  const now = parts(today)[0], short = /(?:^|\s)(?:\d{1,2}(?:st|nd|rd|th)?\s+\p{L}{3,9}\.?|\p{L}{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?),?\s+['’]?(\d\d)$/iu.exec(text), year = 2000 + Number(short?.[1]);
  if (short && (DAY_MONTH.test(short[0]) || MONTH_DAY.test(short[0])) && year >= now && year <= now + 20) text = `${text.slice(0, -2).replace(/['’]$/, "")}${year}`;
  let yearly = !!take(YEARLY);
  let every: Read["every"] = yearly ? undefined : take(WEEKLY) ? "week" : take(MONTHLY) ? "month" : undefined;
  if (!yearly && !every) {
    if (EACH_WEEKDAY.test(text)) { text = text.replace(EACH_WEEKDAY, ""); every = "week"; }
    else if (EACH_DAY.test(text) && !DAY_MONTH.test(text)) { text = text.replace(EACH_DAY, "on the "); every = "month"; }
  }
  const weekdays = !!take(WORKING);
  let date = "", open = false, time = "", begun = "";
  /** The year was said. */
  let dated = false;
  /** A day and month, with the year when it was said. Empty when there is no such day, and the words stay where they were typed. */
  const at = (y: string | undefined, month: number, d: string | undefined): string => {
    const day = dayOf(y ? Number(y) : 2000, month, Number(d));
    if (!isDay(day)) return "";
    if (y) { dated = true; return day; }
    open = true;
    // 29 February is the next one there is. Every year it is kept as the last one, so that it is not the 28th for good.
    return day.endsWith("02-29") ? leapDay(today, yearly ? -1 : 1) : nextYearly(day, today);
  };
  /** The first of several days. Once they have begun, the last one is still to come. */
  const stretch = (d1: string | undefined, m1: number, y1: string | undefined, d2: string | undefined, m2: number, y2: string | undefined): string => {
    const from = at(y1 ?? (y2 && String(Number(y2) - (m1 > m2 ? 1 : 0))), m1, d1), fixed = !open;
    if (!from || !isDay(dayOf(2000, m2, Number(d2)))) return "";
    // The end follows its own start: the one before, too, when that is the one that began.
    const endOf = (start: string) => nextYearly(dayOf(2000, m2, Number(d2)), start), last = fixed ? from : dayInYear(from, parts(from)[0] - 1);
    if (last < today && endOf(last) >= today) { begun = last; open = false; return endOf(last); }
    return from;
  };
  const tries: [RegExp, (m: RegExpExecArray) => string][] = [
    [ISO, (m) => at(m[1], Number(m[2]), m[3])],
    [DAYS_APART, (m) => stretch(m[1], monthNo(m[2] ?? ""), m[3], m[4], monthNo(m[5] ?? ""), m[6])],
    [MONTHS_APART, (m) => stretch(m[2], monthNo(m[1] ?? ""), m[3], m[5], monthNo(m[4] ?? ""), m[6])],
    [DAYS_MONTH, (m) => (Number(m[1]) < Number(m[2]) ? stretch(m[1], monthNo(m[3] ?? ""), m[4], m[2], monthNo(m[3] ?? ""), m[4]) : "")],
    [MONTH_DAYS, (m) => (Number(m[2]) < Number(m[3]) ? stretch(m[2], monthNo(m[1] ?? ""), m[4], m[3], monthNo(m[1] ?? ""), m[4]) : "")],
    [DAY_MONTH, (m) => at(m[3], monthNo(m[2] ?? ""), m[1])],
    [MONTH_DAY, (m) => at(m[3], monthNo(m[1] ?? ""), m[2])],
    // 3/4/2027 is two different days in two countries, so only one that can be read one way counts.
    [SLASHED, (m) => { const a = Number(m[1]), b = Number(m[2]), y = fullYear(m[3] ?? "", now); /* "2.2.30" may be a chapter. */ if (m[3]?.length === 2 && a <= 12 && m[0].includes(".")) return ""; return a > 12 || a === b ? at(y, b, m[1]) : b > 12 ? at(y, a, m[2]) : ""; }],
    [SLASHED_SHORT, (m) => { const a = Number(m[1]), b = Number(m[2]); return a > 12 || a === b ? at(undefined, b, m[1]) : b > 12 ? at(undefined, a, m[2]) : ""; }],
    [LEFT, (m) => step(today, amount(m[1] ?? ""), m[2] ?? "")],
    [IN, (m) => step(today, amount(m[1] ?? ""), m[2] ?? "")],
    [AGO, (m) => step(today, -amount(m[1] ?? ""), m[2] ?? "")],
    [NEAR, (m) => addDays(today, { today: 0, tonight: 0, tomorrow: 1, yesterday: -1 }[(m[1] ?? "").toLowerCase()] ?? 0)],
    [THE_DAY, (m) => { const d = Number(m[1] ?? m[2]), [y, mo, now] = parts(today); for (let i = d < now ? 1 : 0; d && i < 4; i++) { const day = addMonths(dayOf(y, mo, 1), i).slice(0, 8) + pad(d); if (isDay(day)) return day; } return ""; }],
    [NEXT_WEEKDAY, (m) => addDays(today, (WEEKDAYS.findIndex((d) => d.slice(0, 3).toLowerCase() === (m[1] ?? "").toLowerCase()) - weekdayOf(today) + 7) % 7 || 7)],
    [DOTTED, (m) => at(undefined, Number(m[2]), m[1])],
  ];
  for (const [what, day] of tries) {
    const m = what.exec(text);
    date = m ? day(m) : "";
    if (!date) continue;
    text = `${text.slice(0, m?.index)}\u0001${text.slice((m?.index ?? 0) + (m?.[0].length ?? 0))}`.replace(BESIDE, "").replace("\u0001", " , ");
    break;
  }
  const twelve = TIME_12.exec(text), hour = Number(twelve?.[1]), full = TIME_24.exec(text), at24 = `${(full?.[1] ?? "").padStart(2, "0")}:${full?.[2] ?? ""}`, at12 = `${String((hour % 12) + (twelve?.[3]?.toLowerCase() === "p" ? 12 : 0)).padStart(2, "0")}:${twelve?.[2] ?? "00"}`;
  const first = startOf(HOURS.exec(text) ?? []);
  if (isTime(first)) { time = first; take(HOURS); }
  else if (hour >= 1 && hour <= 12 && isTime(at12)) { time = at12; take(TIME_12); }
  else if (isTime(at24)) { time = at24; take(TIME_24); }
  else if (take(NOON)) time = "12:00";
  else { const m = TIME_AT.exec(text), said = `${(m?.[1] ?? "").padStart(2, "0")}:${m?.[2] ?? m?.[3] ?? "00"}`; if (m && isTime(said)) { time = said; take(TIME_AT); } }
  const since = !!take(SINCE);
  const name = tidy(text);
  // "Christmas 2027" is the one of that year, and keeps it in its name.
  const [, day = name, ofYear] = /^(.*\S)\s+(20\d\d|21\d\d)$/.exec(name) ?? [], known = date ? undefined : KNOWN.find(([what]) => what.test(day));
  if (known) date = ofYear ? dayOf(Number(ofYear), known[1], known[2]) : nextYearly(dayOf(2000, known[1], known[2]), today);
  // A year to come that was said means that one alone.
  const usual = !yearly && !every && !!date && !(dated && date >= today) && COMES_ROUND.test(name) && !ONCE.test(name);
  yearly ||= usual;
  // Known only now that it comes every year: its 29 February is the last one, as above.
  if (usual && open && date.endsWith("-02-29")) date = leapDay(today, -1);
  let other: string | undefined = begun && !yearly && !every ? begun : undefined;
  if (date && open && !yearly && !every) {
    const year = parts(date)[0], before = date === today ? date : date.endsWith("02-29") ? leapDay(today, -1) : dayInYear(date, year - 1);
    if (since || HAPPENED.test(name)) { other = date; date = before; } else other = before;
    if (other === date) other = undefined;
  }
  const up = !yearly && !every && !!date && (since || date < today || (date === today && HAPPENED.test(name)));
  return { name, date, ...(time ? { time } : {}), ...(yearly ? { yearly } : {}), ...(usual ? { usual } : {}), ...(weekdays ? { weekdays } : {}), ...(every ? { every } : {}), ...(up ? { up } : {}), ...(other ? { other } : {}) };
}

/** What is left once the day is out: without the small words that led to it. */
function tidy(text: string): string {
  let s = text.replace(/^(?:how long|how many days|days)?\s*(?:until|till|to go until)\s+/i, "").replace(/(?:\s*,\s*)+/g, ", ").replace(/^[\s,:;–—-]+/, "");
  for (let was = ""; was !== s;) { was = s; s = s.replace(/[\s,:;–—-]+$/, "").replace(/\s+(?:on|at|is|in|by|from|the|and|for|,)$/i, ""); }
  return s.replace(/\s+(?:on|at|is|in|the),/gi, ",").replace(/ ,/g, ",").trim();
}
