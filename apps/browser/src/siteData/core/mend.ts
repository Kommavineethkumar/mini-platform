// Finding the fields of a source in a set of data that stands somewhere else now. Wrong data is worse than none, so a field is taken only
// for a reason that can be named: its values are the ones it had, or the site calls it what it did and it is of the same kind. Pure.
import { alignFields, type DataSet } from "./find";
import type { Field, Row, Source } from "./types";
import { fold } from "./value";

/** Names Mini gave because the site had none say nothing about what a field is. */
const OWN_NAMES = /^(?:name|text|number|price|percent|date|link|yes or no|column \d+)(?: \d+)?$/i;
const NEAR = 2;

/** For each field of the source the field of the set that is it, or null when the set is not this data. */
export function matchFields(s: Pick<Source, "fields" | "look">, had: readonly Row[], set: Pick<DataSet, "fields" | "rows">): Record<string, string> | null {
  const as = had.length ? alignFields({ fields: s.fields, rows: had }, set) : {}, known = Object.keys(as).length > 0, used = new Set(Object.values(as));
  // A name that ends up at another kind of thing is only a value that happened to be the same.
  for (const [mine, theirs] of Object.entries(as)) if (!alike(s.fields.find((f) => f.id === mine), set.fields.find((f) => f.id === theirs))) { delete as[mine]; used.delete(theirs); }
  const open = (f: Field): Field[] => set.fields.filter((t) => !used.has(t.id) && alike(f, t));
  for (const f of s.fields) {
    if (as[f.id]) continue;
    const named = open(f).find((t) => fold(t.name) === fold(f.name));
    if (named && (known || !OWN_NAMES.test(f.name))) { as[f.id] = named.id; used.add(named.id); }
  }
  // The one figure left over on both sides, in the same money and near what it was: a price that moved while the page did.
  if (known) for (const f of s.fields) {
    if (as[f.id] || f.kind === "text" || f.kind === "link" || f.kind === "flag") continue;
    const twins = s.fields.filter((x) => !as[x.id] && alike(x, f)), now = open(f), one = now[0];
    if (twins.length === 1 && now.length === 1 && one && (f.kind === "date" || near(had.map((r) => r[f.id]), set.rows.map((r) => r[one.id])))) { as[f.id] = one.id; used.add(one.id); }
  }
  const needed = s.fields.filter((f) => (s.look.had[f.id] ?? 0) >= 40);
  if (!needed.every((f) => as[f.id])) return null;
  // Without a single row in common, only the site's own words for several fields say that it is the same list.
  return known || (needed.length >= 3 && needed.every((f) => !OWN_NAMES.test(f.name))) ? as : null;
}
const alike = (a: Field | undefined, b: Field | undefined): boolean => !!a && !!b && (a.kind === b.kind || (a.kind === "text" && b.kind !== "link")) && (!a.unit || !b.unit || a.unit === b.unit);
const middle = (v: readonly unknown[]): number | undefined => { const n = v.filter((x): x is number => typeof x === "number").sort((a, b) => a - b); return n[Math.floor(n.length / 2)]; };
function near(a: readonly unknown[], b: readonly unknown[]): boolean {
  const x = middle(a), y = middle(b);
  return x !== undefined && y !== undefined && x !== 0 && y / x <= NEAR && y / x >= 1 / NEAR;
}
