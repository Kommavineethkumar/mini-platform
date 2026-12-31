// What is due before the person is paid, and what each pay period after that holds. A pay period begins on a payday and ends the day
// before the next one, so on a payday itself what is due that day counts for the new period. Late payments that still wait are in the
// sum of the present one, and are said on their own. Pure; the paydays are payday.ts.
import { type Bill, byHand, isCancelled, type Payment, paymentsIn, toPay } from "./core";
import { addDays, compareDays, dateText } from "./days";
import { add, billsWord, capital, dearest, type MonthBill, type Say, type Sum, sumOf } from "./outlook";
import { lastPayday, nextPayday, oftenPaid, type Payday, type PaydaySaid, paydaysIn, paydayText, saidPayday } from "./payday";
import type { PaymentOut } from "./payments";
import { type Cash, toDecimal } from "@mini/sdk/money";

export const PERIODS = 6;
/** Seven paydays of the longest rhythm, with room for a weekend. */
const AHEAD_DAYS = 240;

/** `left`: what stays of the amount set aside; below 0, what is missing. */
export interface PayPeriod extends Sum { from: string; to: string; bills: MonthBill[]; left?: number }
export interface Before extends Sum {
  /** The day this pay period began, and the next payday. */
  since: string; payday: string;
  /** How many bills they are of. */
  bills: number;
  payments: PaymentOut[];
  /** Part of the sum: due before today and not marked as paid. */
  late?: Sum & { bills: number };
  left?: number;
}
export interface PaydayOut { set: boolean; today: string; currency: string; summary: string; paid?: PaydaySaid; howOften?: string; before?: Before; periods?: PayPeriod[]; /** The one that costs clearly more than the others. */ heaviest?: { from: string; because?: string } }

interface Due { b: Bill; p: Payment; waits: boolean }
const count = (rows: readonly Due[]): number => new Set(rows.map((r) => r.b.id)).size;
const inOrder = (x: Due, y: Due): number => compareDays(x.p.date, y.p.date) || x.b.name.localeCompare(y.b.name);

/** Not paid yet, from `from` on, which is today or later. */
const toCome = (b: Bill, today: string, from: string, to: string): Due[] =>
  isCancelled(b) ? [] : paymentsIn(b, from, to).filter((p) => p.amount > 0 && (!byHand(b, p.date) || (p.date > today && !b.log[p.date]?.paid))).map((p) => ({ b, p, waits: false }));

function beforeOf(bills: readonly Bill[], pay: Payday, cash: Cash, today: string): Before {
  const payday = nextPayday(pay, today), since = lastPayday(pay, today), end = addDays(payday, -1);
  const rows = bills.flatMap((b) => [...toPay(b, today).filter((p) => p.amount > 0).map((p) => ({ b, p, waits: true })), ...toCome(b, today, today, end)]).sort(inOrder);
  const sum = (of: readonly Due[]) => sumOf(of.map((r) => r.p), cash), late = rows.filter((r) => r.p.date < today);
  // The amount set aside has to do for the whole period, so what was paid since it began counts too, on the day it was paid: marking one as paid, early or late, leaves as much as before.
  const gone = bills.flatMap((b) => [
    ...paymentsIn(b, since, addDays(today, -1)).filter((p) => !byHand(b, p.date)),
    ...Object.entries(b.log).flatMap(([date, { paid }]) => (paid && paid >= since && paid <= today && byHand(b, date) ? paymentsIn(b, date, date) : [])),
  ]);
  return {
    since, payday, ...sum(rows), bills: count(rows),
    payments: rows.map(({ b, p, waits }) => ({ id: b.id, name: b.name, date: p.date, day: p.date, amount: toDecimal(p.amount, cash), estimated: p.estimated, state: waits ? "waiting" : "coming", payMyself: byHand(b, p.date) })),
    ...(late.length ? { late: { ...sum(late), bills: count(late) } } : {}),
    ...(pay.aside ? { left: toDecimal(pay.aside - [...rows.map((r) => r.p), ...gone].reduce((n, p) => n + p.amount, 0), cash) } : {}),
  };
}
function periodsOf(bills: readonly Bill[], pay: Payday, cash: Cash, today: string): PayPeriod[] {
  const first = nextPayday(pay, today), starts = paydaysIn(pay, first, addDays(first, AHEAD_DAYS)).slice(0, PERIODS + 1), last = starts[starts.length - 1] ?? first;
  const all = bills.flatMap((b) => toCome(b, today, first, addDays(last, -1)));
  return starts.slice(0, -1).map((from, i) => {
    const to = addDays(starts[i + 1] ?? from, -1), here = all.filter(({ p }) => p.date >= from && p.date <= to), sum = sumOf(here.map((r) => r.p), cash);
    return {
      from, to, ...sum, ...(pay.aside ? { left: add([toDecimal(pay.aside, cash), -sum.amount], cash) } : {}),
      bills: [...new Set(here.map((r) => r.b))].map((b) => { const mine = here.filter((r) => r.b === b).map((r) => r.p), { count: times, ...s } = sumOf(mine, cash); return { id: b.id, name: b.name, ...s, times, date: mine[0]?.date ?? from }; })
        .sort((a, b) => compareDays(a.date, b.date) || b.amount - a.amount),
    };
  });
}
export const heaviestOf = (periods: readonly PayPeriod[]): PaydayOut["heaviest"] => {
  const most = dearest(periods.map((x) => ({ ...x, month: x.from })));
  return most ? { from: most.month.month, ...(most.because ? { because: most.because } : {}) } : undefined;
};

export function paydayOut(bills: readonly Bill[], pay: Payday | null, cash: Cash, today: string, say: Say): PaydayOut {
  if (!pay) return { set: false, today, currency: cash.code, summary: "Bills does not know when you are paid. Say it once, and it adds up what is due before then." };
  const before = beforeOf(bills, pay, cash, today), periods = periodsOf(bills, pay, cash, today), heaviest = heaviestOf(periods), paid = saidPayday(pay, cash);
  const out: PaydayOut = { set: true, today, currency: cash.code, summary: "", paid, howOften: oftenPaid(pay), before, periods, ...(heaviest ? { heaviest } : {}) };
  return { ...out, summary: [beforeText(before, say), lateText(before, say), before.left !== undefined && paid.setAside ? leftWords(before.left, before.estimated, say, paid.setAside) : "", afterText(periods, say), heaviestText(out, say)].filter(Boolean).map((s) => `${s}.`).join(" ") };
}

// ---------------------------------------------------------------- in words

/** "₹23,400 in 4 bills before you are paid on Friday 1 January". */
export const beforeText = (b: Before, say: Say): string => `${b.count ? `${capital(say(b.amount, b.estimated))} in ${billsWord(b.bills)}` : "Nothing to pay"} before you are paid on ${paydayText(b.payday)}`;
export function lateText({ late, count: all }: Before, say: Say): string {
  if (!late) return "";
  return late.count === all ? (all === 1 ? "It is late" : "All of it is late") : `${capital(say(late.amount, late.estimated))} of it is late`;
}
/** "₹1,600 left", "₹300 short", and with `aside` "₹1,600 left of the ₹25,000 you set aside". */
export function leftWords(left: number, about: boolean, say: Say, aside?: number): string {
  const of = aside === undefined ? "" : ` of the ${say(aside)} you set aside`;
  return left < 0 ? `${capital(say(-left, about))} short${of}` : left ? `${capital(say(left, about))} left${of}` : `Nothing left${of}`;
}
/** What the pay period after the present one holds. */
export function afterText([next]: readonly PayPeriod[], say: Say): string {
  if (!next) return "";
  return `After that, ${next.count ? `${say(next.amount, next.estimated)} in ${billsWord(next.bills.length)}` : "nothing is due"} until you are paid again on ${paydayText(addDays(next.to, 1))}`;
}
export const periodName = ({ from, to }: Pick<PayPeriod, "from" | "to">, today: string): string => (from === to ? dateText(from, today) : `${dateText(from, today)} to ${dateText(to, today)}`);
export function heaviestText({ periods = [], heaviest, today }: PaydayOut, say: Say): string {
  const most = periods.find((x) => x.from === heaviest?.from);
  if (!periods.some((x) => x.count)) return "Nothing is due in the next six pay periods";
  return most ? `Of the next six pay periods, ${periodName(most, today)} costs the most, ${say(most.amount, most.estimated)}${heaviest?.because ? `, because of ${heaviest.because}` : ""}` : "The next six pay periods cost about the same";
}
/** For a small place: "₹23,400 before you are paid on 1 Jan". */
export const shortBefore = (b: Before, today: string, say: Say): string => `${b.count ? capital(say(b.amount, b.estimated)) : "Nothing more"} to pay before payday on ${dateText(b.payday, today)}`;
