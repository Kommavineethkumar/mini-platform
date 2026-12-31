// Two windows on the same tests. Each keeps what it changed: what one wrote is folded into what the other holds, field by field,
// against the last version both knew. Where both changed the same field, the one that is being saved wins. Pure.
import { scrubCollection, scrubReq, scrubSet } from "./secrets";
import type { Collection, Req, Values, ValueSet } from "./types";

/** The same whatever order the names come in: storage may hand them back in another. */
const plain = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? "";
export const alike = (a: unknown, b: unknown): boolean => plain(a) === plain(b);

/** `ours` as it is held here, `clean` as it would be written: a password typed here is no change, and is not lost to one. */
function fields<T extends object>(base: Partial<T>, ours: T, clean: T, theirs: T, but: readonly (keyof T)[] = []): T {
  const out = { ...ours };
  for (const k of new Set([...Object.keys(ours), ...Object.keys(theirs)]) as Set<keyof T & string>) {
    if (but.includes(k) || alike(clean[k], theirs[k]) || !alike(clean[k], base[k])) continue;
    if (theirs[k] === undefined) delete out[k]; else out[k] = theirs[k];
  }
  return out;
}
/** Lists by id. What one side added stays, what one side took out goes, unless the other changed it since. */
function lists<T extends { id: string }>(base: readonly T[], ours: readonly T[], theirs: readonly T[], clean: (x: T) => T, both: (base: Partial<T>, ours: T, theirs: T) => T): T[] {
  const was = new Map(base.map((x) => [x.id, x])), there = new Map(theirs.map((x) => [x.id, x])), here = new Set(ours.map((x) => x.id));
  const stays = ours.flatMap((x) => { const t = there.get(x.id), b = was.get(x.id); return t ? [both(b ?? {}, x, t)] : b && alike(clean(x), b) ? [] : [x]; });
  const kept = new Map(stays.map((x) => [x.id, x])), fresh = (x: T) => !here.has(x.id) && !was.has(x.id);
  // Nobody moved anything here: their order is the order.
  if (alike(ours.map((x) => x.id), base.map((x) => x.id))) return [...theirs.flatMap((x) => (fresh(x) ? [x] : kept.get(x.id) ?? [])), ...stays.filter((x) => !there.has(x.id))];
  const out = [...stays];
  theirs.forEach((x, i) => { if (!fresh(x)) return; const before = theirs[i - 1], at = before ? out.findIndex((y) => y.id === before.id) : -1; out.splice(before && at < 0 ? out.length : at + 1, 0, x); });
  return out;
}
const requests = (b: Partial<Req>, o: Req, t: Req): Req => fields(b, o, scrubReq(o), t);
export function mergeCollection(base: Collection | undefined, ours: Collection, theirs: Collection): Collection {
  const out = fields(base ?? {}, ours, scrubCollection(ours), theirs, ["requests"]);
  return { ...out, requests: lists(base?.requests ?? [], ours.requests, theirs.requests, scrubReq, requests) };
}
const sets = (b: Partial<ValueSet>, o: ValueSet, t: ValueSet): ValueSet => ({
  ...fields(b, o, scrubSet(o), t, ["values"]),
  // One value has no form of its own to clean: it is cleaned as a set of one.
  values: lists(b.values ?? [], o.values, t.values, (v) => scrubSet({ ...o, values: [v] }).values[0] ?? v, (vb, vo, vt) => fields(vb, vo, scrubSet({ ...o, values: [vo] }).values[0] ?? vo, vt)),
});
export const cleanValues = (v: Values): Values => ({ ...v, sets: v.sets.map(scrubSet) });
export function mergeValues(base: Values | undefined, ours: Values, theirs: Values): Values {
  return { ...fields(base ?? {}, ours, cleanValues(ours), theirs, ["sets"]), sets: lists(base?.sets ?? [], ours.sets, theirs.sets, scrubSet, sets) };
}
