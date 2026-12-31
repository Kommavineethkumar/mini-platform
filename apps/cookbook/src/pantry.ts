// What is at home now: things that run out, beside the few that are always there (`basics`). Only names are kept, and not how much:
// nobody weighs the rice after each dinner. What runs low, and what should be used soon, is said by the person. From it follows
// what need not be bought, and which dishes can be cooked now. Pure.
import type { History } from "./cooked";
import { addDays, between, dayInWords, isDay } from "./days";
import type { DishRow } from "./dish";
import { foodKey, type GroupId, GROUPS, guessGroup, isBasic, kept, shopName } from "./food";
import { namedIn } from "./notEaten";
import { capital, type Shopping, THING_MAX } from "./shopping";

export interface Thing { id: string; name: string; at: number; /** There is some, and more is needed soon: it is bought again. */ low?: true; /** The day it should be used by. */ use?: string }
export interface ThingOut { id: string; name: string; group: GroupId; low: boolean; use: string | null }

export const PANTRY_MAX = 300;
/** From this many days before its day on, a dish that uses a thing is worth cooking for it. */
export const SOON_DAYS = 3;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const readThing = (v: unknown): Thing | null => (isObj(v) && typeof v.id === "string" && v.id && typeof v.name === "string" && v.name.trim()
  ? { id: v.id, name: v.name, at: typeof v.at === "number" ? v.at : 0, ...(v.low === true ? { low: true as const } : {}), ...(isDay(v.use) ? { use: v.use } : {}) } : null);
export const readPantry = (v: unknown): Thing[] => (isObj(v) && Array.isArray(v.items) ? v.items.flatMap((t) => readThing(t) ?? []).slice(0, PANTRY_MAX) : []);

// ------------------------------------------------------------------ is it there?

/** Which kind of a thing it is, where a recipe that names no kind takes any: "red lentils" are lentils, "basmati rice" is rice. */
const KIND = /^(?:(?:red|white|brown|yellow|green|black|basmati|jasmine|long grain|short grain|baby|cherry|plum|vine|new|plain|whole|unsalted|salted|frozen|dried|tinned|canned|flat leaf|semi skimmed|skimmed) )+/;
/** Here the kind makes it another thing: black pepper is not the red one, and green beans are not beans in a tin. */
const OF_ITS_OWN = new Set(["pepper", "bean", "tea", "pudding", "onion"]);

const bareOf = kept((key: string): string => key.replace(KIND, ""));

/** Whether what is at home will do for what a dish asks for. Two kinds of one thing do not: red wine is not white. */
export function covers(have: string, need: string): boolean {
  if (isBasic(need, [have])) return true;
  const h = foodKey(have), n = foodKey(need), hBare = bareOf(h), nBare = bareOf(n);
  return hBare === nBare && (h === hBare || n === nBare) && !(OF_ITS_OWN.has(hBare) && guessGroup(have) !== guessGroup(need));
}
export const isHome = (name: string, things: readonly { name: string }[]): boolean => things.some((t) => covers(t.name, name));
/** What need not be bought: what runs low is bought again. */
export const enough = (things: readonly Thing[]): Thing[] => things.filter((t) => !t.low);

// ------------------------------------------------------------------ putting things there

export interface Stocked { things: Thing[]; fresh: string[]; again: string[] }
/** Adds things by name, each once. One that is there already is new again: it no longer runs low, and its day is over. */
export function stock(things: readonly Thing[], names: readonly string[], newId: () => string, now: number): Stocked {
  const out = [...things], fresh: string[] = [], again: string[] = [];
  names.forEach((said, i) => {
    const name = capital(shopName(said)).slice(0, THING_MAX), at = out.findIndex((t) => foodKey(t.name) === foodKey(name)), was = out[at];
    if (was) { out[at] = { id: was.id, name: was.name, at: was.at }; if (!fresh.includes(was.name)) again.push(was.name); } else if (name) { out.push({ id: newId(), name, at: now + i / 1000 }); fresh.push(name); }
  });
  return { things: out, fresh, again };
}

export const thingOut = (t: Thing, groups: Shopping["groups"]): ThingOut => ({ id: t.id, name: t.name, group: groups[foodKey(t.name)] ?? guessGroup(t.name), low: !!t.low, use: t.use ?? null });
/** In the order of the shop's groups, and in each what should be used first, then by name. */
export function thingsOut(things: readonly Thing[], groups: Shopping["groups"]): ThingOut[] {
  const rank = new Map(GROUPS.map((g, i) => [g.id, i]));
  return things.map((t) => thingOut(t, groups)).sort((a, b) => (rank.get(a.group) ?? 0) - (rank.get(b.group) ?? 0) || (a.use ?? "9999").localeCompare(b.use ?? "9999") || a.name.localeCompare(b.name));
}

export const isSoon = (use: string | null | undefined, today: string): boolean => !!use && use <= addDays(today, SOON_DAYS);
/** "Use by Friday", "Use today", "Use by was Tuesday 22 December". */
export function useText(use: string | null, today: string): string {
  if (!use) return "";
  const away = between(today, use);
  return away === 0 ? "Use today" : away > 0 ? `Use by ${dayInWords(use, today)}` : `Was to be used by ${dayInWords(use, today)}`;
}

// ------------------------------------------------------------------ what can I cook now?

export interface CookNow { id: string; name: string; serves: number; minutes: number | null; /** What it needs that is not at home. */ missing: string[]; /** What it uses that should be used soon. */ soon: string[] }

/** The parts of one thing a dish asks for that are not there: "salt and pepper" may lack one, "butter or oil" lacks none when one is there. */
function lacks(item: string, there: (name: string) => boolean): string[] {
  if (there(item)) return [];
  if (/ or /.test(item)) { const any = item.split(/\s+or\s+/); return any.some(there) ? [] : [item]; }
  const parts = item.split(/\s+(?:and|&)\s+/);
  return parts.length > 1 && parts.every((p) => guessGroup(p) !== "other") ? parts.filter((p) => !there(p)) : [item];
}

/** The dishes with the fewest things missing first; among those, the ones that use what should be used soon, then what was loved, then the quickest. A dish
 *  without ingredients says nothing, and one that names a food to leave out is not offered. */
export function cookNow(rows: Iterable<DishRow>, basics: readonly string[], things: readonly Thing[], today: string, avoid: readonly string[] = [], made: ReadonlyMap<string, History> = new Map()): CookNow[] {
  const loved = (id: string): number => ({ loved: 1, good: 0, no: -1 })[made.get(id)?.verdict ?? "good"];
  const there = kept((name) => isBasic(name, basics) || isHome(name, things)), soon = things.filter((t) => isSoon(t.use, today)).map((t) => ({ name: t.name, covers: kept((i) => covers(t.name, i)) }));
  return [...rows].filter((r) => r.items.length > 0 && !(avoid.length && namedIn(avoid, { name: r.name, ingredients: r.items, tags: r.tags }).length)).map((r) => ({
    id: r.id, name: r.name, serves: r.serves, minutes: r.minutes, missing: [...new Set(r.items.flatMap((i) => lacks(i, there)))], soon: soon.filter((t) => r.items.some(t.covers)).map((t) => t.name),
  })).sort((a, b) => a.missing.length - b.missing.length || b.soon.length - a.soon.length || loved(b.id) - loved(a.id) || (a.minutes ?? 1e6) - (b.minutes ?? 1e6) || a.name.localeCompare(b.name));
}

/** What the person's dishes ask for most and is not at home: offered to be ticked, so that nobody types a whole kitchen. */
export function maybeHome(rows: Iterable<DishRow>, basics: readonly string[], things: readonly { name: string }[], most: number): string[] {
  const count = new Map<string, { name: string; n: number }>();
  const no = kept((i) => / (?:and|or|&) /.test(i) || i.length > 28 || guessGroup(i) === "other" || isBasic(i, basics) || isHome(i, things));
  for (const r of rows) for (const i of r.items) {
    if (no(i)) continue;
    const key = foodKey(i), was = count.get(key);
    count.set(key, { name: was?.name ?? capital(i), n: (was?.n ?? 0) + 1 });
  }
  return [...count.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).slice(0, most).map((x) => x.name);
}
