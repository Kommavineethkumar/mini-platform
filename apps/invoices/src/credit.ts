// A credit note: it takes back all or a part of an invoice that was sent, line by line. What it comes to is worked out from what the invoice
// came to and from what earlier credit notes took back: a part of a line takes its part of the discount and of each tax with it, and what
// takes back the last of something takes all that is left of it. So no credit note goes below nothing, all of them together are never more
// than the invoice, and once every line is taken back they are the invoice to the last cent, also when one in between was deleted. Pure.
import { isCurrency } from "@mini/types/currencies";
import { isDay } from "./days";
import { type Credited, type Details, isObj, type Link, listOf, type Party, readDetails, readInvoice, readTaxes } from "./invoice";
import { share } from "./money";
import { type Discount, groupsOf, lineAmount, type Priced, type Tax, totalOf } from "./sums";

export const REASON_MAX = 200;

/** `at`: which line of the invoice, 0 is the first. */
export interface CreditLine { at: number; what: string; quantity: number; price: number; amount: number; taxes?: Tax[] }
/** What it takes back of the lines with the same taxes, beside what stands on the lines. `key`: which group of the invoice (sums.ts). */
export interface CreditPart { key: string; taxes: Tax[]; off: number; amounts: number[]; before: number }
export interface CreditNote {
  v: 1;
  id: string;
  number: string;
  invoice: Link;
  client: Party;
  currency: string;
  lines: CreditLine[];
  parts: CreditPart[];
  /** As on the invoice: what its discount is, and the taxes of the lines without their own. */
  discount?: Discount;
  taxes: Tax[];
  inclusive: boolean;
  date: string;
  reason: string;
  from: Details;
  /** It was printed or copied, so its number is known outside. */
  out?: true;
  /** Goes up with every change, as that of an invoice. */
  rev: number;
}
type Taken = Pick<CreditNote, "lines" | "parts">;

const add = (all: readonly number[]): number => all.reduce((n, x) => n + x, 0);
const between = (n: number, least: number, most: number): number => Math.max(least, Math.min(most, n));

/** How much of each line is not taken back yet, in thousandths. */
export const leftOfLines = (inv: Pick<Priced, "lines">, notes: readonly Pick<Taken, "lines">[]): number[] =>
  inv.lines.map((l, at) => Math.max(0, l.quantity - add(notes.flatMap((n) => n.lines.filter((x) => x.at === at).map((x) => x.quantity)))));

/** What it takes back to have `wanted` of each line back, after `notes`. Never wants more than `leftOfLines`. */
export function takeBack(inv: Priced, notes: readonly Taken[], wanted: readonly number[]): Taken {
  const rest = leftOfLines(inv, notes), had = inv.lines.map((_l, at) => add(notes.flatMap((n) => n.lines.filter((x) => x.at === at).map((x) => x.amount))));
  const amounts = inv.lines.map((l, at) => {
    const all = lineAmount(l), left = all - (had[at] ?? 0), want = wanted[at] ?? 0;
    return !want ? 0 : want === rest[at] ? left : between(share(all, l.quantity - (rest[at] ?? 0) + want, l.quantity) - (had[at] ?? 0), 0, left);
  });
  const parts = groupsOf(inv).filter((g) => g.lines.some((at) => wanted[at])).map((g): CreditPart => {
    const before = notes.flatMap((n) => n.parts.filter((p) => p.key === g.key)), sum = add(g.lines.map((at) => amounts[at] ?? 0)), sumLeft = g.sum - add(g.lines.map((at) => had[at] ?? 0)) - sum;
    const offLeft = g.off - add(before.map((p) => p.off)), off = sumLeft === 0 ? offLeft : between(share(g.off, g.sum - sumLeft, g.sum) - (g.off - offLeft), Math.max(0, offLeft - sumLeft), Math.min(sum, offLeft));
    const now = sum - off, left = sumLeft - (offLeft - off), taxLeft = g.amounts.map((t, i) => t - add(before.map((p) => p.amounts[i] ?? 0)));
    const taxes = g.amounts.map((t, i) => { const most = taxLeft[i] ?? 0; return left === 0 ? most : now === 0 ? 0 : between(share(t, g.left - left, g.left) - (t - most), 0, most); });
    // The tax is in the prices: what is left of them after it can be neither below nothing nor more than there is.
    if (inv.inclusive) {
      const beforeLeft = g.before - add(before.map((p) => p.before));
      let over = add(taxes) - now, under = now - beforeLeft - add(taxes);
      for (const i of taxes.keys()) {
        const less = between(over, 0, taxes[i] ?? 0), more = between(under, 0, (taxLeft[i] ?? 0) - (taxes[i] ?? 0));
        taxes[i] = (taxes[i] ?? 0) - less + more; over -= less; under -= more;
      }
    }
    return { key: g.key, taxes: g.taxes, off, amounts: taxes, before: inv.inclusive ? now - add(taxes) : now };
  });
  const lines = inv.lines.flatMap((l, at): CreditLine[] => (wanted[at] ? [{ at, what: l.what, quantity: wanted[at] ?? 0, price: l.price, amount: amounts[at] ?? 0, ...(l.taxes ? { taxes: l.taxes } : {}) }] : []));
  return { lines, parts };
}

export const creditSums = (n: Taken & Pick<Priced, "taxes">) => ({ subtotal: add(n.lines.map((l) => l.amount)), ...totalOf(n.parts, n.taxes) });
/** What the invoice keeps of a credit note, for everything that adds invoices up. */
export function creditedBy(n: CreditNote): Credited {
  const { beforeTax, taxes, total } = creditSums(n);
  return { id: n.id, number: n.number, date: n.date, beforeTax, taxes, total };
}

// ------------------------------------------------------------------ reading what is stored

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const whole = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0);

/** A stored credit note, or null for something that is none. */
export function readCredit(v: unknown): CreditNote | null {
  if (!isObj(v) || !text(v.id) || !text(v.number) || !isCurrency(v.currency) || !isDay(v.date) || !isObj(v.invoice) || !text(v.invoice.id) || !Array.isArray(v.lines) || !Array.isArray(v.parts)) return null;
  const inv = readInvoice({ ...v, due: v.date, payments: [] });
  if (!inv) return null;
  const { id, number, client, currency, discount, taxes, inclusive, date, rev } = inv;
  return {
    v: 1, id, number, invoice: { id: text(v.invoice.id), number: text(v.invoice.number) }, client, currency,
    lines: listOf(v.lines).map((l) => ({ at: whole(l.at), what: text(l.what), quantity: whole(l.quantity), price: whole(l.price), amount: whole(l.amount), ...(Array.isArray(l.taxes) ? { taxes: readTaxes(l.taxes) } : {}) })),
    parts: listOf(v.parts).map((p) => ({ key: text(p.key), taxes: readTaxes(p.taxes), off: whole(p.off), amounts: Array.isArray(p.amounts) ? p.amounts.map(whole) : [], before: whole(p.before) })),
    ...(discount ? { discount } : {}), taxes, inclusive, date, reason: text(v.reason), from: readDetails(v.from), ...(v.out === true ? { out: true as const } : {}), rev,
  };
}
