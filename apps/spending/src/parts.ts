// A month that is more than one stored value holds is kept in several: the first under the month's own key, as every month always
// was, and `more` in it says how many there are; the others beside it under `month:2026-12:2` and so on. Each entry stays in the
// one it was in, so a change writes only those it touches. Pure.
import { type Entry, newestFirst, readMonth } from "./book";
import { PART_BYTES } from "./limits";
import type { Cash } from "./money";

export { PART_BYTES };
export const MONTH = "month:";
const PARTS_MAX = 40;

/** How much room a value takes in storage. */
export const bytesOf = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v) ?? "").byteLength;

export const partKey = (month: string, part: number): string => `${MONTH}${month}${part ? `:${part + 1}` : ""}`;

/** The keys of a month's other values, by what the first one says. */
export function moreKeys(first: unknown, month: string): string[] {
  const n = typeof first === "object" && first !== null ? (first as { more?: unknown }).more : undefined;
  return typeof n === "number" && Number.isInteger(n) && n > 1 ? Array.from({ length: Math.min(n, PARTS_MAX) - 1 }, (_x, i) => partKey(month, i + 1)) : [];
}

/** The entries of a month from all its values, and each value's own by its key. */
export function readParts(values: Record<string, unknown>, month: string, cash: Cash): { entries: Entry[]; parts: Entry[][] } {
  const parts = [partKey(month, 0), ...moreKeys(values[partKey(month, 0)], month)].map((key) => readMonth(values[key], month, cash));
  const [only = []] = parts;
  // Another window may write between the two reads: an entry that moved meanwhile is still one.
  return { parts, entries: parts.length === 1 ? [...only] : [...new Map(parts.flat().map((e) => [e.id, e])).values()].sort(newestFirst) };
}

/** Puts the entries into as few values as it needs: all into one when they fit, else each where it was, and the others where there is room.
 *  `before`: for one that comes back, the value it was in then, which is the first to be asked. */
export function spread(entries: readonly Entry[], was: ReadonlyMap<string, number>, before: ReadonlyMap<string, number> = new Map()): Entry[][] {
  const sized = entries.map((e) => ({ e, size: bytesOf(e) + 1 }));
  if (sized.reduce((n, x) => n + x.size, 0) <= PART_BYTES) return [[...entries]];
  const parts: Entry[][] = [[]], room = [PART_BYTES];
  const put = (e: Entry, size: number, at: number): void => {
    while (parts.length <= at) { parts.push([]); room.push(PART_BYTES); }
    parts[at]?.push(e);
    room[at] = (room[at] ?? 0) - size;
  };
  const others = sized.filter(({ e, size }) => {
    const at = was.get(e.id);
    if (at === undefined || size > (room[at] ?? PART_BYTES)) return true;
    put(e, size, at);
    return false;
  });
  for (const { e, size } of others) {
    const then = before.get(e.id), at = then !== undefined && (room[then] ?? PART_BYTES) >= size ? then : room.findIndex((r) => r >= size);
    put(e, size, at < 0 ? parts.length : at);
  }
  while (parts.length > 1 && !parts[parts.length - 1]?.length) parts.pop();
  return parts.map((p) => p.sort(newestFirst));
}
