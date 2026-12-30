// What the actions answer with: amounts as plain numbers in the invoice's currency. The view turns them back into whole parts
// (`rowIn`, `sheetIn`) and writes them in the person's own language. Pure.
import { backOf, creditedOf, type Details, type Invoice, lastPaid, leftOf, type Link, paidOf, type Payment, refundedOf, type Row, rowOf, type State, stateOf } from "./invoice";
import { digitsOf, toDecimal } from "./money";
import { isMixed, sumsOf, type Tax, type TaxSum } from "./sums";
import { invoiceText, plainWriter, type Sheet, standsText } from "./words";

/** `on`: the amount before tax that it is worked out on, only where the lines do not all have the same taxes. */
export interface TaxOut { name: string; /** In percent. */ rate: number; amount: number; on?: number }
export interface RateOut { name: string; rate: number }
export interface RowOut {
  id: string; number: string; client: string; date: string; due: string; currency: string;
  beforeTax: number; taxes: TaxOut[]; total: number; paid: number; left: number;
  state: State;
  /** The state in words, with how late it is or when it was paid. */
  stands: string;
  sentOn?: string; paidOn?: string; cancelledOn?: string; replacedBy?: Link;
  /** Only there with a credit note. `toGiveBack`: paid beyond what is owed since. */
  creditNotes?: CreditedOut[]; credited?: number; givenBack?: number; toGiveBack?: number;
}
export interface CreditedOut { id: string; number: string; date: string; total: number }
export interface LineOut { what: string; quantity: number; price: number; amount: number; /** Its own, in place of the invoice's. */ taxes?: RateOut[] }
export interface FromOut { title: string; name: string; address: string; taxLabel: string; taxNumber: string; howToPay: string; logo: string | null }
export interface InvoiceOut extends RowOut {
  clientAddress: string; clientTaxNumber: string;
  lines: LineOut[]; subtotal: number; discount: number; discountPercent: number | null; pricesIncludeTax: boolean;
  /** What the lines without taxes of their own have. Only there when some line has its own. */
  usualTaxes?: RateOut[];
  note: string;
  payments: Payment[];
  /** What was given back to the client. */
  refunds?: Payment[];
  from: FromOut;
  corrects?: Link;
  /** The repeating invoice that made it, and for which date. */
  repeat?: { id: string; on: string };
  /** The quote it was made from. */
  quote?: Link;
  /** The whole invoice as text, for an email. */
  text: string;
}
export interface WaitingOut { currency: string; total: number; count: number; overdue: number; overdueCount: number }

export const ratesOut = (taxes: readonly Tax[]): RateOut[] => taxes.map((t) => ({ name: t.name, rate: t.rate / 1000 }));
const ratesIn = (taxes: readonly RateOut[]): Tax[] => taxes.map((t) => ({ name: t.name, rate: Math.round(t.rate * 1000) }));
export const minorOf = (amount: number, code: string): number => Math.round(amount * 10 ** digitsOf(code));

export function rowOut(r: Row, today: string): RowOut {
  const dec = (n: number): number => toDecimal(n, r.currency), state = stateOf(r, today);
  return {
    id: r.id, number: r.number, client: r.client, date: r.date, due: r.due, currency: r.currency,
    beforeTax: dec(r.beforeTax), taxes: r.taxes.map((t) => ({ name: t.name, rate: t.rate / 1000, amount: dec(t.amount), ...(t.on === undefined ? {} : { on: dec(t.on) }) })), total: dec(r.total), paid: dec(paidOf(r)), left: dec(leftOf(r)),
    state, stands: standsText(r, today, plainWriter),
    ...(r.sent ? { sentOn: r.sent } : {}), ...(r.payments.length ? { paidOn: lastPaid(r) } : {}), ...(r.over ? { cancelledOn: r.over.on } : {}), ...(r.over?.by ? { replacedBy: r.over.by } : {}),
    ...(r.credited?.length ? { creditNotes: r.credited.map((c) => ({ id: c.id, number: c.number, date: c.date, total: dec(c.total) })), credited: dec(creditedOf(r)), ...(r.refunded?.length ? { givenBack: dec(refundedOf(r)) } : {}), ...(backOf(r) ? { toGiveBack: dec(backOf(r)) } : {}) } : {}),
  };
}

/** A row as the pure functions read it. Of the payments only their sum and the last day are left, which is all they look at. */
export const rowIn = (r: RowOut): Row => ({
  id: r.id, number: r.number, client: r.client, currency: r.currency, date: r.date, due: r.due, beforeTax: minorOf(r.beforeTax, r.currency),
  taxes: [], total: minorOf(r.total, r.currency), payments: r.paidOn ? [{ date: r.paidOn, amount: minorOf(r.paid, r.currency) }] : [],
  ...(r.sentOn ? { sent: r.sentOn } : {}), ...(r.cancelledOn ? { over: { on: r.cancelledOn, ...(r.replacedBy ? { by: r.replacedBy } : {}) } } : {}),
  ...(r.creditNotes ? { credited: r.creditNotes.map((c) => ({ ...c, total: minorOf(c.total, r.currency), beforeTax: 0, taxes: [] })) } : {}), ...(r.givenBack ? { refunded: [{ date: r.paidOn ?? r.date, amount: minorOf(r.givenBack, r.currency) }] } : {}),
});

/** `details`: what stands on a draft. An invoice that went out has its own. */
export function invoiceOut(inv: Invoice, details: Details, today: string): InvoiceOut {
  const sums = sumsOf(inv), row = rowOf(inv, sums), from = inv.from?.name ? inv.from : details, dec = (n: number): number => toDecimal(n, inv.currency);
  const out: InvoiceOut = {
    ...rowOut(row, today), clientAddress: inv.client.address, clientTaxNumber: inv.client.taxNumber,
    lines: inv.lines.map((l, i) => ({ what: l.what, quantity: l.quantity / 1000, price: dec(l.price), amount: dec(sums.lines[i] ?? 0), ...(l.taxes ? { taxes: ratesOut(l.taxes) } : {}) })),
    subtotal: dec(sums.subtotal), discount: dec(sums.discount), discountPercent: inv.discount && "percent" in inv.discount ? inv.discount.percent / 1000 : null, pricesIncludeTax: inv.inclusive, ...(inv.lines.some((l) => l.taxes) ? { usualTaxes: ratesOut(inv.taxes) } : {}),
    note: inv.note, payments: inv.payments.map((p) => ({ ...p, amount: dec(p.amount) })), ...(inv.refunds?.length ? { refunds: inv.refunds.map((p) => ({ ...p, amount: dec(p.amount) })) } : {}), from: { ...from }, ...(inv.corrects ? { corrects: inv.corrects } : {}), ...(inv.repeat ? { repeat: inv.repeat } : {}), ...(inv.quote ? { quote: inv.quote } : {}), text: "",
  };
  return { ...out, text: invoiceText(sheetIn(out), plainWriter) };
}

/** An answer as the paper and the text read it. */
export function sheetIn(o: InvoiceOut): Sheet {
  const minor = (n: number): number => minorOf(n, o.currency), usual = ratesIn(o.usualTaxes ?? []), own = o.lines.map((l) => ({ taxes: l.taxes && ratesIn(l.taxes) })), mixed = isMixed(own, usual);
  return {
    title: o.from.title, number: o.number, state: o.state, currency: o.currency, from: o.from, client: { name: o.client, address: o.clientAddress, taxNumber: o.clientTaxNumber },
    date: o.date, due: o.due, lines: o.lines.map((l, i) => ({ what: l.what, quantity: Math.round(l.quantity * 1000), price: minor(l.price), amount: minor(l.amount), ...(mixed ? { taxes: own[i]?.taxes ?? usual } : {}) })),
    subtotal: minor(o.subtotal), discount: minor(o.discount), discountRate: o.discountPercent === null ? null : Math.round(o.discountPercent * 1000),
    beforeTax: minor(o.beforeTax), taxes: o.taxes.map((t): TaxSum => ({ name: t.name, rate: Math.round(t.rate * 1000), amount: minor(t.amount), ...(t.on === undefined ? {} : { on: minor(t.on) }) })), inclusive: o.pricesIncludeTax, total: minor(o.total),
    payments: o.payments.map((p) => ({ date: p.date, amount: minor(p.amount) })),
    ...(o.creditNotes ? { credited: o.creditNotes.map((c) => ({ number: c.number, date: c.date, total: minor(c.total) })), refunded: (o.refunds ?? []).map((p) => ({ date: p.date, amount: minor(p.amount) })) } : {}), note: o.note, corrects: o.corrects?.number ?? null,
  };
}
