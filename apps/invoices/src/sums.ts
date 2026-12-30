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

/** Lines with the same taxes, taken together. */
export interface Group {
  /** The same for the same taxes, whatever order they stand in. */
  key: string;
  /** Which lines: 0 is the first. */
  lines: number[];
  /** What they come to, their part of the discount, and what is left to work the taxes out on. */
  sum: number; off: number; left: number;
  taxes: Tax[]; amounts: number[];
  /** Before tax. */
  before: number;
}

export function groupsOf({ lines: given, discount: off, taxes: usual, inclusive }: Priced): Group[] {
  const lines = given.map(lineAmount), subtotal = add(lines), byKey = new Map<string, { taxes: readonly Tax[]; lines: number[] }>();
  const discount = !off ? 0 : Math.min(subtotal, "percent" in off ? share(subtotal, off.percent, HUNDRED) : off.amount);
  for (const [i, l] of given.entries()) { const taxes = l.taxes ?? usual, key = setKey(taxes), group = byKey.get(key); if (group) group.lines.push(i); else byKey.set(key, { taxes, lines: [i] }); }
  if (!byKey.size) byKey.set(setKey(usual), { taxes: usual, lines: [] });
  // In an order that is not that of the lines: moving a line changes no amount.
  const all = [...byKey].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, g]) => ({ key, ...g, sum: add(g.lines.map((i) => lines[i] ?? 0)) })), offs = shareOut(discount, all.map((g) => g.sum));
  return all.map((g, i) => {
    const part = offs[i] ?? 0, left = g.sum - part, under = inclusive ? HUNDRED + add(g.taxes.map((t) => t.rate)) : HUNDRED, amounts = g.taxes.map((t) => share(left, t.rate, under));
    return { key: g.key, lines: g.lines, sum: g.sum, off: part, left, taxes: g.taxes.map((t) => ({ name: t.name, rate: t.rate })), amounts, before: inclusive ? left - add(amounts) : left };
  });
}

/** The taxes of all groups. With more than one there is an entry for each tax with what it is on, the invoice's own first; two of the same name and rate on one line stay two. */
export function taxSums(groups: readonly Pick<Group, "taxes" | "amounts" | "before">[], usual: readonly Tax[]): TaxSum[] {
  const [only, more] = groups;
  if (only && !more) return only.taxes.map((t, i) => ({ ...t, amount: only.amounts[i] ?? 0 }));
  const all = new Map<string, Required<TaxSum>>(), nth = (list: readonly Tax[], i: number): string => { const key = taxKey(list[i] as Tax); return `${list.slice(0, i).filter((t) => taxKey(t) === key).length} ${key}`; };
  for (const g of groups) for (const [i, t] of g.taxes.entries()) { const key = nth(g.taxes, i), was = all.get(key); all.set(key, { ...(was ?? t), amount: (was?.amount ?? 0) + (g.amounts[i] ?? 0), on: (was?.on ?? 0) + g.before }); }
  const first = usual.map((_t, i) => nth(usual, i)), at = (key: string): number => { const i = first.indexOf(key); return i < 0 ? first.length : i; };
  return [...all].sort(([a, x], [b, y]) => at(a) - at(b) || y.rate - x.rate || (a < b ? -1 : 1)).map(([, t]) => t);
}

/** What some groups come to: those of an invoice, or what a credit note takes back of each. */
export function totalOf(groups: readonly Pick<Group, "taxes" | "amounts" | "before" | "off">[], usual: readonly Tax[]): Pick<Sums, "discount" | "beforeTax" | "taxes" | "tax" | "total"> {
  const tax = add(groups.flatMap((g) => g.amounts)), beforeTax = add(groups.map((g) => g.before));
  return { discount: add(groups.map((g) => g.off)), beforeTax, taxes: taxSums(groups, usual), tax, total: beforeTax + tax };
}

export function sumsOf(p: Priced): Sums {
  const lines = p.lines.map(lineAmount);
  return { lines, subtotal: add(lines), ...totalOf(groupsOf(p), p.taxes) };
}
