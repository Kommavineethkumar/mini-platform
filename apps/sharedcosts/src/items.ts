// A bill split by who had what. Each item is shared equally between those who had it, and what the bill comes to beyond the items
// (tax, a tip, a discount) goes by how much each had. The cost itself is kept as split by exact amounts, with the items beside it: so
// the parts always add up, and an older version that knows no items still reads the same cost. Pure.
import type { Share } from "./group";
import { MAX_MINOR } from "./money";
import { shareOut } from "./split";

/** `amount` in minor units of the cost's own currency; `for`: the ids of who had it. */
export interface Item { what: string; amount: number; for: string[] }
export const ITEMS_MAX = 40;
export const ITEM_MAX = 60;

export const sumOf = (items: readonly Pick<Item, "amount">[]): number => items.reduce((n, i) => n + i.amount, 0);

/** What each pays of a bill of `amount`. It follows from the items alone, so it is the same wherever it is worked out. */
export function sharesOf(items: readonly Item[], amount: number): Share[] {
  const had = new Map<string, number>();
  // Whose turn it is to take an extra cent moves on with each item.
  items.forEach((item, i) => { for (const [k, n] of shareOut(item.amount, item.for.map(() => 1), i).entries()) { const id = item.for[k] ?? ""; had.set(id, (had.get(id) ?? 0) + n); } });
  const each = [...had], parts = shareOut(amount, each.map(([, n]) => n));
  return each.flatMap(([id], i): Share[] => ((parts[i] ?? 0) > 0 ? [[id, parts[i] ?? 0]] : []));
}

/** Items as kept, or null when they are not the ones the cost was split by: an older version may have changed the split since. */
export function readItems(v: unknown, known: ReadonlySet<string>, amount: number, of: readonly Share[]): Item[] | null {
  if (!Array.isArray(v) || !v.length || v.length > ITEMS_MAX) return null;
  const items: Item[] = [];
  for (const x of v as unknown[]) {
    const { what, amount: n, for: who } = (typeof x === "object" && x !== null ? x : {}) as Record<string, unknown>;
    if (typeof what !== "string" || !what.trim() || typeof n !== "number" || !Number.isSafeInteger(n) || n <= 0 || n > MAX_MINOR || !Array.isArray(who) || !who.length) return null;
    const ids = who.filter((id): id is string => typeof id === "string" && known.has(id));
    if (ids.length !== who.length || new Set(ids).size !== ids.length) return null;
    items.push({ what: what.slice(0, ITEM_MAX), amount: n, for: ids });
  }
  const parts = new Map(sharesOf(items, amount));
  return parts.size === of.length && of.every(([id, n]) => parts.get(id) === n) ? items : null;
}
