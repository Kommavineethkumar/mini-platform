// A repeating invoice: what it says, how often it comes and where it has got to. Its days are counted from the first one, so the
// 31st stays the 31st in every month that has one. Pure: making the drafts is in repeatStore.ts.
import { isCurrency } from "@mini/types/currencies";
import { addDays, daysBetween, isDay, longDay, shortDay, yearOf } from "./days";
import { DUE_DAYS_MAX, dueAfter, type Invoice, isObj, listOf, monthEndIn, type Party, readInvoice, WHAT_MAX, TEXT_MAX } from "./invoice";
import type { Discount, Line, Tax } from "./sums";

export const EVERY_MAX = 12;
export const AFTER_MAX = 999;
/** So many missed dates of one repeating invoice become drafts by themselves. Above it the person is asked first. */
export const CATCH_UP = 6;

export type Unit = "week" | "month" | "quarter" | "year";
export const UNITS: readonly Unit[] = ["week", "month", "quarter", "year"];
/** Which time the words are about: the one that begins on the day of the invoice, or the one that ends the day before. */
export type Period = "begins" | "before";
export interface Rhythm { every: number; unit: Unit; /** The day all others are counted from. */ first: string; /** Of the month, 1 to 31: the last day where a month is shorter. */ day: number }
/** What each invoice starts with. */
export interface Template { client: Party; currency: string; lines: Line[]; discount?: Discount; taxes: Tax[]; inclusive: boolean; note: string }
export interface Made { on: string; id: string }

export interface Repeat extends Rhythm {
  v: 1;
  id: string;
  template: Template;
  /** Which date comes next: 0 is the first. */
  at: number;
  endOn?: string;
  endAfter?: number;
  dueDays: number;
  /** In place of the days. */
  dueEndOfNextMonth?: true;
  period: Period;
  paused?: true;
  /** The day the person ended it. */
  ended?: string;
  /** Every date that became an invoice, the oldest first. A date in it is never made again, whatever became of the invoice. */
  made: Made[];
  /** Goes up with every change, as an invoice's does. */
  rev: number;
}
export type RepeatState = "active" | "paused" | "ended";

// ------------------------------------------------------------------ dates

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");
const daysIn = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();
const MONTHS_IN: Record<Exclude<Unit, "week">, number> = { month: 1, quarter: 3, year: 12 };
export const dayIn = (day: string): number => Number(day.slice(8));
export const isLastDay = (day: string): boolean => dayIn(addDays(day, 1)) === 1;

/** `day` moved by whole months, on `on` of that month or its last day. */
function addMonths(day: string, by: number, on: number): string {
  const count = yearOf(day) * 12 + Number(day.slice(5, 7)) - 1 + by, year = Math.floor(count / 12), month = count - year * 12 + 1;
  return `${pad(year, 4)}-${pad(month)}-${pad(Math.min(on, daysIn(year, month)))}`;
}
/** The date that is `n` steps after the first, or null once the calendar here ends. */
export function dateAt(r: Rhythm, n: number): string | null {
  const day = r.unit === "week" ? addDays(r.first, 7 * r.every * n) : n === 0 ? r.first : addMonths(r.first, MONTHS_IN[r.unit] * r.every * n, r.day);
  return isDay(day) ? day : null;
}

const over = (r: Repeat, day: string | null): boolean => !day || (!!r.endOn && day > r.endOn) || (!!r.endAfter && r.made.length >= r.endAfter);
/** The next date, whether or not it is paused. Null when none is left. */
export function nextOf(r: Repeat): string | null { const day = r.ended ? null : dateAt(r, r.at); return over(r, day) ? null : day; }
export const stateOfRepeat = (r: Repeat): RepeatState => (nextOf(r) === null ? "ended" : r.paused ? "paused" : "active");

/** On to a date that has not become an invoice yet. */
export function settled(r: Repeat): Repeat {
  const made = new Set(r.made.map((m) => m.on));
  let at = r.at;
  for (let d = dateAt(r, at); d && made.has(d); d = dateAt(r, at)) at++;
  return at === r.at ? r : { ...r, at };
}
/** Past the next date without making it. */
export const skipped = (r: Repeat): Repeat => settled({ ...r, at: r.at + 1 });
/** On to the first date from `day` on: those before it are not made. */
export function from(r: Repeat, day: string): Repeat {
  let at = r.at;
  for (let d = dateAt(r, at); d && d < day; d = dateAt(r, at)) at++;
  return settled({ ...r, at });
}

/** The next dates from here on, at most `most`. */
export function coming(r: Repeat, most: number): string[] {
  const out: string[] = [];
  const left = r.endAfter ? Math.min(most, r.endAfter - r.made.length) : most;
  for (let now = settled(r); out.length < left; now = skipped(now)) { const d = nextOf(now); if (!d) break; out.push(d); }
  return out;
}
/** The dates up to today that wait to become invoices. None while it is paused. */
export function dueNow(r: Repeat, today: string): string[] {
  if (r.paused) return [];
  const out: string[] = [];
  for (let now = settled(r); !r.endAfter || out.length < r.endAfter - r.made.length; now = skipped(now)) { const d = nextOf(now); if (!d || d > today) break; out.push(d); }
  return out;
}

// ------------------------------------------------------------------ words

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const weekday = (day: string): string => WEEKDAYS[((daysBetween("1970-01-04", day) % 7) + 7) % 7] ?? "";
export const nth = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

/** "Monthly on the 1st", "Every 2 weeks on Monday", "Every quarter on the last day", "Every year on 5 March" */
export function rhythmText(r: Rhythm): string {
  const many = r.every > 1, often = many ? `Every ${r.every} ${r.unit}s` : { week: "Weekly", month: "Monthly", quarter: "Every quarter", year: "Every year" }[r.unit];
  if (r.unit === "week") return `${often} on ${weekday(r.first)}`;
  if (r.unit === "year") return `${often} on ${r.day > dayIn(r.first) ? `the last day of ${MONTHS[Number(r.first.slice(5, 7)) - 1]}` : longDay(r.first).replace(/,? \d{4}$/, "")}`;
  return `${often} on the ${r.day === 31 ? "last day" : nth(r.day)}`;
}
export const timesWord = (n: number): string => `${n} invoice${n === 1 ? "" : "s"}`;
export function endText(r: Pick<Repeat, "endOn" | "endAfter">, today: string): string {
  return r.endOn ? `until ${shortDay(r.endOn, today)}` : r.endAfter ? `${timesWord(r.endAfter)} in all` : "";
}

/** The first and the last day that the words of the invoice of `on` are about. */
export function periodOf(r: Pick<Repeat, "every" | "unit" | "day" | "period">, on: string): { start: string; end: string } {
  const step = (by: number): string => (r.unit === "week" ? addDays(on, 7 * r.every * by) : addMonths(on, MONTHS_IN[r.unit] * r.every * by, r.day));
  return r.period === "before" ? { start: step(-1), end: addDays(on, -1) } : { start: on, end: addDays(step(1), -1) };
}

export const WORDS = ["month", "year", "quarter", "dates"] as const;
export type Word = (typeof WORDS)[number];
const WORD = /\{\s*(month|year|quarter|dates)\s*\}/gi;
export const hasWords = (text: string): boolean => text.search(WORD) >= 0;
export function wordFor(word: Word, p: { start: string; end: string }): string {
  const month = Number(p.start.slice(5, 7));
  return word === "month" ? MONTHS[month - 1] ?? "" : word === "year" ? p.start.slice(0, 4) : word === "quarter" ? `Q${Math.ceil(month / 3)}` : `${shortDay(p.start, "")} to ${shortDay(p.end, "")}`;
}
/** "Rent for {month} {year}" as it reads on the invoice of `on`: "Rent for December 2026". Any other braces stay as they were typed. */
export function filled(text: string, r: Pick<Repeat, "every" | "unit" | "day" | "period">, on: string): string {
  if (!hasWords(text)) return text;
  const p = periodOf(r, on);
  return text.replace(WORD, (_all, word: string) => wordFor(word.toLowerCase() as Word, p));
}

const MONTH_NAMES = new RegExp(`\\b(${MONTHS.join("|")})\\b(\\s+(20\\d\\d))?`, "g");
/** The months and quarters written in `text` that are the one of `p`, as words that follow the date: "Rent December 2026" is "Rent {month} {year}". Where `p` is a year or more, a year that stands by itself is too: "Hosting 2026" is "Hosting {year}", and "2026-27" stays. */
export function following(text: string, p: { start: string; end: string }): string {
  const month = wordFor("month", p), year = wordFor("year", p), quarter = wordFor("quarter", p), dates = wordFor("dates", p);
  return text.split(dates).join("{dates}")
    .replace(MONTH_NAMES, (all, name: string, after: string | undefined, its: string | undefined) => (name !== month || (its && its !== year) ? all : after ? "{month} {year}" : "{month}"))
    .replace(new RegExp(`\\b${quarter}(\\s+)${year}\\b`, "g"), "{quarter}$1{year}")
    .replace(daysBetween(p.start, p.end) >= 364 ? new RegExp(`(?<![\\w.,/–-]|\\d\\s[/–-]\\s)${year}(?![\\w/–-]|[.,]\\d|\\s[/–-]\\s\\d)`, "g") : /(?!)/, "{year}");
}
/** Which time the texts of an invoice of `on` are about, if they name one: a rent in advance, or the work of the month before. */
export function periodIn(texts: readonly string[], r: Pick<Repeat, "every" | "unit" | "day">, on: string): Period | null {
  return (["begins", "before"] as const).find((period) => texts.some((t) => following(t, periodOf({ ...r, period }, on)) !== t)) ?? null;
}

/** What stands on the invoice of `on`. */
export function contentOn(r: Repeat, on: string): Template & { date: string; due: string } {
  const t = r.template;
  return { ...t, lines: t.lines.map((l) => ({ ...l, what: filled(l.what, r, on).slice(0, WHAT_MAX) })), note: filled(t.note, r, on).slice(0, TEXT_MAX), date: on, due: dueAfter(on, r) };
}
/** The template an edited invoice of `on` gives: what still reads as the old words did stays the words that follow the date. */
export function templateFrom(inv: Pick<Invoice, keyof Template>, r: Repeat, on: string): Template {
  const was = r.template, moving = [...was.lines.map((l) => l.what), was.note].some(hasWords), p = periodOf(r, on);
  const back = (text: string, old: string | undefined): string => (old !== undefined && filled(old, r, on) === text ? old : moving ? following(text, p) : text);
  return {
    client: inv.client, currency: inv.currency, lines: inv.lines.map((l, i) => ({ ...l, what: back(l.what, (was.lines.find((x) => filled(x.what, r, on) === l.what) ?? was.lines[i])?.what) })),
    ...(inv.discount ? { discount: inv.discount } : {}), taxes: inv.taxes, inclusive: inv.inclusive, note: back(inv.note, was.note),
  };
}

// ------------------------------------------------------------------ reading what is stored

const count = (v: unknown, least: number, most: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= least && v <= most;

/** A stored one, or null for something that is none, or that a later version wrote. Nothing is made from a guess. */
export function readRepeat(v: unknown): Repeat | null {
  if (!isObj(v) || v.v !== 1 || typeof v.id !== "string" || !v.id || !isDay(v.first) || !count(v.every, 1, EVERY_MAX) || !UNITS.includes(v.unit as Unit) || !count(v.at, 0, 1e6) || !count(v.day, 1, 31)) return null;
  const t = v.template;
  if (!isObj(t) || !isCurrency(t.currency) || !Array.isArray(t.lines) || !Array.isArray(v.made)) return null;
  // An end that cannot be read is not the same as none: it would go on for ever.
  if ((v.endOn !== undefined && v.endOn !== null && !isDay(v.endOn)) || (v.endAfter !== undefined && v.endAfter !== null && !count(v.endAfter, 1, AFTER_MAX))) return null;
  const made = listOf(v.made).flatMap((m) => (isDay(m.on) ? [{ on: m.on, id: typeof m.id === "string" ? m.id : "" }] : []));
  if (made.length !== v.made.length) return null;
  const inv = readInvoice({ ...t, id: "t", number: "t", date: v.first });
  const taxesRead = listOf(t.lines).every((l, i) => l.taxes === undefined || (Array.isArray(l.taxes) && l.taxes.length === inv?.lines[i]?.taxes?.length));
  if (!inv || !taxesRead || (Array.isArray(t.taxes) && t.taxes.length !== inv.taxes.length)) return null;
  const { client, currency, lines, discount, taxes, inclusive, note } = inv;
  return {
    v: 1, id: v.id, every: v.every, unit: v.unit as Unit, first: v.first, day: v.day, at: v.at, template: { client, currency, lines, ...(discount ? { discount } : {}), taxes, inclusive, note },
    ...(isDay(v.endOn) ? { endOn: v.endOn } : {}), ...(count(v.endAfter, 1, AFTER_MAX) ? { endAfter: v.endAfter } : {}), dueDays: count(v.dueDays, 0, DUE_DAYS_MAX) ? v.dueDays : 14, ...monthEndIn(v), period: v.period === "before" ? "before" : "begins",
    ...(v.paused === true ? { paused: true as const } : {}), ...(isDay(v.ended) ? { ended: v.ended } : {}), made, rev: typeof v.rev === "number" ? v.rev : 0,
  };
}
