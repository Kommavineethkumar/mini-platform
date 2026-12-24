// What is written over a stored trip. What a change left alone stays as it stands in storage, whether or not this Trips can read it,
// and so does a row that it cannot read: a plan is never begun again over something that was not read. Pure.
import { type Contents, problem, type Trip } from "./core";

type Row = Record<string, unknown>;
const isObj = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const there = (v: unknown): boolean => v !== undefined && v !== null;
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

const PARTS = { plan: "The plan of", bookings: "The bookings of", packing: "The packing list of", bring: "What to bring on", dates: "The dates for", todo: "What is to do for", removed: "What was deleted from" } as const;
type Part = keyof typeof PARTS;
const isPart = (k: string): k is Part => k in PARTS;
const unreadable = (what: string, name: string): Error => problem(`${what} “${name}” could not be read. Nothing was changed, and what was kept is still there. An update of Trips, or a backup, may bring it back.`, "conflict");

/** Whether there is something in the trip, and none of it can be read. */
export const unread = (kept: unknown): boolean => there(kept) && !(isObj(kept) && (Object.keys(kept).every((k) => k === "v") || Object.keys(PARTS).some((k) => Array.isArray(kept[k]))));

/** A list as it is written over `kept`: a row that did not change stays as it is there, and one that cannot be read goes along. */
function rowsOver(kept: readonly unknown[], before: readonly object[], after: readonly object[], key: "id" | "key"): unknown[] {
  const idOf = (r: unknown): unknown => (isObj(r) ? r[key] : undefined), was = new Map(before.map((r) => [idOf(r), r])), raw = new Map(kept.map((r) => [idOf(r), r])), now = new Set(after.map(idOf));
  return [...after.map((r) => { const id = idOf(r); return was.has(id) && raw.has(id) && same(was.get(id), r) ? raw.get(id) : r; }), ...kept.filter((r) => !was.has(idOf(r)) && !now.has(idOf(r)))];
}

/** `copied`: what the team's room holds goes over what is here, also where that cannot be read: it is only a copy of it. */
export function contentsOver(kept: unknown, before: Contents, after: Contents, name: string, copied = false): unknown {
  if (!there(kept)) return after;
  if (unread(kept)) { if (same(before, after)) return kept; if (copied) return after; throw unreadable("What is in", name); }
  const out: Row = { ...after };
  for (const [k, v] of Object.entries(kept as Row)) {
    if (!there(v) || k === "v") continue;
    if (!isPart(k)) out[k] = v;
    else if (Array.isArray(v)) out[k] = rowsOver(v, before[k], after[k], k === "removed" ? "key" : "id");
    else if (same(before[k], after[k])) out[k] = v;
    else if (!copied) throw unreadable(PARTS[k], name);
  }
  return out;
}
export function tripOver(kept: unknown, before: Trip, after: Trip): unknown {
  const was = before as unknown as Row, out: Row = { ...after };
  for (const [k, v] of Object.entries(isObj(kept) ? kept : {})) if (there(v) && same(was[k], out[k])) out[k] = v;
  return out;
}
