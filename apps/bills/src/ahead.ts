// What the team pays in each of the coming months: the payments of what runs on, as they are written down today. Pure.
import { addDays, addMonths, compareDays, lastDayOf, monthOf } from "./days";
import type { MonthBill, MonthOut } from "./outlook";
import { cashOf, renewalFrom, type Row } from "./teamSubs";
import { toDecimal } from "@mini/sdk/money";

const MONTHS = 12;

/** The days it is paid on, from `from` to `to`. One that is to be cancelled is not paid again from the renewal it is cancelled for. */
export function paidOn({ sub, where, renewal }: Pick<Row, "sub" | "where" | "renewal">, from: string, to: string): string[] {
  const days: string[] = [];
  if (where === "over") return days;
  for (let day = renewalFrom(sub, from); day <= to && !(where === "cancel" && day >= renewal); day = renewalFrom(sub, addDays(day, 1))) days.push(day);
  return days;
}
/** The currencies the team pays in, the one of most subscriptions first: nothing is converted, so each has its own months. */
export function currenciesOf(rows: readonly Row[]): string[] {
  const count = new Map<string, number>();
  for (const { sub, where } of rows) if (where !== "over") count.set(sub.currency, (count.get(sub.currency) ?? 0) + 1);
  return [...count].sort(([a, n], [b, m]) => m - n || a.localeCompare(b)).map(([code]) => code);
}
/** What is still to be paid this month, and the eleven months after it, in one currency. */
export function ahead(rows: readonly Row[], currency: string, today: string): MonthOut[] {
  const cash = cashOf(currency), first = monthOf(today), months = Array.from({ length: MONTHS }, (_, n) => addMonths(first, n)), end = lastDayOf(addMonths(first, MONTHS - 1));
  const all = rows.filter((r) => r.sub.currency === currency).map((row) => ({ row, days: paidOn(row, today, end) }));
  return months.map((month) => {
    const here = all.flatMap(({ row: { key, sub }, days }): (MonthBill & { minor: number })[] => {
      const mine = days.filter((d) => monthOf(d) === month), minor = sub.amount * mine.length;
      return mine[0] ? [{ id: key, name: sub.name, minor, amount: toDecimal(minor, cash), estimated: !!sub.varies, times: mine.length, date: mine[0] }] : [];
    });
    return {
      month, amount: toDecimal(here.reduce((n, b) => n + b.minor, 0), cash), count: here.reduce((n, b) => n + b.times, 0), estimated: here.some((b) => b.estimated),
      bills: here.sort((a, b) => compareDays(a.date, b.date) || b.minor - a.minor).map(({ minor: _, ...b }) => b),
    };
  });
}
/** Two months are the least that can be told apart, and one subscription says on its own row when it is paid. */
export const worthLooking = (rows: readonly Row[]): boolean => rows.filter((r) => r.where !== "over").length > 1;
