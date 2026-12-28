// What things on a shopping list cost, and where they are bought. Both are kept for the thing, not for its line: a list that is made
// from what is planned has them again next week, and when the plan needs more of it, the cost follows the amount. Pure.
import { type Cash, decimalsOf, fromDecimal, toDecimal } from "@mini/sdk/money";
import { currencyOf, isCurrency } from "@mini/types/currencies";
import { timesOf } from "./amount";
import { foodKey } from "./food";
import { readAmount } from "./ingredient";

/** `amount`: for how much of it that was, as the list wrote it ("700 g"). Empty when no amount was given. */
export interface Paid { minor: number; code: string; amount: string }
export interface Known { name: string; from?: string; paid?: Paid }
export type KnownOf = Record<string, Known>;
/** What a person says of a thing: `from` empty and `cost` null take it back. */
export interface Says { from?: string; cost?: { minor: number; code: string } | null }

export const FROM_MAX = 60;
/** Things that are remembered on one's own list. The one said longest ago makes room. */
export const KNOWN_MAX = 500;
const NAME_MAX = 80, AMOUNT_MAX = 500;

export const cashOf = (code: string): Cash => ({ code, scale: currencyOf(code).digits });
const flat = (s: string): string => s.trim().toLowerCase();

const isPaid = (v: unknown): v is Paid => {
  const p = v as Paid | null;
  return typeof p === "object" && p !== null && Number.isSafeInteger(p.minor) && p.minor > 0 && isCurrency(p.code) && typeof p.amount === "string" && p.amount.length <= AMOUNT_MAX;
};
export function isKnown(v: unknown): v is Known {
  const k = v as Known | null;
  return typeof k === "object" && k !== null && typeof k.name === "string" && !!k.name.trim() && k.name.length <= NAME_MAX
    && (k.from === undefined || (typeof k.from === "string" && !!k.from.trim() && k.from.length <= FROM_MAX)) && (k.paid === undefined || isPaid(k.paid)) && (k.from !== undefined || k.paid !== undefined);
}
/** Kept as a list, the one said last at its end. */
export const readKnown = (v: unknown): KnownOf => Object.fromEntries((Array.isArray(v) ? v : []).filter(isKnown).map(({ name, from, paid }) => [foodKey(name), { name, ...(from ? { from } : {}), ...(paid ? { paid: { minor: paid.minor, code: paid.code, amount: paid.amount } } : {}) }]));

/** What so much of it costs, going by what it cost before. Nothing when the two amounts cannot be compared: 2 tins say nothing of 500 g. */
export function costFor(amount: string, paid: Paid | undefined): { minor: number; code: string } | undefined {
  if (!paid) return undefined;
  if (amount === paid.amount) return { minor: paid.minor, code: paid.code };
  const now = readAmount(amount), then = readAmount(paid.amount), times = now && then && now.size === then.size ? timesOf(now, then) : undefined;
  const minor = times === undefined ? 0 : Math.round(paid.minor * times);
  return minor > 0 && Number.isSafeInteger(minor) ? { minor, code: paid.code } : undefined;
}

/** Keeps what was said of a thing. `was`: the name it had until now, whose place and cost go along to a new one that has none yet. */
export function remember(known: KnownOf, name: string, amount: string, says: Says, was = name, max = KNOWN_MAX): void {
  const key = foodKey(name), had = known[key] ?? known[foodKey(was)], place = says.from?.trim();
  if (says.from === undefined && says.cost === undefined && (!had || known[key])) return;
  // The way it was written before, so that "metro" and "Metro" are one place.
  const from = says.from === undefined ? had?.from : place && (Object.values(known).find((k) => k.from && flat(k.from) === flat(place))?.from ?? place);
  const paid = says.cost === undefined ? had?.paid : says.cost ? { ...says.cost, amount } : undefined;
  delete known[key];
  if (from || paid) known[key] = { name, ...(from ? { from } : {}), ...(paid ? { paid } : {}) };
  for (const old of Object.keys(known).slice(0, Math.max(0, Object.keys(known).length - max))) delete known[old];
}

/** Places that are named already, the one with the most things first. */
export function placesOf(known: KnownOf): string[] {
  const n = new Map<string, number>();
  for (const k of Object.values(known)) if (k.from) n.set(k.from, (n.get(k.from) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([p]) => p);
}

/** What was given as a number, or in words why it cannot be kept. */
export function costOf(cost: number, code: string): { minor: number; code: string } | { help: string } {
  const minor = fromDecimal(cost, cashOf(code));
  return minor === null || minor <= 0 ? { help: `A cost is an amount above 0 with at most ${decimalsOf(cashOf(code))} decimals.` } : { minor, code };
}

// ------------------------------------------------------------------ adding up

export interface Priced { ticked: boolean; from?: string; cost?: number; currency?: string }
/** Cost and place of one thing as an answer says them. */
export function costOut(amount: string, known: Known | undefined): Pick<Priced, "from" | "cost" | "currency"> {
  const c = costFor(amount, known?.paid);
  return { ...(known?.from ? { from: known.from } : {}), ...(c ? { cost: toDecimal(c.minor, cashOf(c.code)), currency: c.code } : {}) };
}

type Say = (minor: number, code: string) => string;
/** "$42", or "$42 + €5" where costs were written in more than one currency. Empty without any. */
export function sumText(items: readonly Priced[], say: Say): string {
  const sums = new Map<string, number>();
  for (const { cost, currency } of items) if (cost !== undefined && currency) sums.set(currency, (sums.get(currency) ?? 0) + Math.round(cost * 10 ** cashOf(currency).scale));
  return [...sums].map(([code, minor]) => say(minor, code)).join(" + ");
}
/** "About $42 for 8 of 10 things, $30 of it still to buy". Empty while nothing has a cost. */
export function totalText(items: readonly Priced[], say: Say): string {
  const all = sumText(items, say), n = items.filter((i) => i.cost !== undefined).length, left = sumText(items.filter((i) => !i.ticked), say);
  return all && `About ${all}${n < items.length ? ` for ${n} of ${items.length} things` : " in all"}${left && left !== all ? `, ${left} of it still to buy` : ""}`;
}

export interface Place<T> { id: string; name: string; from?: string; items: T[] }
/** The list by where things are bought, what is ticked at the end of each. What has no place comes last. */
export function byPlace<T extends Priced>(groups: readonly { items: readonly T[] }[]): Place<T>[] {
  const places = new Map<string, Place<T>>();
  for (const i of groups.flatMap((g) => g.items)) {
    const id = i.from ? `from:${flat(i.from)}` : "from", p = places.get(id) ?? { id, name: i.from ?? "No place yet", ...(i.from ? { from: i.from } : {}), items: [] };
    p.items.push(i); places.set(id, p);
  }
  return [...places.values()].map((p) => ({ ...p, items: [...p.items.filter((i) => !i.ticked), ...p.items.filter((i) => i.ticked)] })).sort((a, b) => Number(!a.from) - Number(!b.from) || a.name.localeCompare(b.name));
}
