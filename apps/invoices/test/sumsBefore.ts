// How every invoice was added up before a line could have taxes of its own, kept as it was, to hold the sums of now to it (lineTaxes.test.ts).
// What an invoice comes to. Whole numbers of the currency's smallest part throughout, so the columns on the paper always add up:
//
// - a line is quantity × price, rounded to the smallest part (a half goes up);
// - the discount, when it is a percentage, is taken from the sum of the lines and rounded once;
// - each tax is worked out once on the total after the discount, not line by line, and rounded once; two taxes are worked out on
//   the same amount, so two equal rates (9 % and 9 %) are always the same amount;
// - with prices that include tax, each tax is its share of that total and what is left is the amount before tax.
//
// Which taxes there are, what they are called and how high they are is the person's to say. Pure.
import { QUANTITY_PARTS, RATE_PARTS, share } from "../src/money";

export interface Line { what: string; /** Thousandths. */ quantity: number; /** Of one, in smallest parts. */ price: number }
/** `rate` in thousandths of a percent. */
export interface Tax { name: string; rate: number }
/** Off the sum of the lines: a share of it (thousandths of a percent) or an amount. */
export type Discount = { percent: number } | { amount: number };
export interface Priced { lines: readonly Line[]; discount?: Discount; taxes: readonly Tax[]; /** The prices have the taxes in them. */ inclusive: boolean }

export interface Sums {
  /** What each line comes to. */
  lines: number[];
  subtotal: number;
  /** What the discount takes off, 0 or above. */
  discount: number;
  beforeTax: number;
  taxes: { name: string; rate: number; amount: number }[];
  tax: number;
  total: number;
}

const HUNDRED = 100 * RATE_PARTS;
const add = (all: readonly number[]): number => all.reduce((n, x) => n + x, 0);

export const lineAmount = (l: Pick<Line, "quantity" | "price">): number => share(l.quantity, l.price, QUANTITY_PARTS);

export function sumsOf({ lines: given, discount: off, taxes: rates, inclusive }: Priced): Sums {
  const lines = given.map(lineAmount), subtotal = add(lines);
  const discount = !off ? 0 : Math.min(subtotal, "percent" in off ? share(subtotal, off.percent, HUNDRED) : off.amount);
  const left = subtotal - discount, under = inclusive ? HUNDRED + add(rates.map((t) => t.rate)) : HUNDRED;
  const taxes = rates.map((t) => ({ ...t, amount: share(left, t.rate, under) })), tax = add(taxes.map((t) => t.amount));
  return { lines, subtotal, discount, beforeTax: inclusive ? left - tax : left, taxes, tax, total: inclusive ? left : left + tax };
}
