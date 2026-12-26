// The payments of all bills on the days they are due, for the calendar and for whoever asks what a month holds day by day: what is
// paid, what waits and what comes, what each day adds up to, and the days a free trial ends or a bill can last be cancelled. Unlike
// payments.ts, which has a payment on the day it was paid, each stands on its own day here, so a month is the bills of that month. Pure.
import { type Bill, byHand, cancelBy, isCancelled, type Payment, paymentsIn, toPay } from "./core";
import { addDays, compareDays } from "./days";
import type { PaymentOut, PaymentsOut, Standing } from "./payments";
import { type Cash, toDecimal } from "@mini/sdk/money";

/** One day that has payments. `left`: what of it is not paid yet. */
export interface DayOut { day: string; count: number; amount: number; left: number; estimated: boolean }
/** Something to know about a day that is no payment. `payment`: the one it is about. */
export interface MarkOut { day: string; kind: "trial-ends" | "last-day-to-cancel"; id: string; name: string; payment: string }
/** Payments from before the days asked for that still wait. */
export interface Earlier { count: number; amount: number; estimated: boolean; /** The day of the oldest. */ first: string }
export interface DueDays { days: DayOut[]; marks: MarkOut[]; earlier?: Earlier; /** The first day the bills are counted from. */ since: string; /** The days the person is paid, once they said when. */ paydays?: string[] }

/** One that is paid every few days has a last day to cancel every few days too: only the next one is worth a mark. */
const OFTEN_DAYS = 28;
const isOften = (b: Bill, date: string): boolean => { const next = paymentsIn(b, addDays(date, 1), addDays(date, OFTEN_DAYS - 1)); return next.length > 0; };

function marksOf(b: Bill, today: string, from: string, to: string): MarkOut[] {
  const put = (kind: MarkOut["kind"], day: string, payment: string): MarkOut => ({ day, kind, id: b.id, name: b.name, payment });
  const trial = b.trial, out: MarkOut[] = [];
  // Only while its first payment is still there: a bill that was cancelled before it has no trial that turns into payments.
  if (trial !== undefined && trial >= from && trial <= to && paymentsIn(b, trial, trial).length) out.push(put("trial-ends", trial, trial));
  const next = cancelBy(b, today);
  if (!next) return out;
  const mark = (p: Payment, by: string) => { if (p.date !== b.kept && by >= from && by <= to) out.push(put("last-day-to-cancel", by, p.date)); };
  mark(next.payment, next.by);
  const days = b.cancelDays;
  // Without a number of days only the end of the trial has a last day.
  if (days === undefined || isOften(b, next.payment.date)) return out;
  const begin = [addDays(from, days), addDays(next.payment.date, 1)].sort()[1] ?? from, end = addDays(to, days);
  if (begin <= end) for (const p of paymentsIn(b, begin, end)) if (!b.log[p.date]?.paid) mark(p, addDays(p.date, -days));
  return out;
}

/** One that pays itself still counts as coming on its own day, as the sum on top of the app has it. */
const standing = (b: Bill, p: Payment, today: string): Standing =>
  byHand(b, p.date) ? (b.log[p.date]?.paid ? "paid" : p.date <= today ? "waiting" : "coming") : p.date < today ? "paid" : "coming";

export function dueBetween(bills: readonly Bill[], cash: Cash, today: string, from: string, to: string): PaymentsOut & DueDays {
  const rows = bills.flatMap((b) => paymentsIn(b, from, to).map((p) => ({ b, p, state: standing(b, p, today) })))
    // What was still open when a bill was cancelled is not asked for any more (`toPay`), and nothing free is a payment.
    .filter(({ b, p, state }) => p.amount > 0 && (state === "paid" || !isCancelled(b)))
    .sort((x, y) => compareDays(x.p.date, y.p.date) || x.b.name.localeCompare(y.b.name));
  const money = (minor: number) => toDecimal(minor, cash), sum = (of: readonly { p: Payment }[]) => money(of.reduce((n, r) => n + r.p.amount, 0)), in_ = (state: Standing) => sum(rows.filter((r) => r.state === state));
  const byDay = new Map<string, typeof rows>();
  for (const r of rows) byDay.set(r.p.date, [...(byDay.get(r.p.date) ?? []), r]);
  const old = today >= from && today <= to ? bills.flatMap((b) => toPay(b, today).filter((p) => p.date < from)).sort((a, b) => compareDays(a.date, b.date)) : [];
  return {
    currency: cash.code, today, paid: in_("paid"), waiting: in_("waiting"), coming: in_("coming"),
    payments: rows.map(({ b, p, state }): PaymentOut => {
      const paidOn = byHand(b, p.date) ? b.log[p.date]?.paid : undefined;
      return { id: b.id, name: b.name, date: p.date, day: p.date, amount: money(p.amount), estimated: p.estimated, state, payMyself: byHand(b, p.date), ...(paidOn ? { paidOn } : {}) };
    }),
    days: [...byDay].map(([day, of]) => ({ day, count: of.length, amount: sum(of), left: sum(of.filter((r) => r.state !== "paid")), estimated: of.some((r) => r.p.estimated) })),
    marks: bills.flatMap((b) => marksOf(b, today, from, to)).sort((a, b) => compareDays(a.day, b.day) || a.name.localeCompare(b.name)),
    ...(old[0] ? { earlier: { count: old.length, amount: money(old.reduce((n, p) => n + p.amount, 0)), estimated: old.some((p) => p.estimated), first: old[0].date } } : {}),
    since: bills.map((b) => b.terms[0]?.from ?? today).sort()[0] ?? today,
  };
}
