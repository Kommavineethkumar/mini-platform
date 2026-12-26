// Favourites and tags: what the list and the tag menus are made from. Mini keeps both sealed inside each item
// (crates/mini-caps/src/vault/order.rs); a tag's colour comes from its name, so nothing about it is stored.
import type { Item } from "./core";

export const TAG_MAX = 40;
export const TAGS_MAX = 20;
/** What to change on some items, as Mini takes it (`vault.organise`). */
export interface OrderChange { favourite?: boolean; addTags?: string[]; removeTags?: string[] }
export type OrderStep = [ids: string[], change: OrderChange];
export interface Tag { name: string; count: number }

const TONES = ["blue", "green", "violet", "amber", "teal", "pink", "orange", "red"] as const;
export type Tone = (typeof TONES)[number];
export const sameTag = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
/** The colour of a tag, the same everywhere and every time (the kit's mini-tone). */
export function tagTone(name: string): Tone {
  let hash = 2166136261;
  for (const char of name.toLowerCase()) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619) >>> 0;
  return TONES[(hash ^ (hash >>> 15)) % TONES.length] ?? "blue";
}
/** A tag as it is typed, as it is kept: one line, no spaces around it. Empty when it is none. */
export const typedTag = (text: string): string => text.replace(/,/g, " ").replace(/\s+/g, " ").trim().replace(/^#\s*/, "").slice(0, TAG_MAX).trim();
export const byTag = (a: string, b: string): number => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
export const hasTag = (item: Pick<Item, "tags">, tag: string): boolean => !!item.tags?.some(t => sameTag(t, tag));

/** Every tag there is, by name, with how many items have it. */
export function allTags(items: readonly Item[]): Tag[] {
  const found = new Map<string, Tag>();
  for (const item of items) for (const name of item.tags ?? []) {
    const tag = found.get(name.toLowerCase());
    if (tag) tag.count++; else found.set(name.toLowerCase(), { name, count: 1 });
  }
  return [...found.values()].sort((a, b) => byTag(a.name, b.name));
}

const STARTERS = ["Work", "Personal", "Family", "Money"];
/** What to offer while a tag is typed: the ones that are there, most used first, and a few to start with while there are hardly any. */
export function suggestTags(tags: readonly Tag[], has: readonly string[], typed = "", max = 6): string[] {
  const names = [...tags].sort((a, b) => b.count - a.count || byTag(a.name, b.name)).map(t => t.name);
  if (tags.length < 3) names.push(...STARTERS.filter(s => !names.some(n => sameTag(n, s))));
  const want = typedTag(typed).toLowerCase();
  const left = names.filter(n => !has.some(h => sameTag(h, n)) && n.toLowerCase().includes(want));
  return (want ? left.sort((a, b) => Number(b.toLowerCase().startsWith(want)) - Number(a.toLowerCase().startsWith(want))) : left).slice(0, max);
}

/** Favourites on top, each part in the order it had. */
export function favouritesFirst(items: Item[]): Item[] {
  const top = items.filter(item => item.favourite);
  return top.length && top.length < items.length ? [...top, ...items.filter(item => !item.favourite)] : items;
}

/** From one row to another, both ends in, whichever is above. Only the one when the other is not in the list. */
export function between(ids: readonly string[], from: string | undefined, to: string): string[] {
  const a = from === undefined ? -1 : ids.indexOf(from), b = ids.indexOf(to);
  return b < 0 ? [] : a < 0 ? [to] : ids.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** The steps that put these items back as they were before `change`: only what it really changes on each. */
export function undoOf(items: readonly Item[], change: OrderChange): OrderStep[] {
  const steps: OrderStep[] = [];
  const add = (ids: string[], step: OrderChange) => { if (ids.length) steps.push([ids, step]); };
  const ids = (list: readonly Item[]) => list.map(item => item.id);
  if (change.favourite !== undefined) add(ids(items.filter(item => !!item.favourite !== change.favourite)), { favourite: !change.favourite });
  for (const tag of change.addTags ?? []) add(ids(items.filter(item => !hasTag(item, tag))), { removeTags: [tag] });
  for (const tag of change.removeTags ?? []) add(ids(items.filter(item => hasTag(item, tag))), { addTags: [tag] });
  return steps;
}

export const howMany = (n: number): string => `${n} ${n === 1 ? "item" : "items"}`;
