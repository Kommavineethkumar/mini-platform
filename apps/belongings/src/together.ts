// Things that go together: the camera, its tripod and its microphone. Whoever takes one can take all of them in one press, book them for
// the same days, and bring them back the same way. Pure.
//
// One entry for each such group, `g:<id>`, with the ids of its things. Nothing about a thing itself changes: each is still taken, booked
// and looked after on its own. A thing is in one group; when two people chose at the same moment, the first group by its id counts.
import { bookProblem, type Entry, has, type Item, type Me, mayBook, mayTake, type Person, type Row } from "./equipment";

/** `id` and `name`: who chose last. `of`: the things, each as the id after `i:`. */
export interface Group extends Person { kind: "group"; of: string[] }
/** What a thing shows of it: the entry, and every thing in it that is still shared, by key. */
export interface Goes { key: string; of: string[] }
export const TOGETHER_MAX = 12;

export const groupKey = (id: string): string => `g:${id}`;
export const isGroup = (v: unknown, max: number): v is string[] =>
  Array.isArray(v) && v.length >= 2 && v.length <= TOGETHER_MAX && new Set(v).size === v.length && v.every((id) => typeof id === "string" && id !== "" && id.length <= max && !id.includes("~"));

/** The group of each thing that is in one, by the key of the thing. */
export function groupsOf(entries: readonly Entry[]): Map<string, Goes> {
  const things = new Set(entries.flatMap((e) => (e.value.kind === "item" ? [e.id] : []))), all = new Map<string, Goes>();
  for (const e of [...entries].sort((a, b) => a.id.localeCompare(b.id))) {
    if (e.value.kind !== "group") continue;
    const of = e.value.of.map((id) => `i:${id}`).filter((k) => things.has(k) && !all.has(k));
    if (of.length > 1) for (const k of of) all.set(k, { key: e.id, of });
  }
  return all;
}
/** Fewer than two of its things are shared. */
export const groupIsOver = (e: Entry, entries: readonly Entry[]): boolean =>
  e.value.kind === "group" && e.value.of.filter((id) => entries.some((i) => i.id === `i:${id}`)).length < 2;

/** This thing first, then what goes with it, by name. */
export const together = (row: Row, rows: readonly Row[]): Row[] => [row, ...(row.goes ? rows.filter((r) => r.key !== row.key && row.goes?.of.includes(r.key)) : [])];
export const freeOf = (all: readonly Row[], me: Me, today: string): Row[] => all.filter((r) => mayTake(r.item, me, today));
export const mineOf = (all: readonly Row[], me: Me): Row[] => all.filter((r) => has(r.item, me));
export const bookableOf = (all: readonly Row[], me: Me): Row[] => all.filter((r) => mayBook(r.item, me));
/** What may be chosen to go with this one: not what goes with something else already. What goes with it now comes first. */
export function choices(row: Row, rows: readonly Row[]): Row[] {
  const goes = (r: Row) => !!row.goes?.of.includes(r.key);
  return rows.filter((r) => r.key !== row.key && (!r.goes || goes(r))).sort((a, b) => Number(goes(b)) - Number(goes(a)));
}
/** Why these days do not suit all of them, as a sentence that names the thing; empty when they do. */
export function bookAllProblem(all: readonly { item: Item }[], from: string, to: string, me: Me, today: string): string {
  for (const [i, { item }] of all.entries()) { const wrong = bookProblem(item, from, to, me, today); if (wrong) return i ? `${item.name}: ${wrong}` : wrong; }
  return "";
}

// ---------------------------------------------------------------- in words

export const takeText = (free: number, all: number): string => (free < all ? `Take ${free} of ${all}` : all === 2 ? "Take both" : `Take all ${all}`);
export const backText = (mine: number, all: number): string => (mine < all ? `The ${mine} I have are back` : all === 2 ? "Both are back" : `All ${all} are back`);
/** "Camera", "Camera and Tripod", "Camera and 3 more". */
export const someText = (all: readonly Row[]): string => {
  const [a, b] = all.map((r) => r.item.name);
  return all.length < 2 ? a ?? "" : all.length === 2 ? `${a} and ${b}` : `${a} and ${all.length - 1} more`;
};
