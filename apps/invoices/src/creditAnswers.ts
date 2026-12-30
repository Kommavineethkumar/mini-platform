// What the actions about credit notes answer with, made like the answers about invoices, and a credit note on paper. Pure.
import { type FromOut, type LineOut, type RateOut, ratesOut, sheetIn, type TaxOut } from "./answers";
import { type CreditNote, creditSums } from "./credit";
import type { CreditRow } from "./creditStore";
import type { Link } from "./invoice";
import { toDecimal } from "./money";
import { invoiceText, plainWriter, type Sheet } from "./words";

export interface CreditRowOut { id: string; number: string; date: string; client: string; currency: string; total: number; invoice: Link }
export interface CreditOut extends CreditRowOut {
  clientAddress: string; clientTaxNumber: string;
  lines: LineOut[]; subtotal: number; discount: number; discountPercent: number | null; pricesIncludeTax: boolean;
  /** What the lines without taxes of their own have. Only there when some line has its own. */
  usualTaxes?: RateOut[];
  beforeTax: number; taxes: TaxOut[];
  reason: string;
  from: FromOut;
  /** The whole credit note as text, for an email. */
  text: string;
}

export const creditRowOut = (c: CreditRow): CreditRowOut => ({ id: c.id, number: c.number, date: c.date, client: c.invoice.client, currency: c.invoice.currency, total: toDecimal(c.total, c.invoice.currency), invoice: { id: c.invoice.id, number: c.invoice.number } });

export function creditOut(c: CreditNote): CreditOut {
  const sums = creditSums(c), dec = (n: number): number => toDecimal(n, c.currency);
  const out: CreditOut = {
    id: c.id, number: c.number, date: c.date, client: c.client.name, currency: c.currency, total: dec(sums.total), invoice: c.invoice, clientAddress: c.client.address, clientTaxNumber: c.client.taxNumber,
    lines: c.lines.map((l) => ({ what: l.what, quantity: l.quantity / 1000, price: dec(l.price), amount: dec(l.amount), ...(l.taxes ? { taxes: ratesOut(l.taxes) } : {}) })),
    subtotal: dec(sums.subtotal), discount: dec(sums.discount), discountPercent: c.discount && "percent" in c.discount ? c.discount.percent / 1000 : null, pricesIncludeTax: c.inclusive,
    ...(c.lines.some((l) => l.taxes) ? { usualTaxes: ratesOut(c.taxes) } : {}), beforeTax: dec(sums.beforeTax), taxes: sums.taxes.map((t) => ({ name: t.name, rate: t.rate / 1000, amount: dec(t.amount), ...(t.on === undefined ? {} : { on: dec(t.on) }) })),
    reason: c.reason, from: { ...c.from, title: "Credit note" }, text: "",
  };
  return { ...out, text: invoiceText(creditSheet(out), plainWriter) };
}

/** An answer as the paper and the text read it. */
export const creditSheet = (o: CreditOut): Sheet => ({
  ...sheetIn({ ...o, due: o.date, paid: 0, left: 0, payments: [], note: "", state: "paid", stands: "" }), credit: { invoice: o.invoice.number, reason: o.reason },
});
