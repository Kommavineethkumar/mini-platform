// What is said about invoices: where one stands, what waits, and one invoice as plain text for an email. The worker and the
// view say the same things and only write amounts in their own way (`Writer`). Pure.
import { dueText, longDay, shortDay } from "./days";
import { backOf, creditedOf, dueOf, isOpen, lastPaid, leftOf, paidOf, type Row, type State, stateOf, type Waiting } from "./invoice";
import { digitsOf, needsCode, plainMoney, rateWords } from "./money";
import type { Tax, TaxSum } from "./sums";

export interface Writer {
  /** In a sentence: whole amounts without decimals. */
  say: (minor: number, code: string) => string;
  /** In a total: always the currency's own decimals. */
  full: (minor: number, code: string) => string;
  /** In a column under the currency's name: the number alone. */
  bare: (minor: number, code: string) => string;
  number: (n: number) => string;
}
const full = (minor: number, code: string): string => plainMoney(minor, code, digitsOf(code));
/** On the box that puts the end of the next month in place of a number of days. */
export const MONTH_END = "Due at the end of next month";
export const plainWriter: Writer = { say: (m, c) => plainMoney(m, c), full, bare: full, number: String };
/** The same beside amounts in the person's own currency, `home`: another one with that sign is written by its code. */
export const plainWriterFor = (home: string): Writer => ({ ...plainWriter, say: (m, c) => plainMoney(m, c, undefined, needsCode(c, home)), full: (m, c) => plainMoney(m, c, digitsOf(c), needsCode(c, home)) });

export const invoicesWord = (n: number): string => `${n} invoice${n === 1 ? "" : "s"}`;
/** "€20", "€20 and $5", "€20, $5 and £1" */
export const joined = (all: readonly string[]): string => (all.length < 3 ? all.join(" and ") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`);

/** "€4,200 and $300 to be paid", or what is so when nothing waits. */
export const waitingText = (all: readonly Waiting[], w: Writer): string => (all.length ? `${joined(all.map((x) => w.say(x.total, x.currency)))} to be paid` : "Nothing is waiting to be paid");
/** How much of it is late, and from how many invoices all of it is: "€1,200 overdue" and "3 invoices in all". */
export function overdueSum(all: readonly Waiting[], w: Writer): { late: string; rest: string } {
  const late = all.filter((x) => x.overdueCount), n = all.reduce((k, x) => k + x.overdueCount, 0), count = all.reduce((k, x) => k + x.count, 0);
  if (!n) return { late: "", rest: count ? `${invoicesWord(count)}, none overdue` : "" };
  return n === count ? { late: count === 1 ? "Overdue" : "All of it overdue", rest: invoicesWord(count) } : { late: `${joined(late.map((x) => w.say(x.overdue, x.currency)))} overdue`, rest: `${invoicesWord(count)} in all` };
}

export const STATE_NAME: Record<State, string> = { draft: "Draft", waiting: "Waiting to be paid", partly: "Partly paid", overdue: "Overdue", paid: "Paid", credited: "Credited", cancelled: "Cancelled", replaced: "Replaced" };

/** Where an invoice stands, in a few words: "Overdue 3 days", "Due 29 Dec, €200 of €500 paid", "Paid 3 Dec", "Draft". */
export function standsText(r: Row, today: string, w: Writer): string { return [whenText(r, today), partText(r, today, w), creditText(r, today, w)].filter(Boolean).join(", "); }

/** "Overdue 3 days", "Due 29 Dec", "Paid 3 Dec" */
export function whenText(r: Row, today: string): string {
  const s = stateOf(r, today);
  if (s === "draft") return "Draft";
  if (s === "paid") return r.payments.length ? `Paid ${shortDay(lastPaid(r), today)}` : "Nothing to pay";
  if (s === "credited") return `Credited ${shortDay(lastCredit(r), today)}`;
  if (!isOpen(s)) return s === "replaced" ? `Replaced by ${r.over?.by?.number}` : "Cancelled";
  return dueText(r.due, today);
}
/** "€200 of €500 paid", while more is to come. */
export const partText = (r: Row, today: string, w: Writer): string => (isOpen(stateOf(r, today)) && r.payments.length ? `${w.say(paidOf(r), r.currency)} of ${w.say(dueOf(r), r.currency)} paid` : "");
const lastCredit = (r: Row): string => (r.credited ?? []).map((c) => c.date).sort().pop() ?? "";
/** "€105 credited": a part of it that a credit note took back. */
export const creditedText = (r: Row, today: string, w: Writer): string => (r.credited?.length && !r.over && stateOf(r, today) !== "credited" ? `${w.say(creditedOf(r), r.currency)} credited` : "");
/** That, and what is to be given back: "€105 credited, €40 to give back". Nothing without a credit note. */
export const creditText = (r: Row, today: string, w: Writer): string => [creditedText(r, today, w), !r.over && backOf(r) ? `${w.say(backOf(r), r.currency)} to give back` : ""].filter(Boolean).join(", ");

// ------------------------------------------------------------------ one invoice

export interface PaperLine { what: string; quantity: number; price: number; amount: number; /** Which taxes are on it: on every line, or on none where all have the same. */ taxes?: Tax[] }
/** An invoice with everything that stands on it, amounts in smallest parts. */
export interface Sheet {
  title: string; number: string; state: State; currency: string;
  from: { name: string; address: string; taxLabel: string; taxNumber: string; howToPay: string };
  client: { name: string; address: string; taxNumber: string };
  date: string; due: string;
  lines: PaperLine[];
  subtotal: number; discount: number; /** Thousandths of a percent, when it is a share. */ discountRate: number | null;
  beforeTax: number; taxes: TaxSum[]; inclusive: boolean; total: number;
  payments: { date: string; amount: number }[];
  /** Its credit notes, and what was given back. Only there with one. */
  credited?: { number: string; date: string; total: number }[]; refunded?: { date: string; amount: number }[];
  note: string;
  /** The number of the one this takes the place of. */
  corrects: string | null;
  /** It is a quote: a price that holds until `due`, and nothing on it is owed. How to pay stands on it only with `pay`. */
  quote?: { opening: string; terms: string; pay: boolean };
  /** It is a credit note for the invoice of this number: nothing is to be paid on it. */
  credit?: { invoice: string; reason: string };
}

export const discountName = (rate: number | null): string => (rate === null ? "Discount" : `Discount ${rateWords(rate)}`);
/** "VAT 20%", and with lines that have different taxes "VAT 20% on 1,000.00". */
export const taxName = (t: TaxSum, s: Pick<Sheet, "currency">, w: Writer): string => `${t.name} ${rateWords(t.rate)}${t.on === undefined ? "" : ` on ${w.bare(t.on, s.currency)}`}`;
/** "VAT 5%", "CGST 9%, SGST 9%" */
export const taxesWords = (taxes: readonly Tax[]): string => taxes.map((t) => `${t.name} ${rateWords(t.rate)}`).join(", ") || "No tax";
/** The rows between the lines and the total: what they are called and what they come to. */
export function sumRows(s: Sheet, w: Writer): { label: string; amount: number; quiet?: boolean }[] {
  const discount = s.discount ? [{ label: discountName(s.discountRate), amount: -s.discount }] : [];
  if (s.inclusive || !s.taxes.length) return s.discount ? [{ label: "Subtotal", amount: s.subtotal }, ...discount] : [];
  return [{ label: "Subtotal", amount: s.subtotal }, ...discount, ...s.taxes.map((t) => ({ label: taxName(t, s, w), amount: t.amount }))];
}
/** What came after the total: credit notes, payments and what was given back, by day. With one of them the paper says what is still to pay. */
export function afterRows(s: Sheet): { label: string; amount: number }[] {
  const paid = s.payments.map((p) => ({ date: p.date, label: `Paid ${longDay(p.date)}`, amount: -p.amount }));
  if (!s.credited?.length) return paid;
  return [...s.credited.map((c) => ({ date: c.date, label: `Credit note ${c.number}, ${longDay(c.date)}`, amount: -c.total })), ...paid, ...(s.refunded ?? []).map((p) => ({ date: p.date, label: `Given back ${longDay(p.date)}`, amount: p.amount }))].sort((a, b) => a.date.localeCompare(b.date));
}
/** The last row, once something came after the total: what is still to pay, or what is to be given back. */
export const endRow = (s: Sheet): { label: string; amount: number } => (backOf(s) ? { label: "To be given back", amount: backOf(s) } : { label: "Still to pay", amount: leftOf(s) });
/** With prices that have the tax in them: the tax that is in the total. */
export const insideRows = (s: Sheet, w: Writer): { label: string; amount: number }[] =>
  (s.inclusive && s.taxes.length ? [{ label: "Total before tax", amount: s.beforeTax }, ...s.taxes.map((t) => ({ label: `${taxName(t, s, w)}${t.on === undefined ? " in the total" : ""}`, amount: t.amount }))] : []);

/** A few words for a client who has not paid in time, to paste into an email or a message. */
export function reminderText(s: Sheet, w: Writer): string {
  const money = (n: number): string => w.full(n, s.currency), left = leftOf(s), part = left < s.total;
  return [
    s.client.name ? `Hello ${s.client.name},` : "Hello,",
    `A reminder about invoice ${s.number} for ${money(s.total)}. It was due on ${longDay(s.due)}, and ${part ? `${money(left)} of it is still to be paid` : "it has not been paid yet"}.`,
    ...(s.from.howToPay ? [`How to pay:\n${s.from.howToPay}`] : []),
    "If you have paid it in the meantime, thank you, and please ignore this.",
    ...(s.from.name ? [s.from.name] : []),
  ].join("\n\n");
}

/** One invoice as text for an email or a message. */
export function invoiceText(s: Sheet, w: Writer): string {
  const money = (n: number): string => w.full(n, s.currency), left = leftOf(s);
  const lines = s.lines.map((l) => { const what = l.what || "Item", tax = l.taxes ? `, ${taxesWords(l.taxes)}` : ""; return l.quantity === 1000 ? `${what}: ${money(l.amount)}${tax}` : `${what}: ${w.number(l.quantity / 1000)} × ${money(l.price)} = ${money(l.amount)}${tax}`; });
  const parts = [
    [`${s.title} ${s.number}`, `Date: ${longDay(s.date)}`, ...(s.credit ? [`For invoice: ${s.credit.invoice}`] : [`${s.quote ? "Holds until" : "Due"}: ${longDay(s.due)}`]), ...(s.corrects ? [`Replaces ${s.corrects}`] : [])],
    s.from.name || s.from.address ? [`From: ${s.from.name}`.trim(), ...(s.from.address ? [s.from.address] : []), ...(s.from.taxNumber ? [`${s.from.taxLabel}: ${s.from.taxNumber}`] : [])] : [],
    s.client.name ? [`To: ${s.client.name}`, ...(s.client.address ? [s.client.address] : []), ...(s.client.taxNumber ? [`${s.from.taxLabel}: ${s.client.taxNumber}`] : [])] : [],
    s.quote?.opening ? [s.quote.opening] : [],
    lines,
    [...sumRows(s, w).map((r) => `${r.label}: ${money(r.amount)}`), `Total: ${money(s.total)}`, ...insideRows(s, w).map((r) => `${r.label}: ${money(r.amount)}`),
      ...afterRows(s).map((r) => `${r.label}: ${money(s.credited?.length ? r.amount : -r.amount)}`), ...(afterRows(s).length ? [`${endRow(s).label}: ${money(endRow(s).amount)}`] : [])],
    s.from.howToPay && left > 0 && !s.credit && (!s.quote || s.quote.pay) ? ["How to pay:", s.from.howToPay] : [],
    s.credit?.reason ? [`Reason: ${s.credit.reason}`] : [],
    s.quote?.terms ? ["Terms:", s.quote.terms] : [],
    s.note ? [s.note] : [],
  ];
  return parts.filter((p) => p.length).map((p) => p.join("\n")).join("\n\n");
}
