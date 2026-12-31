// A bill typed as one line: "Netflix 649 monthly on the 5th", "Rent 900 on the 1st", "Car insurance 480 a year, 3 March". One amount,
// what it is for, how often, and when it is next. What the line does not say is what Bills assumes anyway: every month, and the first
// payment one round from today. The view shows the reading before anything is kept. Pure.
import { sayDate } from "@mini/sdk/days";
import type { BillInput } from "./core";
import { currencyOf } from "@mini/types/currencies";
import { addDays, dayOfMonth, daysBetween, fullDate, isDay, lastDayOf, monthOf, monthsOn, rhythmText, type Unit } from "./days";
import { type Cash, readMoney, toDecimal } from "@mini/sdk/money";

export type LineReading =
  | { ok: true; bill: BillInput & { name: string; amount: number; howOften: string; next: string }; /** The day was typed, not assumed. */ dated: boolean; varies: boolean; often: string }
  | { ok: false; help: string };

interface Rhythm { every: number; unit: Unit; once?: true }
const N = "(\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)", UNIT = "(day|week|month|year)s?";
const NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const NTHS: Record<string, number> = { other: 2, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4, sixth: 6, "6th": 6 };
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
/** Several times in a month or a week is no rhythm that one bill can have, and "bimonthly" may be that or every two months: read as "monthly" the sum would be wrong. */
const SEVERAL = /\b(?:(?:semi|bi)[- ]?monthly|semi[- ]?weekly|(?:twice|thrice|(?:\d{1,2}|two|three|four) times) (?:a|per|each|every) (?:day|week|month|quarter)|(?:thrice|(?:three|four|[3-9]|1\d) times) (?:a|per|each|every) year)\b/;
/** Two of its days: "on the 1st and 15th". */
const TWO_DAYS = /\b(?:on|every) (?:the )?(?:\d{1,2}(?:st|nd|rd|th) (?:and|&) (?:the )?\d{1,2}(?:st|nd|rd|th)|(?:sun|mon|tues|wednes|thurs|fri|satur)days? (?:and|&) (?:sun|mon|tues|wednes|thurs|fri|satur)days?)\b/;
/** Looked through in this order: "every 3 months" before "month". */
const RHYTHMS: readonly [RegExp, (m: RegExpExecArray) => Rhythm][] = [
  [new RegExp(`\\bevery\\s+${N}\\s+${UNIT}\\b`), (m) => ({ every: NUMBERS[m[1] ?? ""] ?? Number(m[1]), unit: m[2] as Unit })],
  [/\bevery (other|second|2nd|third|3rd|fourth|4th|sixth|6th) (day|week|month|year)\b/, (m) => ({ every: NTHS[m[1] ?? ""] ?? 2, unit: m[2] as Unit })],
  // "every other Friday": the day is read after it.
  [new RegExp(`\\bevery (?:other|second|2nd)(?= (?:${WEEKDAYS.join("|")})s?\\b)`), () => ({ every: 2, unit: "week" })],
  [/\b(?:fortnightly|bi-?weekly|every fortnight|a fortnight)\b/, () => ({ every: 2, unit: "week" })],
  [/\b(?:quarterly|every quarter|(?:a|per) quarter)\b/, () => ({ every: 3, unit: "month" })],
  [/\b(?:half[- ]yearly|(?:semi|bi)[- ]?annual(?:ly)?|(?:twice|two times|2 times) (?:a|per|each|every) year)\b/, () => ({ every: 6, unit: "month" })],
  [/\b(?:just once|only once|once|one[- ]time|one[- ]off)\b(?! an? )/, () => ({ every: 1, unit: "year", once: true })],
  [/(?:\b(?:monthly|(?:of )?(?:every|each) month|(?:a|per|once a) month)\b|\/\s?(?:month|mo)\b|\bp\.?m\.?(?=\s|$))/, () => ({ every: 1, unit: "month" })],
  [/(?:\b(?:yearly|annual(?:ly)?|per annum|(?:every|each) year|(?:a|per|once a) year)\b|\/\s?(?:year|yr)\b|\bp\.?a\.?(?=\s|$))/, () => ({ every: 1, unit: "year" })],
  [/(?:\b(?:weekly|(?:every|each) week|(?:a|per|once a) week)\b|\/\s?(?:week|wk)\b)/, () => ({ every: 1, unit: "week" })],
  [/(?:\b(?:daily|(?:every|each) day|(?:a|per|once a) day)\b|\/\s?day\b)/, () => ({ every: 1, unit: "day" })],
];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** "fri" is a day only after "on" or "every". */
const SHORT_DAY = "(sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)";
const MONTH = `(${MONTHS.map((m) => `${m.slice(0, 3)}(?:${m.slice(3)})?`).join("|").replace("sep(?:tember)?", "sep(?:t(?:ember)?)?")})\\.?`;
/** Words that lead to the day, and go with it. */
const LEAD = "(?:(?:,|\\b(?:next|due|paid|starting|starts|from|on|the|by|every))\\s*)*";
const pad = (n: number) => String(n).padStart(2, "0");

/** The next time the day of `date` comes round, today included. */
function forward(date: string, today: string, r: Rhythm, on: number): string {
  const step = r.once ? { every: 1, unit: "year" as const } : r;
  if (step.unit === "day" || step.unit === "week") {
    let d = date;
    while (d < today) d = addDays(d, step.every * (step.unit === "week" ? 7 : 1));
    return d;
  }
  let k = 0;
  while (monthsOn(date, k, on) < today) k += step.every * (step.unit === "year" ? 12 : 1);
  return monthsOn(date, k, on);
}

interface Day { date: string; last?: true; /** The day of the month that was said: February has no 30th, the months after it do. */ on?: number; /** "every Friday" and "in March" say how often too. */ often?: "week" | "year" }
/** Each finds a day in the text and says which one it is; null when there is no such day. */
function days(today: string): [RegExp, (m: RegExpExecArray, r: Rhythm) => Day | null][] {
  const year = Number(today.slice(0, 4));
  const named = (day: string | undefined, month: string | undefined, y: string | undefined, r: Rhythm): Day | null => {
    const m = MONTHS.findIndex((x) => x.startsWith((month ?? "").slice(0, 3))) + 1, at = (of: number) => `${of}-${pad(m)}-${pad(Number(day))}`;
    if (y) return isDay(at(Number(y))) ? { date: at(Number(y)) } : null;
    // Nearer to come than it is past, it is the first payment itself: "from 1 Jan", typed in December. Else the rounds are counted from it.
    const [last, coming] = [[year, year - 1].map(at).find((d) => isDay(d) && d <= today), [year, year + 1].map(at).find((d) => isDay(d) && d >= today)];
    if (coming && (!last || daysBetween(today, coming) <= daysBetween(last, today))) return { date: coming, on: Number(day), ...(Number(day) === 31 ? { last: true as const } : {}) };
    const date = [year, year + 1, year + 2, year + 3].map(at).find((d) => isDay(d));
    return date ? { date: forward(date, today, r, Number(day)), on: Number(day), ...(Number(day) === 31 ? { last: true as const } : {}) } : null;
  };
  /** A month alone is its first day, or today while it is that month. */
  const month = (name: string | undefined, y: string | undefined, r: Rhythm): Day | null => {
    const m = pad(MONTHS.findIndex((x) => x.startsWith((name ?? "").slice(0, 3))) + 1);
    if (y) return `${y}-${m}` < monthOf(today) ? null : { date: `${y}-${m}` === monthOf(today) ? today : `${y}-${m}-01` };
    return { date: `${year}-${m}` === monthOf(today) ? today : forward(`${year}-${m}-01`, today, r.unit === "year" ? r : { every: 1, unit: "year" }, 1) };
  };
  const weekday = (name: string | undefined, weekly: boolean): Day => {
    const now = new Date(`${today}T00:00:00Z`).getUTCDay();
    return { date: addDays(today, (WEEKDAYS.findIndex((x) => x.startsWith((name ?? "").slice(0, 3))) - now + 7) % 7), ...(weekly ? { often: "week" as const } : {}) };
  };
  return [
    [new RegExp(`${LEAD}\\b(\\d{4}-\\d\\d-\\d\\d)\\b`), (m) => (isDay(m[1]) ? { date: m[1] } : null)],
    [new RegExp(`${LEAD}\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH}(?![a-z])(?:,? (20\\d\\d)\\b)?`), (m, r) => named(m[1], m[2], m[3], r)],
    [new RegExp(`${LEAD}\\b${MONTH} (\\d{1,2})(?:st|nd|rd|th)?\\b(?![.,]\\d)(?:,? (20\\d\\d)\\b)?`), (m, r) => named(m[2], m[1], m[3], r)],
    [/\b(?:on |at )?(?:the )?(?:last day|end)(?: of (?:(?:the|every|each) )?month)?(?=\s|,|$)/, () => ({ date: lastDayOf(monthOf(today)), last: true })],
    [/\b(?:on |at )?(?:the )?(?:first(?: day)?|start|beginning) of (?:(?:the|every|each) )?month\b/, () => ofMonth(1)],
    [/\bon the first\b(?! \p{L})/u, () => ofMonth(1)],
    [new RegExp(`${LEAD}\\b(\\d{1,2})(?:st|nd|rd|th)\\b(?: of (?:the|every|each) month)?`), (m) => ofMonth(Number(m[1]))],
    [/(?:\bon the|\bon|\bdue) (\d{1,2})(?=\s*(?:,|$))/, (m) => ofMonth(Number(m[1]))],
    [new RegExp(`${LEAD}\\b(today|tomorrow)\\b`), (m) => ({ date: m[1] === "today" ? today : addDays(today, 1) })],
    [new RegExp(`\\b(?:next )?in\\s+${N}\\s+${UNIT}\\b`), (m) => {
      const n = NUMBERS[m[1] ?? ""] ?? Number(m[1]), unit = m[2] as Unit;
      return { date: unit === "day" || unit === "week" ? addDays(today, n * (unit === "week" ? 7 : 1)) : monthsOn(today, n * (unit === "year" ? 12 : 1)) };
    }],
    [new RegExp(`(\\bevery )?${LEAD}\\b(${WEEKDAYS.join("|")})(s)?\\b`), (m) => weekday(m[2], /every/.test(m[0]) || !!m[3])],
    [new RegExp(`\\b(on|every|each) ${SHORT_DAY}\\b`), (m) => weekday(m[2], m[1] !== "on")],
    [new RegExp(`\\b(in|every|each) ${MONTH}(?![a-z])(?: (20\\d\\d)\\b)?`), (m, r) => { const d = month(m[2], m[3], r); return d && { ...d, often: "year" as const }; }],
    [new RegExp(`\\b(?:from|starting|starts|due|next)(?: in)? ${MONTH}(?![a-z])(?: (20\\d\\d)\\b)?`), (m, r) => month(m[1], m[2], r)],
    // "600 a year, March"
    [new RegExp(`\\b${MONTH}$`), (m, r) => (r.unit === "year" ? month(m[1], undefined, r) : null)],
  ];
  function ofMonth(on: number): Day | null {
    if (on < 1 || on > 31) return null;
    // The next one there is, whatever the round.
    const date = [0, 1].map((n) => monthsOn(`${monthOf(today)}-01`, n, on)).find((d) => d >= today) ?? today;
    return { date, on, ...(on === 31 ? { last: true as const } : {}) };
  }
}

const cut = (text: string, at: number, length: number): string => `${text.slice(0, at)} ${text.slice(at + length)}`.replace(/\s+/g, " ").trim();
/** The last day it is paid, when the line says one with its day: "until 31 Dec 2027", "ends June 5", "till 2027-12-31". */
const UNTIL = new RegExp(`,? ?\\b(?:until|till|ends|ending)(?: on)? (?:(\\d{4}-\\d\\d-\\d\\d)|(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH}(?![a-z])|${MONTH} (\\d{1,2})(?:st|nd|rd|th)?)(?![\\d.])(?:,? (20\\d\\d)\\b)?`);
/** Without a year, the next time that day comes. */
function untilDay(m: RegExpExecArray, today: string): string | null {
  if (m[1]) return isDay(m[1]) ? m[1] : null;
  const month = MONTHS.findIndex((x) => x.startsWith((m[3] ?? m[4] ?? "").slice(0, 3))) + 1, year = Number(today.slice(0, 4));
  return (m[6] ? [Number(m[6])] : [year, year + 1]).map((y) => `${y}-${pad(month)}-${pad(Number(m[2] ?? m[5]))}`).find((d) => isDay(d) && (!!m[6] || d >= today)) ?? null;
}
/** "for 12 payments", "for 10 months": when it ends, told by how long it runs. What is free or on trial for so long has not ended then. */
const RUNS_FOR = new RegExp(`(?<!\\b(?:free|trial),? ?),? ?\\bfor ${N} (day|week|month|year|time|payment|instal?lment)s?\\b`);
/** The last payment of one that runs for so long from `next` on. */
function lastOf(m: RegExpExecArray, next: string, r: Rhythm, on: number): string {
  const n = NUMBERS[m[1] ?? ""] ?? Number(m[1]), unit = m[2] as string;
  const after = (k: number, u: Unit) => (u === "day" || u === "week" ? addDays(next, k * (u === "week" ? 7 : 1)) : monthsOn(next, k * (u === "year" ? 12 : 1), on)), nth = (k: number) => after(k * r.every, r.unit);
  if (unit !== "day" && unit !== "week" && unit !== "month" && unit !== "year") return nth(n - 1);
  const over = after(n, unit);
  let k = 0;
  while (nth(k + 1) < over) k++;
  return nth(k);
}
/** Every day but the weekend is no round that Bills has. Read as every month it would be wrong without a word. */
const WORK_DAYS = /\b(?:every|each|on) weekdays?\b/;
/** "250 x 12": either of them may be the amount. */
const TIMES_OVER = /(?:^|\s)\S*\d\s[x×]\s?\S*\d/;
/** What an example amount looks like in the currency, for the line to show. */
export const lineExample = (cash: Cash): string => `Music ${currencyOf(cash.code).digits === 0 ? "1200" : cash.code === "INR" || cash.code === "PKR" ? "119" : "11"} monthly on the 5th`;

/** "2 lakh" is not 2, and "1 234,50" is not 1 or 234,50. "Office 365 120.50" may be both, so only what is certain is asked about. */
const IN_WORDS = /\d\s?(?:lakhs?|lacs?|crores?|cr|thousand|million|k)(?![\p{L}\d-])/iu;
const SPACED = /(?<![\d.,])(?:\d{1,3}(?: \d{3})+,\d{1,2}|\d{1,2}(?: \d{3})+\.\d{1,2}|(?<=\p{Sc} ?)\d{1,3}(?: \d{3})+(?:\.\d{1,2})?)(?![\d.,])/u;
/** Days that are none, or none for certain: "31 feb", "jan 2027", "25.12.2026". Their numbers are no amount while there is another one. "Until June 2027" is only said. */
const IN_FIGURES = [/\b\d{1,2}([.-])\d{1,2}\1(?:20)?\d\d\b/, /\b\d{4}-\d\d-\d\d\b/];
const NO_DAY = [new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?(?: of)? ${MONTH}(?![a-z])(?: 20\\d\\d\\b)?`), new RegExp(`(?<!\\b(?:until|till) )\\b${MONTH} (?:20\\d\\d|\\d{1,2}(?:st|nd|rd|th)?)\\b(?![.,]\\d)`)];
/** "for 10 months" and "until June 2027" are no amounts. */
const isCount = (words: readonly string[], i: number): boolean => /^(?:days?|weeks?|months?|years?|times|payments?|instal?lments?)\b/i.test(words[i + 1] ?? "") ||
  (/^20\d\d[.,;]?$/.test(words[i] ?? "") && new RegExp(`^(?:until|till|${MONTH.slice(1, -4)})\\.?$`, "i").test(words[i - 1] ?? ""));

/** The amount: a number with the currency beside it, else one with decimals, else the last one ("Office 365 99"). */
function takeAmount(text: string, cash: Cash): { minor: number; rest: string } | { help: string } {
  const words = text.split(" "), found: { minor: number; from: number; to: number; rank: number }[] = [];
  let help = "", other = "";
  words.forEach((w, i) => {
    if (!/\d/.test(w) || isCount(words, i)) return;
    const near = [[i, i], [i - 1, i], [i, i + 1]] as const;
    for (const [from, to] of near) {
      const piece = words.slice(from, to + 1);
      if (from < 0 || to >= words.length || (from !== to && piece.filter((x) => /\d/.test(x)).length > 1)) continue;
      const said = piece.join(" ").replace(/[,;:]+$/, ""), r = readMoney(said, cash);
      if ("minor" in r) found.push({ minor: r.minor, from, to, rank: (from !== to ? 5 : /[^\d.,']/.test(said) ? 4 : /[.,]\d\d?$/.test(said) ? 2 : 0) + i / words.length });
      else if (/without|decimals|smaller part|above 0|too large/.test(r.help)) help ||= r.help;
      // "€ 500" where amounts are in dollars is not $500.
      if ("help" in r && from !== to && /^Amounts here/.test(r.help)) other = r.help;
    }
  });
  if (other && !found.some((f) => f.rank >= 4)) return { help: other };
  const best = found.sort((a, b) => b.rank - a.rank)[0];
  if (!best) return { help };
  return { minor: best.minor, rest: [...words.slice(0, best.from), ...words.slice(best.to + 1)].join(" ") };
}

/** `line` as a bill, or what is missing from it. */
export function readBillLine(line: string, cash: Cash, today: string): LineReading {
  let text = line.replace(/\s+/g, " ").trim(), low = text.toLowerCase();
  const take = (at: number, length: number) => { text = cut(text, at, length); low = text.toLowerCase(); };
  const typed = low;
  let rhythm: Rhythm | null = null, day: Day | null = null;
  for (const [re, read] of RHYTHMS) {
    const m = re.exec(low);
    if (m) { rhythm = read(m); take(m.index, m[0].length); break; }
  }
  if ([SEVERAL, TWO_DAYS].some((re) => re.test(typed))) return { ok: false, help: `Write a line for each payment, like “${lineExample(cash)}”, or say how often in other words, like “every 2 months”.` };
  if (WORK_DAYS.test(typed)) return { ok: false, help: "Bills cannot leave out weekends. Write “every day”, or what a week comes to and “every week”." };
  if (TIMES_OVER.test(typed)) return { ok: false, help: "Write what one payment is, and how many there are like “for 12 payments”." };
  // "until 31 Dec 2027": taken first, or it would be read as the day of the next payment.
  const end = UNTIL.exec(low), ends = end && untilDay(end, today);
  if (end && ends && /\d/.test(cut(low, end.index, end[0].length))) take(end.index, end[0].length);
  const runs = ends || rhythm?.once ? null : RUNS_FOR.exec(low), taken = runs && Number(NUMBERS[runs[1] ?? ""] ?? runs[1]) > 0 && /\d/.test(cut(low, runs.index, runs[0].length));
  if (runs && taken) take(runs.index, runs[0].length);
  for (const [re, read] of days(today)) {
    const m = re.exec(low), d = m && read(m, rhythm ?? { every: 1, unit: "month" });
    // "3 may" is never the only number of the line: then it is the amount.
    if (m && d && /\d/.test(cut(low, m.index, m[0].length))) {
      // "Rent 900 5 jan 28": the 28 is no amount.
      if (/^,? ['’]?\d\d(?![\d.,%])/.test(low.slice(m.index + m[0].length)) && !/20\d\d$/.test(m[0]) && new RegExp(MONTH).test(m[0]) && /\d/.test(low.slice(0, m.index))) return { ok: false, help: `Write the year in full, like ${sayDate(5, "March", 2027)}.` };
      day = d; take(m.index, m[0].length); break;
    }
  }
  const other = (re: RegExp): boolean => { const m = re.exec(low); return !!m && /\d/.test(cut(low, m.index, m[0].length)); };
  if (/\b\d{1,2}[/]\d{1,2}\b/.test(low) || (!day && IN_FIGURES.some(other))) return { ok: false, help: `Write the day with its month in words, like ${sayDate(5, "March")}.` };
  if (!day && NO_DAY.some(other)) return { ok: false, help: `Write a day that is in the calendar, like ${sayDate(5, "March")}.` };
  const about = /(?:\b(?:about|around|roughly|usually|varies|it varies)\b|~\s?)/.exec(low);
  if (about) take(about.index, about[0].length);
  if (IN_WORDS.test(text)) return { ok: false, help: "Write the whole amount in figures, like 150000." };
  if (SPACED.test(text)) return { ok: false, help: "Write the amount without spaces, like 1234.50." };
  const read = takeAmount(text, cash);
  if ("help" in read) return { ok: false, help: read.help || `Add the amount, like ${lineExample(cash)}.` };
  const name = read.rest.replace(/^[\s,;:.()-]+|[\s,;:(-]+$/g, "").replace(/^(?:for|pay) (?=\S)/i, "").replace(/\s+(?:for|is|costs|at|of|every|on|the|and)$/i, "").replace(/\s+([,;])/g, "$1").trim();
  if (!name) return { ok: false, help: `Say what it is for, like ${lineExample(cash)}.` };
  const r: Rhythm = rhythm ?? { every: 1, unit: day?.often ?? "month" };
  const next = day?.date ?? (r.unit === "day" || r.unit === "week" ? addDays(today, r.every * (r.unit === "week" ? 7 : 1)) : monthsOn(today, r.once ? 0 : r.every * (r.unit === "year" ? 12 : 1)));
  if (r.once && !day) return { ok: false, help: `Say on which day it is due, like ${sayDate(5, "March")}.` };
  if (ends && ends < next) return { ok: false, help: `It ends before its next payment, on ${fullDate(next)}. Write a later end, or the day of the next payment.` };
  // Typed on the 31st with no day in it, it means the 31st too.
  const said = day ? day.on ?? 0 : dayOfMonth(today), short = (r.unit === "month" || r.unit === "year") && !r.once && next === lastDayOf(monthOf(next));
  const last = (day ? !!day.last : said === 31) && short && dayOfMonth(next) < 31, on = !last && short && said > dayOfMonth(next) ? said : undefined;
  const over = ends ?? (runs && taken ? lastOf(runs, next, r, last ? 31 : on ?? dayOfMonth(next)) : null);
  const howOften = r.once ? "once" : `${r.every} ${r.unit}`;
  return {
    ok: true, dated: !!day, varies: !!about && !r.once, often: r.once ? "once" : rhythmText(r.every, r.unit),
    bill: { name: /^\p{Ll}\p{Lu}/u.test(name) ? name : name.charAt(0).toUpperCase() + name.slice(1), amount: toDecimal(read.minor, cash), howOften, next, ...(last ? { lastDayOfMonth: true } : {}), ...(on ? { dayOfMonth: on } : {}), ...(about && !r.once ? { changesEachTime: true } : {}), ...(over && !r.once ? { ends: over } : {}) },
  };
}

/** How the line was understood, after the name and the amount: "every month, next on 5 January 2027". */
export const readingText = (r: Extract<LineReading, { ok: true }>): string => (r.bill.howOften === "once" ? `once, due on ${fullDate(r.bill.next)}` : `${r.often}, next on ${fullDate(r.bill.next)}${r.bill.ends ? `, until ${fullDate(r.bill.ends)}` : ""}`);
