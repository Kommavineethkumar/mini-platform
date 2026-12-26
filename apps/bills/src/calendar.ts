// The calendar's month as it is drawn and said: its weeks from the person's first day of the week, what each week adds up to, where
// the arrow keys go, and a day in words. Pure; what falls on which day comes from the worker (dueDays.ts).
import { MONTHS, sayDate, WEEKDAYS, weekdayOf } from "@mini/sdk/days";
import type { Cash } from "@mini/sdk/money";
import { addDays, addMonths, dateText, dayOfMonth, lastDayOf, monthName, monthOf, monthsOn } from "./days";
import type { DayOut, MarkOut } from "./dueDays";
import { add, billsWord, capital, type Say } from "./outlook";
import type { PaymentOut } from "./payments";

/** How far ahead one can look. Bills repeat as they do now, so what is further off says little. */
export const AHEAD_MONTHS = 24;

/** Days since the week began, with `first` as 1 for Monday to 7 for Sunday. */
const intoWeek = (day: string, first: number): number => (WEEKDAYS.indexOf(weekdayOf(day) as (typeof WEEKDAYS)[number]) - (first % 7) + 7) % 7;
/** The names of the seven columns. */
export const weekdayNames = (first: number): string[] => Array.from({ length: 7 }, (_, i) => WEEKDAYS[(first + i) % 7] ?? "");
/** The month in weeks of seven, null where a day belongs to another month: a week adds up to what is in this month alone, so the weeks add up to it. */
export function weeksOf(month: string, first: number): (string | null)[][] {
  const start = `${month}-01`, last = dayOfMonth(lastDayOf(month)), before = intoWeek(start, first), weeks = Math.ceil((before + last) / 7);
  return Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, d) => { const n = w * 7 + d - before; return n >= 0 && n < last ? addDays(start, n) : null; }));
}

/** Where a key takes the keyboard from `day`, or null for a key that does not move it. The start and the end of a week stay in the month. */
export function stepDay(key: string, day: string, first: number, o: { rtl?: boolean; year?: boolean } = {}): string | null {
  const on = o.rtl ? -1 : 1, month = monthOf(day);
  switch (key) {
    case "ArrowLeft": return addDays(day, -on);
    case "ArrowRight": return addDays(day, on);
    case "ArrowUp": return addDays(day, -7);
    case "ArrowDown": return addDays(day, 7);
    case "Home": return [addDays(day, -intoWeek(day, first)), `${month}-01`].sort()[1] ?? day;
    case "End": return [addDays(day, 6 - intoWeek(day, first)), lastDayOf(month)].sort()[0] ?? day;
    case "PageUp": return monthsOn(day, o.year ? -12 : -1);
    case "PageDown": return monthsOn(day, o.year ? 12 : 1);
    default: return null;
  }
}
/** The months one can go to: from the first one anything is known of, to two years from now. */
export const boundsOf = (since: string | undefined, today: string): { first: string; last: string } => {
  const now = monthOf(today), from = since ? monthOf(since) : now;
  return { first: [from, now].sort()[0] ?? now, last: addMonths(now, AHEAD_MONTHS) };
};
export const within = (day: string, { first, last }: { first: string; last: string }): string => (day < `${first}-01` ? `${first}-01` : day > lastDayOf(last) ? lastDayOf(last) : day);

export interface DaySum { amount: number; left: number; count: number; estimated: boolean }
/** What several days come to together: a week, or the whole month. */
export const sumDays = (days: readonly DayOut[], cash: Cash): DaySum => ({ amount: add(days.map((d) => d.amount), cash), left: add(days.map((d) => d.left), cash), count: days.reduce((n, d) => n + d.count, 0), estimated: days.some((d) => d.estimated) });

// ---------------------------------------------------------------- in words

/** Of one payment. `late`: its day is over and it is not marked as paid. */
export type Look = "paid" | "late" | "due" | "coming";
export const lookOfPayment = (p: Pick<PaymentOut, "state" | "date">, today: string): Look => (p.state === "waiting" ? (p.date < today ? "late" : "due") : p.state);
export function stateText(p: Pick<PaymentOut, "state" | "date" | "payMyself" | "paidOn">, today: string): string {
  const look = lookOfPayment(p, today);
  if (look === "late") return "Late, not marked as paid";
  if (look === "due") return "To pay today";
  if (look === "coming") return p.payMyself ? "To pay" : p.date === today ? "Comes out today" : "Comes out by itself";
  return !p.payMyself ? "Paid by itself" : p.paidOn && p.paidOn !== p.date ? `Paid ${dateText(p.paidOn, today)}` : "Paid";
}
export const markText = (m: Pick<MarkOut, "kind" | "name" | "day">, today: string): string =>
  m.kind === "last-day-to-cancel" ? `Last day to cancel ${m.name}` : `Free trial of ${m.name} ${m.day < today ? "ended" : "ends"}`;
/** Under the mark: what comes of it. */
export const markWhy = (m: Pick<MarkOut, "kind" | "payment" | "day">, today: string): string =>
  m.kind === "last-day-to-cancel" ? `Before the payment of ${dateText(m.payment, today)}` : m.day < today ? "Paid since that day" : "The first payment is on this day";

/** "Friday 4 December", with its year when that is not today's. */
export const dayTitle = (day: string, today: string): string =>
  sayDate(dayOfMonth(day), MONTHS[Number(day.slice(5, 7)) - 1] ?? "", day.slice(0, 4) === today.slice(0, 4) ? undefined : day.slice(0, 4), weekdayOf(day));

/** What a day holds, for whoever hears the calendar: "Friday 4 December, 2 bills, ₹1,299, 1 to pay". */
export function sayDay(day: string, payments: readonly PaymentOut[], marks: readonly MarkOut[], sum: DaySum, today: string, say: Say, payday = false): string {
  const looks = payments.map((p) => lookOfPayment(p, today)), late = looks.filter((l) => l === "late").length, pay = payments.filter((p, i) => p.payMyself && (looks[i] === "due" || looks[i] === "coming")).length;
  const all = payments.length > 0 && looks.every((l) => l === "paid");
  return [day === today && "Today", dayTitle(day, today), payday && "payday", ...(payments.length ? [billsWord(payments.length), say(sum.amount, sum.estimated)] : []), all && (payments.length > 1 ? "all paid" : "paid"), late && `${late} late`, pay && `${pay} to pay`,
    ...marks.map((m) => markText(m, today).replace(/^[A-Z]/, (c) => c.toLowerCase())), !payments.length && !marks.length && !payday && "nothing due"].filter(Boolean).join(", ");
}

/** What is left of a month, or of a day, in words. `gone`: every day of it is over, so what is left is late. */
export function leftText(sum: DaySum, gone: boolean, say: Say): string {
  if (!sum.count) return "";
  if (!sum.left) return sum.count === 1 ? "It is paid" : "All of it is paid";
  return capital(gone ? `${say(sum.left, sum.estimated)} not marked as paid` : sum.left === sum.amount ? "all of it still to pay" : `${say(sum.left, sum.estimated)} left to pay`);
}
export const nothingText = (month: string, today: string): string => `Nothing is due in ${monthName(month, today)}`;

/** An amount in as few characters as a small cell has: "₹25K". The whole one is said beside it, and stands in the list below. */
export function shortAmount(amount: number, code: string, language: string | undefined, whole: string): string {
  try { return new Intl.NumberFormat(code === "INR" && /^en\b/.test(language ?? "en") ? "en-IN" : language, { style: "currency", currency: code, currencyDisplay: "narrowSymbol", notation: "compact" }).format(amount); } catch { return whole; }
}
