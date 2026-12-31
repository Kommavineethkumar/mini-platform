// A chore from one line of plain typing: "Water the plants every 3 days, last done Monday". What is not said takes the plain
// default the form has: every month, and nobody knows when it was last done. A chore of the ideas brings its own rhythm, place
// and months. The words it knows are English; anything else stays in the name. Pure.
import { NAME_MAX, newChore, parseRhythm, rowOf } from "./core";
import { dayWords, readDayWords } from "./fixed";
import { addDays, addMonths, capital, daysBetween, isDay, MONTHS, type Unit } from "./days";
import { IDEAS } from "./ideas";

export interface ReadChore { name: string; rhythm: string; place?: string; months?: number[]; lastDone?: string }

const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };
const N = `(\\d{1,3}|${Object.keys(NUMBERS).join("|")})`;
const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const MONTH = MONTHS.map((m) => m.slice(0, 3).toLowerCase()).join("|");
const DAY_WORD = "(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?";
const UNIT: Record<string, Unit> = { day: "day", morning: "day", evening: "day", night: "day", week: "week", month: "month", year: "year" };

const LAST = /[\s,;:.–-]+(?:i\s+)?(?:last\s+(?:done|did(?:\s+it)?|time)|done|last)[\s:]+(?:on\s+|was\s+)?([^,;]+)$/i;
/** The day it keeps, after how often: "on Monday", "on the 15th", "on the last day". */
const ON = `(?:\\s+on\\s+((?:the\\s+)?(?:${DAY_WORD}s?|\\d{1,2}(?:st|nd|rd|th)?|last\\s+day)))?`;
const EVERY = new RegExp(`[\\s,;]+every\\s+(?:${N}\\s+|(other|second|2nd)\\s+)?(day|morning|evening|night|week|month|year)s?${ON}\\s*$`, "i");
const EVERY_WEEKDAY = new RegExp(`[\\s,;]+(?:every\\s+(?:(other|second|2nd)\\s+)?(${DAY_WORD})|on\\s+(${DAY_WORD})s)\\s*$`, "i");
const OF_MONTH = /[\s,;]+on\s+(the\s+(?:\d{1,2}(?:st|nd|rd|th)|last\s+day))\s+of\s+(?:every|each|the)\s+month\s*$/i;
/** "Pay rent every 31st", "every last day". */
const NTH = /[\s,;]+every\s+(\d{1,2}(?:st|nd|rd|th)|last\s+day)\s*$/i;
const WEEKEND = /[\s,;]+every\s+weekend\s*$/i;
const TIMES = /[\s,;]+(once|twice|(\d|two|three|four)(?:\s+times|\s?x))(?:\s*\/\s*|\s+(?:a|per|each)\s+)(day|week|month|year)\s*$/i;
const WORD = new RegExp(`[\\s,;]+(daily|weekly|biweekly|fortnightly|monthly|quarterly|yearly|annually)${ON}\\s*$`, "i");
const WORDS: Record<string, string> = { daily: "1 day", weekly: "1 week", biweekly: "2 week", fortnightly: "2 week", monthly: "1 month", quarterly: "3 month", yearly: "1 year", annually: "1 year" };
/** "Twice a year" is every 6 months. What has no whole step is the nearest one, and the line says which. */
const DIVIDED: Record<Unit, [number, Unit]> = { day: [1, "day"], week: [7, "day"], month: [30, "day"], year: [12, "month"] };
const WHOLE: Record<string, string> = { "2 month": "2 week", "4 month": "1 week" };

const oneLine = (v: string): string => v.replace(/[\s\p{Cc}]+/gu, " ").trim();
const number = (v: string | undefined): number => (v ? NUMBERS[v.toLowerCase()] ?? Number(v) : 1);

/** The day that "today", "Monday", "2 weeks ago", "last month" or "12 May" was, or undefined. Never one still to come. */
export function readPast(text: string, today: string): string | undefined {
  const s = oneLine(text).toLowerCase().replace(/[.!]+$/, "");
  if (/^\d{4}-/.test(s)) return isDay(s) && s <= today ? s : undefined;
  if (/^(?:today|just now|this morning)$/.test(s)) return today;
  if (/^(?:yesterday|last night)$/.test(s)) return addDays(today, -1);
  const last = /^last (week|month|year)$/.exec(s), ago = new RegExp(`^${N} (day|week|month|year)s? ago$`).exec(s);
  if (last || ago) {
    const n = last ? 1 : number(ago?.[1]), unit = last?.[1] ?? ago?.[2];
    return unit === "day" ? addDays(today, -n) : unit === "week" ? addDays(today, -7 * n) : addMonths(today, unit === "month" ? -n : -12 * n);
  }
  if (new RegExp(`^(?:last )?${DAY_WORD}$`).test(s)) {
    // 1 January 2024 was a Monday. The same weekday as today is the one a week ago: today has a word of its own.
    const want = WEEKDAYS.indexOf(s.replace(/^last /, "").slice(0, 3)), is = ((daysBetween("2024-01-01", today) % 7) + 7) % 7;
    return addDays(today, -(((is - want + 7) % 7) || 7));
  }
  const m = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)? (${MONTH})[a-z]*\\.?(?:,? (\\d{4}))?$`).exec(s) ?? [];
  const w = m[0] ? [] : new RegExp(`^(${MONTH})[a-z]*\\.? (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?$`).exec(s) ?? [];
  const date = m[1] ?? w[2], month = m[2] ?? w[1], year = m[3] ?? w[3];
  if (!date || !month) return undefined;
  const at = (y: number) => `${y}-${String(MONTH.split("|").indexOf(month) + 1).padStart(2, "0")}-${date.padStart(2, "0")}`;
  const now = Number(today.slice(0, 4)), days = year ? [at(Number(year))] : [at(now), at(now - 1)];
  // The last 29 February there was may be up to eight years back.
  if (!year && days.every((d) => !isDay(d) || d > today)) for (let y = now - 2; y >= now - 8; y--) days.push(at(y));
  return days.find((d) => isDay(d) && d <= today);
}

/** What a line says, ready for `chores.add.v1`; null while it holds no name. */
export function readLine(text: string, today: string): ReadChore | null {
  let left = oneLine(text), lastDone: string | undefined, rhythm = "";
  const last = LAST.exec(left);
  if (last?.index) { lastDone = readPast(last[1] ?? "", today); if (lastDone) left = left.slice(0, last.index).trim(); }
  /** With the day it keeps. One that does not go with how often, like a month on Monday, is no rhythm and stays in the name. */
  const kept = (often: string, on: string | undefined): string | null => { const day = on ? readDayWords(on, often.split(" ")[1] as Unit) : null; return !on ? often : day ? `${often} on ${dayWords(day)}` : null; };
  const fits = (m: RegExpExecArray | null, often: (m: RegExpExecArray) => string, on: (m: RegExpExecArray) => string | undefined): [RegExpExecArray, string] | null => { const r = m && kept(often(m), on(m)); return m && r ? [m, r] : null; };
  const every = fits(OF_MONTH.exec(left), () => "1 month", (m) => m[1]) ?? fits(NTH.exec(left), () => "1 month", (m) => m[1]) ?? fits(WEEKEND.exec(left), () => "1 week", () => "Saturday")
    ?? fits(EVERY.exec(left), (m) => `${m[2] ? 2 : number(m[1])} ${UNIT[m[3]?.toLowerCase() ?? ""] ?? "day"}`, (m) => m[4])
    ?? fits(EVERY_WEEKDAY.exec(left), (m) => `${m[1] ? 2 : 1} week`, (m) => m[2] ?? m[3])
    ?? fits(WORD.exec(left), (m) => WORDS[m[1]?.toLowerCase() ?? ""] ?? "1 month", (m) => m[2]);
  const times = every ? null : TIMES.exec(left), hit = every?.[0] ?? times;
  if (hit?.index) {
    if (every) rhythm = every[1];
    else if (times) {
      const n = times[1]?.toLowerCase() === "once" ? 1 : times[1]?.toLowerCase() === "twice" ? 2 : number(times[2]), unit = UNIT[times[3]?.toLowerCase() ?? ""] ?? "week", [whole, step] = DIVIDED[unit];
      rhythm = n <= 1 ? `1 ${unit}` : WHOLE[`${n} ${unit}`] ?? `${Math.max(1, Math.round(whole / n))} ${step}`;
    }
    left = left.slice(0, hit.index).trim();
  }
  const name = left.replace(/[\s,;:.–-]+$/u, "").slice(0, NAME_MAX).trim();
  if (!name) return null;
  const idea = IDEAS.flatMap((g) => g.ideas).find((i) => i.name.toLowerCase() === name.toLowerCase());
  return {
    name: capital(name), rhythm: rhythm || idea?.rhythm || "1 month",
    ...(idea ? { place: idea.place, ...(idea.months ? { months: idea.months } : {}) } : {}), ...(lastDone ? { lastDone } : {}),
  };
}

/** What a name says beside the name itself, for the form: "Water the plants every 3 days, last done Monday". Null when it is only a name. */
export function saidIn(text: string, today: string): { name: string; every?: number; unit?: Unit; onDay?: string; lastDone?: string } | null {
  const read = readLine(text, today);
  if (!read || read.name === capital(oneLine(text).replace(/[\s,;:.–-]+$/u, "").slice(0, NAME_MAX).trim())) return null;
  // The rhythm it falls back to was not said: read without the words about the last time, nothing but the name is left.
  const before = read.lastDone ? oneLine(text).replace(LAST, "") : text, said = capital(oneLine(before).replace(/[\s,;:.–-]+$/u, "")) !== read.name;
  const { every, unit, fixed } = parseRhythm(read.rhythm);
  return { name: read.name, ...(said ? { every, unit, ...(fixed ? { onDay: dayWords(fixed) } : {}) } : {}), ...(read.lastDone ? { lastDone: read.lastDone } : {}) };
}

/** What the chore will say in the list: "Every 3 days · last done 21 Dec · due today". Empty when it cannot be one. */
export function saysOf(c: ReadChore, today: string): string {
  try {
    const row = rowOf(newChore("", c, today), today);
    return [capital(row.rhythm), row.last, row.lastDone || row.due ? row.when : ""].filter(Boolean).join(" · ");
  } catch { return ""; }
}

/** The answers offered to "When did you last do it?", nearer for what is done often. */
export function lastChoices(c: ReadChore, today: string): { label: string; day: string }[] {
  const unit = (() => { try { return parseRhythm(c.rhythm).unit; } catch { return ""; } })(), often = /^day|^week/.test(unit), rare = /^year/.test(unit);
  const some: [string, string][] = often ? [["Yesterday", addDays(today, -1)], ["A week ago", addDays(today, -7)]]
    : rare ? [["A month ago", addMonths(today, -1)], ["Half a year ago", addMonths(today, -6)]] : [["A week ago", addDays(today, -7)], ["A month ago", addMonths(today, -1)]];
  return [{ label: "Today", day: today }, ...some.map(([label, day]) => ({ label, day }))];
}
