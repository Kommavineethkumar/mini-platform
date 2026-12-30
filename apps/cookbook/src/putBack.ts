// Taking a change back when other things were changed after it, on another device or by the Agent: only what that change did goes.
// `was` is how it stood before the change, `made` how the change left it, `now` how it stands. Pure.
import type { Line, Part } from "./shopping";

/** A value as text that does not depend on the order of its fields: Mini gives what is kept back in an order of its own. */
const textOf = (v: unknown): string => JSON.stringify(v, (_, x: unknown) => (typeof x === "object" && x !== null && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? "";
const same = (a: unknown, b: unknown): boolean => textOf(a) === textOf(b);
/** Those of `all` that are not in `less`, each taken off once. */
function without<T>(all: readonly T[], less: readonly T[]): T[] {
  const left = less.map(textOf);
  return all.filter((x) => { const i = left.indexOf(textOf(x)); if (i < 0) return true; left.splice(i, 1); return false; });
}

/** A list of things or words. What came since stays, what was changed since stays as it is, and nothing is put back twice (`name`). */
export function listBack<T>(was: readonly T[], made: readonly T[], now: readonly T[], key: (t: T) => string, name = key): T[] {
  if (same(made, now)) return [...was];
  const before = new Map(was.map((t) => [key(t), t])), after = new Map(made.map((t) => [key(t), t]));
  const out = now.flatMap((t) => { const a = before.get(key(t)), b = after.get(key(t)); return !b || !same(b, t) || same(a, b) ? [t] : a ? [a] : []; });
  const there = new Set(out.map(name));
  for (const [i, t] of was.entries()) if (!after.has(key(t)) && !there.has(name(t))) out.splice(Math.min(i, out.length), 0, t);
  return out;
}

/** One line of the shopping list: the amounts the change brought go, those it took come back, and what others added or ticked stays. */
export function lineBack(was: Line | undefined, made: Line | undefined, now: Line | undefined): Line | undefined {
  if (same(made, now)) return was;
  // It was taken off since, or put on again another way.
  if (!made || !now) return now;
  const parts: Part[] = [...without(was?.parts ?? [], made.parts), ...without(now.parts, without(made.parts, was?.parts ?? []))];
  if (!parts.length) return undefined;
  if (!was) return { ...now, parts };
  const { ticked: _now, ...rest } = now, ticked = made.ticked === now.ticked ? was.ticked : now.ticked;
  return { ...rest, name: made.name === now.name ? was.name : now.name, group: made.group === now.group ? was.group : now.group, parts, ...(ticked === undefined ? {} : { ticked }) };
}

/** Any other value: as it was, unless it is another one since. */
export const valueBack = <T>(was: T | undefined, made: T | undefined, now: T | undefined): T | undefined => (same(made, now) ? was : now);
