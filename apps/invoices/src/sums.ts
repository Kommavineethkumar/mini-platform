// What an invoice comes to. Whole numbers of the currency's smallest part throughout, so the columns on the paper always add up:
//
// - a line is quantity × price, rounded to the smallest part (a half goes up);
// - the discount, when it is a percentage, is taken from the sum of the lines and rounded once;
// - each tax is worked out once on the total after the discount, not line by line, and rounded once; two taxes are worked out on
//   the same amount, so two equal rates (9 % and 9 %) are always the same amount;
// - with prices that include tax, each tax is its share of that total and what is left is the amount before tax;
// - lines with taxes of their own: the lines with the same taxes are taken together, the discount is shared out over these groups by what
//   each comes to, down to the last smallest part, and each tax is worked out once in each group. One group is all of the above.
//
// Which taxes there are, what they are called and how high they are is the person's to say. Pure.
import { QUANTITY_PARTS, RATE_PARTS, share } from "./money";

export interface Line { what: string; /** Thousandths. */ quantity: number; /** Of one, in smallest parts. */ price: number; /** In place of the invoice's: none, one or two. Without it the invoice's are on it. */ taxes?: Tax[] }
/** `rate` in thousandths of a percent. */
export interface Tax { name: string; rate: number }
/** What a tax comes to. `on`: the amount it was worked out on, only where the lines do not all have the same taxes. */
export interface TaxSum extends Tax { amount: number; on?: number }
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
  taxes: TaxSum[];
  tax: number;
  total: number;
}

const HUNDRED = 100 * RATE_PARTS;
const add = (all: readonly number[]): number => all.reduce((n, x) => n + x, 0);

export const lineAmount = (l: Pick<Line, "quantity" | "price">): number => share(l.quantity, l.price, QUANTITY_PARTS);

/** The same tax, however its name is typed. */
export const taxKey = (t: Tax): string => `${t.name.toLowerCase()} ${t.rate}`;
const setKey = (taxes: readonly Tax[]): string => JSON.stringify(taxes.map(taxKey).sort());
/** Whether lines have different taxes: only then the paper says which line has which. */
export const isMixed = (lines: readonly Pick<Line, "taxes">[], usual: readonly Tax[]): boolean => new Set(lines.map((l) => setKey(l.taxes ?? usual))).size > 1;

/** `whole` shared out by `sizes`, which it is no more than together: rounded down, and what is left over goes to those that lost the most. */
export function shareOut(whole: number, sizes: readonly number[]): number[] {
  const all = BigInt(add(sizes)), parts = sizes.map((n) => { const top = BigInt(whole) * BigInt(n); return all ? { part: Number(top / all), lost: top % all } : { part: 0, lost: 0n }; });
  let over = all ? whole - add(parts.map((p) => p.part)) : 0;
  for (const p of [...parts].sort((a, b) => (a.lost === b.lost ? 0 : a.lost > b.lost ? -1 : 1))) if (over > 0) { p.part++; over--; }
  return parts.map((p) => p.part);
}

/** The taxes on `left`, each worked out once. */
function taxed(left: number, rates: readonly Tax[], inclusive: boolean): TaxSum[] {
  const under = inclusive ? HUNDRED + add(rates.map((t) => t.rate)) : HUNDRED;
  return rates.map((t) => ({ name: t.name, rate: t.rate, amount: share(left, t.rate, under) }));
}

export function sumsOf({ lines: given, discount: off, taxes: usual, inclusive }: Priced): Sums {
  const lines = given.map(lineAmount), subtotal = add(lines);
  const discount = !off ? 0 : Math.min(subtotal, "percent" in off ? share(subtotal, off.percent, HUNDRED) : off.amount);
  const left = subtotal - discount, byKey = new Map<string, { rates: readonly Tax[]; sum: number }>();
  for (const [i, l] of given.entries()) {
    const rates = l.taxes ?? usual, key = setKey(rates), group = byKey.get(key) ?? { rates, sum: 0 };
    group.sum += lines[i] ?? 0;
    byKey.set(key, group);
  }
  // In an order that is not that of the lines: moving a line changes no amount.
  const groups = [...byKey].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, g]) => g);
  const taxes = groups.length > 1 ? together(groups, shareOut(discount, groups.map((g) => g.sum)), usual, inclusive) : taxed(left, groups[0]?.rates ?? usual, inclusive);
  const tax = add(taxes.map((t) => t.amount));
  return { lines, subtotal, discount, beforeTax: inclusive ? left - tax : left, taxes, tax, total: inclusive ? left : left + tax };
}

/** One entry for each tax there is in the groups, the invoice's own first. Two of the same name and rate on one line stay two. */
function together(groups: readonly { rates: readonly Tax[]; sum: number }[], off: readonly number[], usual: readonly Tax[], inclusive: boolean): TaxSum[] {
  const all = new Map<string, Required<TaxSum>>(), nth = (list: readonly Tax[], i: number): string => { const key = taxKey(list[i] as Tax); return `${list.slice(0, i).filter((t) => taxKey(t) === key).length} ${key}`; };
  for (const [i, g] of groups.entries()) {
    const left = g.sum - (off[i] ?? 0), taxes = taxed(left, g.rates, inclusive), on = inclusive ? left - add(taxes.map((t) => t.amount)) : left;
    for (const [k, t] of taxes.entries()) { const key = nth(taxes, k), was = all.get(key); all.set(key, { ...(was ?? t), amount: (was?.amount ?? 0) + t.amount, on: (was?.on ?? 0) + on }); }
  }
  const first = usual.map((_t, i) => nth(usual, i)), at = (key: string): number => { const i = first.indexOf(key); return i < 0 ? first.length : i; };
  return [...all].sort(([a, x], [b, y]) => at(a) - at(b) || y.rate - x.rate || (a < b ? -1 : 1)).map(([, t]) => t);
}
