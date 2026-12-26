// When the person is paid, as they said it: on a day of the month, on two days of it, or every so many weeks, and whether a day off
// moves it to the working day before. One record of its own, which nothing asks for: without it, nothing here is shown. Pure.
import { sayDate, WEEKDAYS, weekdayOf, MONTHS } from "@mini/sdk/days";
import { type Cash, toDecimal } from "@mini/sdk/money";
import { parseAmount, problem, unreadable } from "./core";
import { addDays, addMonths, dayOfMonth, daysBetween, isDay, monthOf, monthsOn } from "./days";

export const PAYDAY = "payday";
export const EVERY = ["month", "twice a month", "week", "2 weeks", "4 weeks"] as const;
export type Every = (typeof EVERY)[number];
const WEEKS: Partial<Record<Every, number>> = { week: 1, "2 weeks": 2, "4 weeks": 4 };
export const inWeeks = (every: Every): boolean => every in WEEKS;
/** A month that has no 31st pays on its last day, so this is also how "the last day" is kept. */
export const LAST = 31;
/** Saturday and Sunday, with 1 for Monday to 7 for Sunday. */
const WEEKEND = [6, 7];

export interface Payday {
  every: Every;
  /** Of the month. */
  day?: number; secondDay?: number;
  /** Any day the person is paid, for one that goes by weeks: it counts both ways from there. */
  from?: string;
  /** One that falls on a day off is paid the working day before. */
  before: boolean; weekend: number[];
  /** What is put aside for bills each payday, in the smallest parts of the currency. */
  aside?: number;
}
export interface PaydayInput { every?: Every; day?: number; secondDay?: number; from?: string; workingDayBefore?: boolean; weekend?: number[]; setAside?: number | string | null }
/** The same as it goes out, and as it can be given back. */
export interface PaydaySaid { every: Every; day?: number; secondDay?: number; from?: string; workingDayBefore: boolean; weekend: number[]; setAside?: number }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isDate = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= LAST;
const isWeekend = (v: unknown): v is number[] => Array.isArray(v) && v.length <= 6 && v.every((d) => Number.isInteger(d) && d >= 1 && d <= 7);

// ---------------------------------------------------------------- kept

const OWN = ["v", "every", "day", "secondDay", "from", "before", "weekend", "aside", "scale"];
/** Null when nothing was said. What is there and can not be read is not taken for nothing. */
export function readPayday(v: unknown, cash: Cash): Payday | null {
  if (v === undefined || v === null) return null;
  const bad = () => unreadable("When you are paid");
  if (!isObj(v) || v.v !== 1 || !EVERY.includes(v.every as Every)) throw bad();
  const every = v.every as Every, { day, secondDay, from, weekend, aside, scale } = v;
  if (inWeeks(every) ? !isDay(from) : !isDate(day) || (every === "twice a month" && !isDate(secondDay))) throw bad();
  const kept = typeof aside === "number" && aside > 0 && typeof scale === "number" ? Math.round(aside * 10 ** (cash.scale - scale)) : undefined;
  return {
    every, before: v.before === true, weekend: isWeekend(weekend) ? weekend : WEEKEND, ...(kept ? { aside: kept } : {}),
    ...(inWeeks(every) ? { from: from as string } : { day: day as number, ...(every === "twice a month" ? { secondDay: secondDay as number } : {}) }),
  };
}
/** What a newer version may have added to the record stays in it. */
export function storePayday(was: unknown, { aside, ...p }: Payday, cash: Cash): object {
  const others = isObj(was) ? Object.fromEntries(Object.entries(was).filter(([k]) => !OWN.includes(k))) : {};
  return { ...others, v: 1, ...p, ...(aside ? { aside, scale: cash.scale } : {}) };
}
export const saidPayday = ({ aside, before, ...p }: Payday, cash: Cash): PaydaySaid => ({ ...p, workingDayBefore: before, ...(aside ? { setAside: toDecimal(aside, cash) } : {}) });

/** Changes the fields given and leaves the others. Another rhythm starts with its own days. */
export function changePayday(was: Payday | null, i: PaydayInput, cash: Cash): Payday {
  const every = i.every ?? was?.every;
  if (!every) throw problem("Say how often you are paid: month, twice a month, week, 2 weeks or 4 weeks.");
  if (!EVERY.includes(every)) throw problem("every is month, twice a month, week, 2 weeks or 4 weeks.");
  if (i.weekend !== undefined && !isWeekend(i.weekend)) throw problem("weekend is a list of days off, from 1 for Monday to 7 for Sunday, and not all seven.");
  const same = was?.every === every ? was : null;
  const aside = i.setAside === undefined ? was?.aside : i.setAside === null || i.setAside === "" ? undefined : parseAmount(i.setAside, cash);
  const rest = { every, before: i.workingDayBefore ?? was?.before ?? false, weekend: [...new Set(i.weekend ?? was?.weekend ?? WEEKEND)].sort(), ...(aside ? { aside } : {}) };
  if (inWeeks(every)) {
    const from = i.from ?? was?.from;
    if (!isDay(from)) throw problem("Give a day you are paid as from, like 2027-01-01.");
    return { ...rest, from };
  }
  const day = i.day ?? same?.day;
  if (!isDate(day)) throw problem("Give the day of the month you are paid, from 1 to 31. 31 is the last day of every month.");
  if (every === "month") return { ...rest, day };
  const secondDay = i.secondDay ?? same?.secondDay;
  if (!isDate(secondDay)) throw problem("Give the second day of the month you are paid as secondDay, from 1 to 31.");
  if (day === secondDay) throw problem("Give two different days of the month.");
  return { ...rest, day: Math.min(day, secondDay), secondDay: Math.max(day, secondDay) };
}

// ---------------------------------------------------------------- the days

/** The days it would be, before a weekend moves any. */
function plainDays(p: Payday, from: string, to: string): string[] {
  const out: string[] = [], step = (WEEKS[p.every] ?? 0) * 7;
  if (step) for (let d = addDays(from, ((daysBetween(from, p.from ?? from) % step) + step) % step); d <= to; d = addDays(d, step)) out.push(d);
  else for (let m = monthOf(from); m <= monthOf(to); m = addMonths(m, 1)) for (const on of [p.day, p.secondDay]) if (on) out.push(monthsOn(`${m}-01`, 0, on));
  return out;
}
const isOff = (day: string, weekend: readonly number[]): boolean => weekend.includes(WEEKDAYS.indexOf(weekdayOf(day) as (typeof WEEKDAYS)[number]) || 7);
function worked(p: Payday, day: string): string {
  let at = day;
  if (p.before) while (isOff(at, p.weekend)) at = addDays(at, -1);
  return at;
}
/** The paydays from one day to another, both included. Two that meet on one day are one. */
export const paydaysIn = (p: Payday, from: string, to: string): string[] =>
  // One of the week after may be paid on a day before it.
  [...new Set(plainDays(p, from, addDays(to, 7)).map((d) => worked(p, d)))].filter((d) => d >= from && d <= to).sort();

/** More than a month and a weekend, so there is always one in it. */
const REACH = 45;
/** The first payday after today. On a payday itself the new pay period has begun, so that day is not the next one. */
export const nextPayday = (p: Payday, today: string): string => paydaysIn(p, addDays(today, 1), addDays(today, REACH))[0] ?? addDays(today, REACH);
/** The payday this pay period began on: today, or the last one before it. */
export const lastPayday = (p: Payday, today: string): string => paydaysIn(p, addDays(today, -REACH), today).pop() ?? today;

// ---------------------------------------------------------------- in words

/** "Friday 1 January". It is always near, so it needs no year. */
export const paydayText = (day: string): string => sayDate(dayOfMonth(day), MONTHS[Number(day.slice(5, 7)) - 1] ?? "", undefined, weekdayOf(day));
const TH = ["th", "st", "nd", "rd"];
export const ordinal = (n: number): string => `${n}${(n > 10 && n < 14 ? undefined : TH[n % 10]) ?? "th"}`;
/** "On the 1st of every month, or the working day before", "Every 2 weeks on Friday". */
export function oftenPaid(p: Pick<Payday, "every" | "day" | "secondDay" | "from" | "before">): string {
  const on = (n = 1) => (n === LAST ? "last day" : ordinal(n)), or = p.before ? ", or the working day before" : "";
  if (inWeeks(p.every)) return `Every ${p.every} on ${weekdayOf(p.from ?? "")}${or}`;
  if (p.every === "month" && p.day === LAST && p.before) return "On the last working day of every month";
  return `On the ${on(p.day)}${p.secondDay ? ` and the ${on(p.secondDay)}` : ""} of every month${or}`;
}
