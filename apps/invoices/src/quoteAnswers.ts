// What the actions about quotes answer with, made from the answers about invoices: the same amounts and names, without what a quote does
// not have (a due day, payments, something left to pay). `quoteSheet` is the quote on paper. Pure.
import { type InvoiceOut, invoiceOut, rowOut, sheetIn, type TaxOut } from "./answers";
import type { Details, Link, Row } from "./invoice";
import { type Answer, asInvoice, invoiceFrom, lateBy, type Quote, type QuoteRow, quoteRowOf, quoteStands, type QuoteState, quoteState } from "./quote";
import { invoiceText, plainWriter, type Sheet } from "./words";

export interface QuoteRowOut {
  id: string; number: string; client: string; date: string; until: string; currency: string;
  beforeTax: number; taxes: TaxOut[]; total: number;
  state: QuoteState;
  /** The state in words, with its day. */
  stands: string;
  sentOn?: string; answeredOn?: string; reason?: string; /** Days after its last one that it was accepted. */ daysLate?: number; replacedBy?: Link;
  /** The invoice that was made from it. */
  invoice?: Link;
  /** That invoice was cancelled, so nothing is owed for the quote. */
  invoiceCancelled?: true;
  /** The number of the invoice that was made from it and deleted since. */
  invoiceDeleted?: string;
}
type Shared = "clientAddress" | "clientTaxNumber" | "lines" | "subtotal" | "discount" | "discountPercent" | "pricesIncludeTax" | "usualTaxes" | "note" | "from" | "corrects";
export interface QuoteOut extends QuoteRowOut, Pick<InvoiceOut, Shared> {
  opening: string; terms: string; showHowToPay: boolean;
  /** The whole quote as text, for an email. */
  text: string;
}

export function quoteRowOut(q: QuoteRow, invoices: readonly Row[], today: string): QuoteRowOut {
  const { beforeTax, taxes, total } = rowOut({ ...q, due: q.until, payments: [], over: undefined }, today), late = lateBy(q), invoice = invoiceFrom(q, invoices), over = invoice && invoices.find((r) => r.id === invoice.id)?.over;
  return {
    id: q.id, number: q.number, client: q.client, date: q.date, until: q.until, currency: q.currency, beforeTax, taxes, total, state: quoteState(q, today), stands: quoteStands(q, today),
    ...(q.sent ? { sentOn: q.sent } : {}), ...(q.answer ? { answeredOn: q.answer.on } : {}), ...(q.answer?.why ? { reason: q.answer.why } : {}), ...(late ? { daysLate: late } : {}), ...(q.over ? { replacedBy: q.over.by } : {}),
    ...(invoice ? { invoice, ...(over && !over.by ? { invoiceCancelled: true as const } : {}) } : q.became ? { invoiceDeleted: q.became.number } : {}),
  };
}

export function quoteOut(q: Quote, details: Details, invoices: readonly Row[], today: string): QuoteOut {
  const { clientAddress, clientTaxNumber, lines, subtotal, discount, discountPercent, pricesIncludeTax, usualTaxes, note, from, corrects } = invoiceOut(asInvoice(q), details, today);
  const out: QuoteOut = {
    ...quoteRowOut(quoteRowOf(q), invoices, today), clientAddress, clientTaxNumber, lines, subtotal, discount, discountPercent, pricesIncludeTax, ...(usualTaxes ? { usualTaxes } : {}), note, from: { ...from, title: "Quote" }, ...(corrects ? { corrects } : {}),
    opening: q.opening, terms: q.terms, showHowToPay: q.pay, text: "",
  };
  return { ...out, text: invoiceText(quoteSheet(out), plainWriter) };
}

/** An answer as the paper and the text read it. */
export const quoteSheet = (o: QuoteOut): Sheet => ({
  ...sheetIn({ ...o, due: o.until, paid: 0, left: o.total, payments: [], state: o.state === "replaced" ? "replaced" : "waiting" }), quote: { opening: o.opening, terms: o.terms, pay: o.showHowToPay },
});
/** An answer as the pure functions of quote.ts read it. */
export const standsIn = (o: Pick<QuoteRowOut, "sentOn" | "answeredOn" | "state" | "until" | "replacedBy" | "date" | "reason" | "invoice" | "invoiceDeleted">): Pick<QuoteRow, "sent" | "answer" | "until" | "over"> => {
  const is: Answer | null = o.state === "accepted" || o.state === "declined" ? o.state : null;
  return { until: o.until, ...(o.sentOn ? { sent: o.sentOn } : {}), ...(is && o.answeredOn ? { answer: { is, on: o.answeredOn } } : {}), ...(o.replacedBy ? { over: { on: o.date, by: o.replacedBy } } : {}) };
};
