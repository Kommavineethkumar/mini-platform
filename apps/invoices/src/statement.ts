// A client's statement: what was invoiced and paid in a time, in one currency, with the balance after each. Only what counts is on it: no
// drafts, quotes, or cancelled and replaced invoices. One that ends today ends in what the list says they owe, so both count alike:
// nothing beyond the total of an invoice is counted as paid, and an invoice counts from the moment it is sent, whatever day is on it. Pure.
import { countsFor } from "./client";
import { addDays, longDay, yearOf } from "./days";
import { byNumber, type Details, leftOf, type Party, type Row, stateOf } from "./invoice";
import type { Writer } from "./words";

export const PERIODS = ["this-year", "last-year", "last-3-months", "all"] as const;
export type StatementPeriod = (typeof PERIODS)[number];

export interface Entry { date: string; kind: "invoice" | "credit" | "payment" | "refund"; number: string; id: string; due: string; /** The number of a credit note. */ note?: string; /** Below 0 for a payment and a credit note. */ amount: number; balance: number }
export interface Statement {
  currency: string;
  /** The first and the last day it is about. */
  from: string; to: string;
  /** What was owed before the first day. */
  before: number;
  rows: Entry[];
  invoiced: number; paid: number; balance: number;
  /** What credit notes took back, and what was given back to the client: 0 without one. */
  credited: number; refunded: number;
  /** Of the balance. Only known for today. */
  overdue: number | null;
}

const ORDER: Record<Entry["kind"], number> = { invoice: 0, credit: 1, payment: 2, refund: 3 };
/** Everything that counts, in order: on the same day an invoice stands before its credit note, and that before a payment. */
function entries(rows: readonly Row[], currency: string, today: string): Omit<Entry, "balance">[] {
  // Nothing is later than today: a day ahead is on an invoice that was sent before its own date, or comes from a clock that was changed.
  const past = (day: string, other = today): string => (day <= today ? day : other < today ? other : today);
  return rows.filter((r) => countsFor(r) && r.currency === currency).flatMap((r) => {
    const base = { number: r.number, id: r.id, due: r.due };
    let left = r.total;
    return [{ ...base, row: r, date: past(r.date, r.sent), kind: "invoice" as const, amount: r.total }, ...[...r.payments].sort((a, b) => a.date.localeCompare(b.date)).flatMap((p) => {
      const counted = Math.min(p.amount, left);
      left -= counted;
      return counted ? [{ ...base, row: r, date: past(p.date), kind: "payment" as const, amount: -counted }] : [];
    }), ...(r.credited ?? []).map((c) => ({ ...base, row: r, date: past(c.date), kind: "credit" as const, note: c.number, amount: -c.total })), ...(r.refunded ?? []).map((p) => ({ ...base, row: r, date: past(p.date), kind: "refund" as const, amount: p.amount }))];
  }).sort((a, b) => a.date.localeCompare(b.date) || ORDER[a.kind] - ORDER[b.kind] || byNumber(a.row, b.row)).map(({ row: _row, ...e }) => e);
}

/** The currencies there is something in, the one with the most still to pay first. */
export function currenciesOf(rows: readonly Row[]): string[] {
  const all = new Map<string, { open: number; count: number }>();
  for (const r of rows.filter(countsFor)) { const c = all.get(r.currency) ?? { open: 0, count: 0 }; c.count++; if (leftOf(r)) c.open++; all.set(r.currency, c); }
  return [...all].sort(([a, x], [b, y]) => y.open - x.open || y.count - x.count || a.localeCompare(b)).map(([code]) => code);
}

/** The same day three months earlier, or the last of a shorter month. */
function monthsBefore(day: string, by: number): string {
  const count = yearOf(day) * 12 + Number(day.slice(5, 7)) - 1 - by, year = Math.floor(count / 12), month = count % 12 + 1, last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(Math.min(last, Number(day.slice(8)))).padStart(2, "0")}`;
}

/** The days a named time is about. `first`: the day of the first thing there is. */
export function daysOf(period: StatementPeriod, today: string, first: string): { from: string; to: string } {
  const year = yearOf(today);
  if (period === "last-year") return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
  return { from: period === "this-year" ? `${year}-01-01` : period === "last-3-months" ? addDays(monthsBefore(today, 3), 1) : first, to: today };
}
export const firstDay = (rows: readonly Row[], currency: string, today: string): string => entries(rows, currency, today)[0]?.date ?? today;

export function statementOf(rows: readonly Row[], currency: string, days: { from: string; to: string }, today: string): Statement {
  const { from, to } = days, all = entries(rows, currency, today).filter((e) => e.date <= to), before = all.filter((e) => e.date < from).reduce((n, e) => n + e.amount, 0);
  let balance = before;
  const sums: Record<Entry["kind"], number> = { invoice: 0, credit: 0, payment: 0, refund: 0 };
  const shown = all.filter((e) => e.date >= from).map((e) => { balance += e.amount; sums[e.kind] += e.amount; return { ...e, balance }; });
  const overdue = to === today ? rows.filter((r) => r.currency === currency && stateOf(r, today) === "overdue").reduce((n, r) => n + leftOf(r), 0) : null;
  return { currency, from, to, before, rows: shown, invoiced: sums.invoice, paid: 0 - sums.payment, credited: 0 - sums.credit, refunded: sums.refund, balance, overdue };
}

// ------------------------------------------------------------------ in words

/** A statement with who it is from and for, as the paper and the text read it. */
export interface StatementSheet extends Statement { me: Pick<Details, "name" | "address" | "taxLabel" | "taxNumber" | "howToPay">; client: Party }

export const entryText = (e: Pick<Entry, "kind" | "number" | "due" | "note">): string => (e.kind === "payment" ? `Payment for ${e.number}` : e.kind === "credit" ? `Credit note ${e.note} for ${e.number}` : e.kind === "refund" ? `Given back for ${e.number}` : `Invoice ${e.number}, due ${longDay(e.due)}`);
export const nothingText = (s: Pick<Statement, "rows">): string => (s.rows.length ? "" : "Nothing was invoiced or paid in this time.");

/** The statement as text for an email. */
export function statementText(s: StatementSheet, w: Writer): string {
  const money = (n: number): string => w.full(n, s.currency);
  return [
    ["Statement", `${longDay(s.from)} to ${longDay(s.to)}`],
    s.me.name ? [`From: ${s.me.name}`] : [],
    [`To: ${s.client.name}`],
    [`Balance before ${longDay(s.from)}: ${money(s.before)}`],
    s.rows.length ? s.rows.map((e) => `${longDay(e.date)}: ${entryText(e)}: ${money(e.amount)}, balance ${money(e.balance)}`) : [nothingText(s)],
    [`Invoiced: ${money(s.invoiced)}`, ...(s.credited ? [`Credited: ${money(s.credited)}`] : []), `Paid: ${money(s.paid)}`, ...(s.refunded ? [`Given back: ${money(s.refunded)}`] : []), `Balance on ${longDay(s.to)}: ${money(s.balance)}`, ...(s.overdue ? [`Overdue: ${money(s.overdue)}`] : [])],
    s.me.howToPay && s.balance > 0 ? ["How to pay:", s.me.howToPay] : [],
  ].filter((p) => p.length).map((p) => p.join("\n")).join("\n\n");
}

/** A name for the PDF: "Statement Lindgren 2026-12-26". */
export const statementName = (s: Pick<StatementSheet, "client" | "to">): string => `Statement ${s.client.name} ${s.to}`.replace(/[\\/:*?"<>|]+/g, "-").trim();
export const isPeriod = (v: unknown): v is StatementPeriod => PERIODS.includes(v as StatementPeriod);
