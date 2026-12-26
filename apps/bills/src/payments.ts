// The payments of all bills between two days, each once and with where it stands: what has been paid, what waits and what is
// coming. A payment made by hand counts on the day it was paid, one that pays itself on its own day, as Spending has them
// (spending.ts). Pure.
import { type Bill, byHand, isCancelled, type Payment, paymentsIn, toPay } from "./core";
import { compareDays, daysBetween, isDay } from "./days";
import { type Cash, toDecimal } from "@mini/sdk/money";

export type Standing = "paid" | "waiting" | "coming";
export interface PaymentOut {
  id: string; name: string;
  /** The payment's own day. */
  date: string;
  /** The day it counts on: the one it was paid on, else its own. */
  day: string;
  amount: number; estimated: boolean; state: Standing;
  /** Only where each stands on the day it is due (dueDays.ts): the person marks it themselves, and the day they did. */
  payMyself?: boolean; paidOn?: string;
}
export interface PaymentsOut { currency: string; today: string; payments: PaymentOut[]; paid: number; waiting: number; coming: number }

export const RANGE_MAX = 400;
/** Why these two days can not be asked for, or null. */
export const rangeProblem = (from: unknown, to: unknown): string | null =>
  !isDay(from) || !isDay(to) ? "from and to are days written like 2026-12-03." : from > to ? "from is after to." : daysBetween(from, to) > RANGE_MAX ? `Ask for at most ${RANGE_MAX} days at once.` : null;

/** Payments still waiting from before `from` are listed too when today is one of the days asked for: they are still to be paid. */
export function paymentsBetween(bills: readonly Bill[], cash: Cash, today: string, from: string, to: string): PaymentsOut {
  const rows = bills.flatMap((b) => {
    const seen = new Map<string, { p: Payment; day: string; state: Standing }>();
    const put = (p: Payment, day: string, state: Standing) => { if (p.amount > 0 && !seen.has(p.date)) seen.set(p.date, { p, day, state }); };
    for (const [date, { paid }] of Object.entries(b.log)) {
      const p = paid && paid >= from && paid <= to && byHand(b, date) ? paymentsIn(b, date, date)[0] : undefined;
      if (p && paid) put(p, paid, "paid");
    }
    for (const p of paymentsIn(b, from, to)) {
      if (!byHand(b, p.date)) put(p, p.date, p.date <= today ? "paid" : "coming");
      else if (!b.log[p.date]?.paid && p.date > today) put(p, p.date, "coming");
    }
    if (today >= from) for (const p of toPay(b, today)) if (p.date <= to && (p.date >= from || today <= to)) put(p, p.date, "waiting");
    // What was still open when a bill was cancelled is not asked for any more (`toPay`), and nothing comes after that.
    return [...seen.values()].filter((x) => x.state !== "coming" || !isCancelled(b)).map(({ p, day, state }) => ({ b, p, day, state }));
  }).sort((x, y) => compareDays(x.day, y.day) || x.b.name.localeCompare(y.b.name));
  const sum = (state: Standing) => toDecimal(rows.filter((r) => r.state === state).reduce((n, r) => n + r.p.amount, 0), cash);
  return {
    currency: cash.code, today, paid: sum("paid"), waiting: sum("waiting"), coming: sum("coming"),
    payments: rows.map(({ b, p, day, state }) => ({ id: b.id, name: b.name, date: p.date, day, amount: toDecimal(p.amount, cash), estimated: p.estimated, state })),
  };
}
