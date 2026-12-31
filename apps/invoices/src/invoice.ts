// An invoice as it is kept, how a stored one is read back, and where it stands. Pure.
import { isCurrency } from "@mini/types/currencies";
import { addDays, daysBetween, endOfNextMonth, isDay } from "./days";
import { type Discount, type Line, type Sums, sumsOf, type Tax, type TaxSum } from "./sums";

export const LINES_MAX = 200;
export const TAXES_MAX = 2;
export const NAME_MAX = 120;
export const WHAT_MAX = 500;
export const TEXT_MAX = 1000;
export const DUE_DAYS_MAX = 365;
export const CLIENTS_MAX = 500;

/** Whom an invoice is for. A copy stays on each invoice, so a client who moves changes none that went out. */
export interface Party { name: string; address: string; taxNumber: string }
/** Who it is from, how to pay, and what the paper is called. */
export interface Details { title: string; name: string; address: string; /** What the country calls it: VAT number, GSTIN, ABN. */ taxLabel: string; taxNumber: string; howToPay: string; /** The key of the logo that is kept. */ logo: string | null }
export interface Payment { id: string; date: string; /** Smallest parts, above 0. */ amount: number }
export interface Link { id: string; number: string }
/** What a credit note took back of an invoice (credit.ts). The credit note itself is a record of its own. */
export interface Credited { id: string; number: string; date: string; beforeTax: number; taxes: TaxSum[]; total: number }

export interface Invoice {
  v: 1;
  id: string;
  number: string;
  client: Party;
  currency: string;
  lines: Line[];
  discount?: Discount;
  taxes: Tax[];
  inclusive: boolean;
  date: string;
  due: string;
  note: string;
  payments: Payment[];
  /** The day the person said it went out. From then on `from` is what was on it, once it has a name: one that went out without takes the name when there is one. */
  sent?: string;
  from?: Details;
  /** It was printed or copied, so its number may be known outside. */
  out?: true;
  /** It counts no longer: called off, or a corrected one took its place. */
  over?: { on: string; by?: Link };
  /** The one this takes the place of, once it is sent. */
  corrects?: Link;
  /** The repeating invoice that made it, and for which of its dates. */
  repeat?: { id: string; on: string };
  /** The quote it was made from. */
  quote?: Link;
  /** Credit notes for it. Only there with one, and then nothing that stands on the invoice changes any more. */
  credits?: Credited[];
  /** What was given back to the client, once more was paid than a credit note left to pay. */
  refunds?: Payment[];
  /** Goes up with every change, so a change is only taken back while nothing came after it. */
  rev: number;
}

/** What the list, the totals and the widget need of an invoice, kept in one record for each year. */
export interface Row {
  id: string; number: string; client: string; currency: string; date: string; due: string;
  beforeTax: number; taxes: TaxSum[]; total: number;
  payments: { date: string; amount: number }[];
  sent?: string; over?: { on: string; by?: Link };
  /** The id of the quote it was made from. */
  quote?: string;
  credited?: Credited[];
  refunded?: { date: string; amount: number }[];
}

export type State = "draft" | "waiting" | "partly" | "overdue" | "paid" | "credited" | "cancelled" | "replaced";

/** What a client had last, for the next invoice. */
export interface Client extends Party { id: string; currency: string; taxes: Tax[]; inclusive: boolean; /** The names they were kept with before, as they still stand on earlier invoices. */ before?: string[] }

export const NO_DETAILS: Details = { title: "Invoice", name: "", address: "", taxLabel: "Tax number", taxNumber: "", howToPay: "", logo: null };

export const rowOf = (inv: Invoice, sums: Sums = sumsOf(inv)): Row => ({
  id: inv.id, number: inv.number, client: inv.client.name, currency: inv.currency, date: inv.date, due: inv.due,
  beforeTax: sums.beforeTax, taxes: sums.taxes, total: sums.total, payments: inv.payments.map(({ date, amount }) => ({ date, amount })),
  ...(inv.sent ? { sent: inv.sent } : {}), ...(inv.over ? { over: inv.over } : {}), ...(inv.quote ? { quote: inv.quote.id } : {}),
  ...(inv.credits?.length ? { credited: inv.credits } : {}), ...(inv.refunds?.length ? { refunded: inv.refunds.map(({ date, amount }) => ({ date, amount })) } : {}),
});

export const paidOf = (r: Pick<Row, "payments">): number => r.payments.reduce((n, p) => n + p.amount, 0);
/** What an amount to pay is worked out from. */
export interface Owing { total: number; payments: readonly { amount: number }[]; credited?: readonly { total: number }[]; refunded?: readonly { amount: number }[] }
export const creditedOf = (r: Pick<Owing, "credited">): number => (r.credited ?? []).reduce((n, c) => n + c.total, 0);
export const refundedOf = (r: Pick<Owing, "refunded">): number => (r.refunded ?? []).reduce((n, p) => n + p.amount, 0);
/** What it comes to without what credit notes took back. */
export const dueOf = (r: Owing): number => r.total - creditedOf(r);
const kept = (r: Owing): number => r.payments.reduce((n, p) => n + p.amount, 0) - refundedOf(r);
export const leftOf = (r: Owing): number => Math.max(0, dueOf(r) - kept(r));
/** What was paid beyond what is owed since a credit note: it is to be given back. */
export const backOf = (r: Owing): number => (r.credited?.length ? Math.max(0, kept(r) - dueOf(r)) : 0);

export function stateOf(r: Row, today: string): State {
  if (r.over) return r.over.by ? "replaced" : "cancelled";
  if (!r.sent) return "draft";
  if (r.credited?.length && dueOf(r) === 0) return "credited";
  if (leftOf(r) === 0) return "paid";
  if (r.due < today) return "overdue";
  return r.payments.length ? "partly" : "waiting";
}
/** Money is still to come for it. */
export const isOpen = (s: State): boolean => s === "waiting" || s === "partly" || s === "overdue";
/** The day the last of it was paid, or the last part so far. */
export const lastPaid = (r: Pick<Row, "payments">): string => r.payments.map((p) => p.date).sort().pop() ?? "";

export const byNumber = (a: Row, b: Row): number => a.number.localeCompare(b.number, undefined, { numeric: true });
const RANK: Record<State, number> = { overdue: 0, waiting: 1, partly: 1, draft: 2, paid: 3, credited: 3, cancelled: 3, replaced: 3 };
/** What waits first: the latest overdue on top, then by the day it is due, then drafts and the rest, newest first. */
export const byUrgency = (today: string) => (a: Row, b: Row): number => {
  const sa = stateOf(a, today), sb = stateOf(b, today);
  return RANK[sa] - RANK[sb] || (isOpen(sa) ? a.due.localeCompare(b.due) || byNumber(a, b) : b.date.localeCompare(a.date) || byNumber(b, a));
};

export interface Waiting { currency: string; total: number; count: number; overdue: number; overdueCount: number }
/** What is still to be paid, for each currency by itself: nothing is converted. The currency with the most invoices first. */
export function waitingOf(rows: readonly Row[], today: string): Waiting[] {
  const all = new Map<string, Waiting>();
  for (const r of rows) {
    const s = stateOf(r, today);
    if (!isOpen(s)) continue;
    const w = all.get(r.currency) ?? { currency: r.currency, total: 0, count: 0, overdue: 0, overdueCount: 0 }, left = leftOf(r);
    w.total += left; w.count++;
    if (s === "overdue") { w.overdue += left; w.overdueCount++; }
    all.set(r.currency, w);
  }
  return [...all.values()].sort((a, b) => b.count - a.count || a.currency.localeCompare(b.currency));
}

/** Finds by the words of the client and the number, and the numbers of its credit notes where a list is searched: every word has to be in one of them. */
export function matcher(query: string): (r: Pick<Row, "number" | "client"> & { credited?: readonly { number: string }[] }) => boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return (r) => { const text = `${r.number} ${r.client} ${(r.credited ?? []).map((c) => c.number).join(" ")}`.toLowerCase(); return words.every((w) => text.includes(w)); };
}

// ------------------------------------------------------------------ reading what is stored

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const whole = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0);
export const listOf = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
const linkOf = (v: unknown): Link | undefined => (isObj(v) && text(v.id) ? { id: text(v.id), number: text(v.number) } : undefined);
const overOf = (v: unknown): Pick<Invoice, "over"> => { if (!isObj(v) || !isDay(v.on)) return {}; const by = linkOf(v.by); return { over: { on: v.on, ...(by ? { by } : {}) } }; };

/** The taxes of a line, when it has its own. */
const ownTaxes = (v: unknown): Pick<Line, "taxes"> => (Array.isArray(v) ? { taxes: readTaxes(v) } : {});
export const readTaxes = (v: unknown): Tax[] => listOf(v).map((t) => ({ name: text(t.name), rate: whole(t.rate) })).filter((t) => t.name).slice(0, TAXES_MAX);
const readTaxSums = (v: unknown): TaxSum[] => listOf(v).map((t) => ({ name: text(t.name), rate: whole(t.rate), amount: whole(t.amount), ...(typeof t.on === "number" ? { on: whole(t.on) } : {}) }));
export const readCredited = (v: unknown): Credited[] => listOf(v).flatMap((c) => (text(c.id) && text(c.number) && isDay(c.date) ? [{ id: text(c.id), number: text(c.number), date: c.date, beforeTax: whole(c.beforeTax), taxes: readTaxSums(c.taxes), total: whole(c.total) }] : []));
export const readPayments = (v: unknown): Payment[] => listOf(v).flatMap((p) => (text(p.id) && isDay(p.date) && whole(p.amount) ? [{ id: text(p.id), date: p.date, amount: whole(p.amount) }] : []));
const readParty = (v: unknown): Party => (isObj(v) ? { name: text(v.name), address: text(v.address), taxNumber: text(v.taxNumber) } : { name: "", address: "", taxNumber: "" });

export function readDetails(v: unknown): Details {
  if (!isObj(v)) return NO_DETAILS;
  return { title: text(v.title) || NO_DETAILS.title, name: text(v.name), address: text(v.address), taxLabel: text(v.taxLabel) || NO_DETAILS.taxLabel, taxNumber: text(v.taxNumber), howToPay: text(v.howToPay), logo: text(v.logo) || null };
}

/** A stored invoice, or null for something that is none. Unknown parts are left out rather than guessed. */
export function readInvoice(v: unknown): Invoice | null {
  if (!isObj(v) || !text(v.id) || !text(v.number) || !isCurrency(v.currency) || !isDay(v.date)) return null;
  const d = v.discount, discount = !isObj(d) ? undefined : whole(d.percent) ? { percent: whole(d.percent) } : whole(d.amount) ? { amount: whole(d.amount) } : undefined, corrects = linkOf(v.corrects), quote = linkOf(v.quote), credits = readCredited(v.credits), refunds = readPayments(v.refunds);
  return {
    v: 1, id: text(v.id), number: text(v.number), client: readParty(v.client), currency: v.currency,
    lines: listOf(v.lines).map((l) => ({ what: text(l.what), quantity: whole(l.quantity), price: whole(l.price), ...ownTaxes(l.taxes) })),
    ...(discount ? { discount } : {}), taxes: readTaxes(v.taxes), inclusive: v.inclusive === true,
    date: v.date, due: isDay(v.due) ? v.due : v.date, note: text(v.note),
    payments: readPayments(v.payments),
    ...(isDay(v.sent) ? { sent: v.sent } : {}), ...(isObj(v.from) ? { from: readDetails(v.from) } : {}), ...(v.out === true ? { out: true as const } : {}),
    ...overOf(v.over), ...(corrects ? { corrects } : {}), ...(quote ? { quote } : {}), ...(isObj(v.repeat) && text(v.repeat.id) && isDay(v.repeat.on) ? { repeat: { id: text(v.repeat.id), on: v.repeat.on } } : {}),
    ...(credits.length ? { credits } : {}), ...(refunds.length ? { refunds } : {}), rev: whole(v.rev),
  };
}

export function readRows(v: unknown): Row[] {
  return listOf(isObj(v) ? v.rows : undefined).flatMap((r) => {
    if (!text(r.id) || !text(r.number) || !isCurrency(r.currency) || !isDay(r.date)) return [];
    return [{
      id: text(r.id), number: text(r.number), client: text(r.client), currency: r.currency, date: r.date, due: isDay(r.due) ? r.due : r.date,
      beforeTax: whole(r.beforeTax), taxes: readTaxSums(r.taxes), total: whole(r.total),
      payments: listOf(r.payments).flatMap((p) => (isDay(p.date) ? [{ date: p.date, amount: whole(p.amount) }] : [])),
      ...(isDay(r.sent) ? { sent: r.sent } : {}), ...overOf(r.over), ...(text(r.quote) ? { quote: text(r.quote) } : {}),
      ...(listOf(r.credited).length ? { credited: readCredited(r.credited) } : {}), ...(listOf(r.refunded).length ? { refunded: listOf(r.refunded).flatMap((p) => (isDay(p.date) ? [{ date: p.date, amount: whole(p.amount) }] : [])) } : {}),
    }];
  });
}

export const readClients = (v: unknown): Client[] => listOf(isObj(v) ? v.list : undefined).flatMap((c) => {
  const party = readParty(c), before = Array.isArray(c.before) ? c.before.filter((b): b is string => typeof b === "string" && !!b.trim()) : [];
  return text(c.id) && party.name ? [{ ...party, id: text(c.id), currency: isCurrency(c.currency) ? c.currency : "", taxes: readTaxes(c.taxes), inclusive: c.inclusive === true, ...(before.length ? { before } : {}) }] : [];
});

/** Until when an invoice is to be paid, counted from its day: so many days, or, where it is there, the end of the next month. */
export interface Terms { dueDays: number; dueEndOfNextMonth?: true }
export const dueAfter = (date: string, t: Terms): string => (t.dueEndOfNextMonth ? endOfNextMonth(date) : addDays(date, t.dueDays));
/** Numbers of days that people bill with: a date that is as many days away is taken for that, also where it ends a month. */
const USUAL_DAYS = new Set([0, 7, 10, 14, 15, 20, 21, 28, 30, 45, 60, 90]);
/** The terms behind the two dates of an invoice. `usual`: the person's own, which come first where they fit. */
export function termsOf(date: string, due: string, usual?: Terms): Terms {
  const dueDays = Math.max(0, daysBetween(date, due));
  return { dueDays, ...(due === endOfNextMonth(date) && (usual?.dueEndOfNextMonth || !(USUAL_DAYS.has(dueDays) || usual?.dueDays === dueDays)) ? { dueEndOfNextMonth: true } : {}) };
}
/** "14 days", "the same day", "end of next month" */
export const termsText = (t: Terms): string => (t.dueEndOfNextMonth ? "at the end of next month" : t.dueDays ? `${t.dueDays} day${t.dueDays === 1 ? "" : "s"} later` : "the same day");
/** The part of a record that says so. */
export const monthEndIn = (v: Obj): Pick<Terms, "dueEndOfNextMonth"> => (v.dueEndOfNextMonth === true ? { dueEndOfNextMonth: true } : {});
