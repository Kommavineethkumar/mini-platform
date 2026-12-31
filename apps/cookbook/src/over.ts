// What is written over a stored record. What a change left alone stays as it stands in storage, also what this Cookbook does not know
// or cannot read. Pure.
type Row = Record<string, unknown>;
const isObj = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** `was`: what was read from `stored` before the change. In the order it is stored in, so that what did not change is not written. */
export function over<T extends object>(stored: unknown, was: T | undefined, now: T): T {
  if (!isObj(stored) || !was) return now;
  const before = was as Row, after = now as Row, out: Row = {};
  for (const [k, v] of Object.entries(stored)) if (same(before[k], after[k])) out[k] = v; else if (k in after) out[k] = after[k];
  for (const [k, v] of Object.entries(after)) if (!(k in out)) out[k] = v;
  return out as T;
}
/** The rows of a list, each over the one with its id. */
export function rowsOver<T extends { id: string }>(stored: readonly unknown[], was: (id: string) => T | undefined, now: readonly T[]): T[] {
  const raw = new Map(stored.map((r) => [isObj(r) ? r.id : undefined, r]));
  return now.map((r) => over(raw.get(r.id), was(r.id), r));
}
/** What stands beside the lists in a stored value. */
export const beside = (stored: unknown, lists: readonly string[]): Row => Object.fromEntries(Object.entries(isObj(stored) ? stored : {}).filter(([k]) => !lists.includes(k)));
