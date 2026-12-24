// The dishes a team workspace or project keeps together: the rules, without a page or a room.
//
// The room "dishes" holds small entries, so that people do not write over each other:
//   d:<dish>            the dish as it was when it was shared: ingredients and steps, never the person's own notes or tags
//   w:<dish>:<person>   "I'd like this": only that person's own word counts, so nobody can wish in someone else's name
// A wish is for whoever plans the week. It is met by a dinner of that dish on that day or later, and it lapses after a while.
import { addDays, dayInWords, dayOf } from "./days";
import { type Dinner, dishProblem, type SharedDish } from "./dinners";
import { type DishRow, flat, readDish, rowOf } from "./dish";
import { cleanName, type Person } from "./shared";

export const TEAM_DISHES = "dishes";
/** At the most one dish may take (DISH_BYTES) this stays under the 4 MB a room holds. */
export const TEAM_DISHES_MAX = 200;
/** How many days a wish stands. */
export const WISH_DAYS = 28;
const NAME_MAX = 200;

/** `who` shared it; `own` is that dish among their own, so that they can put a newer version in its place. */
export type TeamDishValue = SharedDish & { who: Person; own: string };
export interface WishValue { name: string }
export type TeamValue = TeamDishValue | WishValue;
export interface TeamEntry { id: string; value: TeamValue; by: string; at: number }
export type TeamOp = { op: "set"; id: string; value: TeamValue; ifSeq?: number } | { op: "del"; id: string; ifSeq?: number };

export const teamDishKey = (id: string): string => `d:${id}`;
export const wishKey = (id: string, person: string): string => `w:${id}:${person}`;
const KEY = /^([dw]):([A-Za-z0-9_-]{1,60})(?::(.{1,200}))?$/;
export function teamKeyOf(key: string): { kind: "d" | "w"; dish: string; person?: string } | null {
  const m = KEY.exec(key), kind = m?.[1] as "d" | "w";
  return m && (kind === "w") === (m[3] !== undefined) ? { kind, dish: m[2] as string, ...(m[3] ? { person: m[3] } : {}) } : null;
}

const short = (v: unknown): v is string => typeof v === "string" && v.length <= NAME_MAX;
/** For the room: why a value is not one of ours, or null. */
export function teamDishProblem(id: string, v: unknown): string | null {
  const key = teamKeyOf(id);
  if (!key) return "id";
  if (typeof v !== "object" || v === null || Array.isArray(v)) return "value";
  const x = v as Partial<TeamDishValue>;
  if (key.kind === "w") return short(x.name) ? null : "name";
  return !x.who || !short(x.who.id) || !short(x.who.name) ? "who" : !short(x.own) ? "own" : dishProblem(v);
}

export interface TeamDish { id: string; dish: SharedDish; who: Person; own: string; wishes: (Person & { /** The day it was said. */ day: string })[] }

export function readTeamDishes(entries: readonly TeamEntry[]): TeamDish[] {
  const all = new Map<string, TeamDish>();
  for (const e of entries) {
    const k = teamKeyOf(e.id);
    if (k?.kind !== "d") continue;
    // Checked again on the way out: its web page can be pressed.
    const v = e.value as TeamDishValue, d = readDish({ ...v, id: k.dish });
    if (d) all.set(k.dish, { id: k.dish, who: { id: v.who.id, name: cleanName(v.who.name) }, own: v.own, wishes: [], dish: { name: cleanName(d.name), serves: d.serves, ingredients: d.ingredients, steps: d.steps, ...(d.minutes ? { minutes: d.minutes } : {}), ...(d.source ? { source: d.source } : {}), ...(v.short === true ? { short: true } : {}) } });
  }
  for (const e of [...entries].sort((a, b) => a.at - b.at)) {
    const k = teamKeyOf(e.id);
    if (k?.kind === "w" && k.person === e.by) all.get(k.dish)?.wishes.push({ id: e.by, name: cleanName((e.value as WishValue).name), day: dayOf(new Date(e.at)) });
  }
  return [...all.values()];
}

/** One of the team's dishes as the pages draw it. */
export interface TeamRow extends DishRow {
  /** Who shared it, "you" for one's own. */
  from: string; mine: boolean; own: string;
  /** Who would like it, and has not had it planned since. */
  wishes: Person[]; wished: boolean; wishText: string;
  /** "tomorrow": the next day it is planned for. */
  planned: string;
  /** "Last planned yesterday", so that nobody plans it again too soon. Empty when it is coming, or was never planned. */
  lately: string;
}

/** "You would like this", "Asha and Ben would like this". */
export function wishText(people: readonly Person[], me: string): string {
  const [a, b, ...rest] = [...people.filter((p) => p.id === me).map(() => "You"), ...people.filter((p) => p.id !== me).map((p) => p.name)];
  if (!a) return "";
  return `${!b ? a : !rest.length ? `${a} and ${b}` : `${a}, ${b} and ${rest.length === 1 ? rest[0] : `${rest.length} others`}`} would like this`;
}

export function teamRow({ id, dish, who, own, wishes }: TeamDish, dinners: readonly Dinner[], me: string, today: string): TeamRow {
  // Under the same name it is the same dish to whoever eats it, also when it was planned from someone's own cookbook.
  const called = dish.name.trim().toLowerCase(), past = dinners.reduce((a, d) => ((d.from === id || d.name.trim().toLowerCase() === called) && d.date > a ? d.date : a), "");
  const days = dinners.filter((d) => d.from === id).map((d) => d.date).sort(), next = days.find((d) => d >= today), last = days.at(-1) ?? "";
  const open = wishes.filter((w) => w.day > last && w.day > addDays(today, -WISH_DAYS)).map(({ id: p, name }) => ({ id: p, name }));
  return {
    ...rowOf({ v: 1, id, tags: [], at: 0, name: dish.name, serves: dish.serves, ingredients: dish.ingredients, steps: dish.steps, ...(dish.minutes ? { minutes: dish.minutes } : {}), ...(dish.source ? { source: dish.source } : {}) }),
    from: who.id === me ? "you" : who.name, mine: who.id === me, own, wishes: open, wished: open.some((w) => w.id === me), wishText: wishText(open, me), planned: next ? dayInWords(next, today) : "", lately: past && past < today ? `Last planned ${dayInWords(past, today)}` : "",
  };
}

/** What can be planned on the shared week: the team's dishes, those someone would like first, then the person's own that are not
 *  there under the same name. */
export function toPlan(own: readonly DishRow[], team: readonly TeamRow[]): (DishRow | TeamRow)[] {
  const names = new Set(team.map((t) => flat(t.name)));
  return [...team.filter((t) => t.wishes.length), ...team.filter((t) => !t.wishes.length), ...own.filter((d) => !names.has(flat(d.name)))];
}

/** Wishes for dishes that were taken off. They stay until something is shared, and while Undo may still bring the dish back with them. */
export function lostWishes(entries: readonly { id: string }[], justGone: (dish: string) => boolean = () => false): TeamOp[] {
  const have = new Set(entries.map((e) => e.id));
  return entries.flatMap((e): TeamOp[] => { const k = teamKeyOf(e.id); return k?.kind === "w" && !have.has(teamDishKey(k.dish)) && !justGone(k.dish) ? [{ op: "del", id: e.id }] : []; });
}
