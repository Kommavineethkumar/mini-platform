// The dinners of the team workspace or project in front: the rules, without a page or a room.
//
// The room "dinners" holds small entries, so that people planning at the same time do not write over each other:
//   d:<dinner>            what is planned for which day, and for how many; fields merge
//   r:<dinner>            the dish as it was when it was planned: ingredients and steps, never the person's own notes
//   c:<dinner>:<person>   "I'll cook": only that person's own word counts, so nobody can sign someone else up. And when it is ready
//   e:<dinner>:<person>   "I'm in", or not: that person's own word too, for the day they said it about
//   b:<dinner>:<person>   what that person brings along, for the day they said it about
//   l:<dinner>            how many portions were left over; whoever is in the kitchen says so, so anyone may change it
//   h:<dinner>:<person>   "I'll have some" of those, one portion, or how many and where they go: that person's own word
//   t:<dinner>:<person>   thanks to whoever cooked it, for the day it was on: that person's own word
//   s:<dinner>            what it needs was put on the shared shopping list, for how many
import { addDays, dayInWords, daysFrom, isDay, WEEK } from "./days";
import { type Dish, flat, LIMITS, readDish } from "./dish";
import { DAY_MAX, lastDay, type Meal, MEAL_NAME_MAX, type MealOut, weekOut } from "./plan";
import { clock, isClock } from "./remind";
import { cleanName, type Person } from "./shared";
import { counted } from "./sentences";
import type { NeededMeal, NeedState, WeekOut } from "./worker";

export const DINNERS = "dinners";
/** With a dish, two cooks and a mark each this stays under the 2,000 entries and the 4 MB a room holds. */
export const DINNERS_MAX = 180;
/** What one dish may take, in bytes. */
export const DISH_BYTES = 18_000;
const NAME_MAX = 200;
export const BRING_MAX = 80;
/** Portions one can say are left over. */
export const LEFT_MAX = 1000;
/** From here on it is a kitchen for many: whoever takes some says how many portions, and where they go. */
export const LEFT_MANY = 10;
export const LEFT_TO_MAX = 60;
/** For how many days after a dinner what is left of it is offered. */
export const LEFT_DAYS = 3;
/** For how many days after a dinner whoever cooked it reads who says thanks. */
export const THANKS_DAYS = 3;

export interface DinnerValue { date: string; at: number; name: string; /** For how many: only with a dish. */ serves?: number; minutes?: number; /** Which of the team's dishes it is (teamDishes.ts). */ from?: string }
export type SharedDish = Pick<Dish, "name" | "serves" | "ingredients" | "steps"> & Partial<Pick<Dish, "minutes" | "source">> & { /** The steps were too long to go along. */ short?: true };
export interface CookValue { name: string; /** "19:30": about when they have it on the table. */ ready?: string }
export interface ShoppedValue { serves: number }
/** Whether someone eats along. A dinner that moves to another day asks again, so the word is only for `date`. */
export interface EatValue { name: string; date: string; in: boolean; /** How many people who are not in the workspace come along. Left out when nobody does. */ guests?: number }
export const GUESTS_MAX = 500;
/** "Salad", for the dinner on `date`. */
export interface BringValue { name: string; date: string; what: string }
/** What was left of the dinner on `date`. `said` tells one time it was said from the next, so that who had some then does not count now. */
export interface LeftValue { portions: number; date: string; said: string }
export interface HaveValue { name: string; said: string; /** How many portions: one without it. */ n?: number; /** "Night shelter". */ to?: string }
export interface ThanksValue { name: string; date: string }
export type DinnersValue = DinnerValue | SharedDish | CookValue | EatValue | BringValue | LeftValue | HaveValue | ThanksValue | ShoppedValue;
export interface DinnersEntry { id: string; value: DinnersValue; by: string; at: number }
export type DinnersOp = { op: "set"; id: string; value: DinnersValue; base?: DinnersValue; ifSeq?: number } | { op: "del"; id: string; ifSeq?: number };

export const dinnerKey = (id: string): string => `d:${id}`;
export const dishKey = (id: string): string => `r:${id}`;
export const cookKey = (id: string, person: string): string => `c:${id}:${person}`;
export const eatKey = (id: string, person: string): string => `e:${id}:${person}`;
export const bringKey = (id: string, person: string): string => `b:${id}:${person}`;
export const leftKey = (id: string): string => `l:${id}`;
export const haveKey = (id: string, person: string): string => `h:${id}:${person}`;
export const thanksKey = (id: string, person: string): string => `t:${id}:${person}`;
export const shoppedKey = (id: string): string => `s:${id}`;

/** Kinds that are one person's own word. */
const PERSONAL = "cebht";
type Kind = "d" | "r" | "c" | "e" | "b" | "l" | "h" | "t" | "s";
const KEY = /^([drceblhts]):([A-Za-z0-9_-]{1,60})(?::(.{1,200}))?$/;
export function dinnerOf(key: string): { kind: Kind; dinner: string; person?: string } | null {
  const m = KEY.exec(key), kind = m?.[1] as Kind;
  return m && PERSONAL.includes(kind) === (m[3] !== undefined) ? { kind, dinner: m[2] as string, ...(m[3] ? { person: m[3] } : {}) } : null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const whole = (v: unknown, max: number): boolean => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= max;
const lines = (v: unknown, max: number, long: number): boolean => Array.isArray(v) && v.length <= max && v.every((t) => typeof t === "string" && t.length <= long);

/** For the room: why a value is not one of ours, or null. */
export function dinnerProblem(id: string, v: unknown): string | null {
  const key = dinnerOf(id);
  if (!key) return "id";
  if (!isObj(v)) return "value";
  if (key.kind === "s") return whole(v.serves, LIMITS.serves) ? null : "serves";
  if (key.kind === "c") return typeof v.name !== "string" || v.name.length > NAME_MAX ? "name" : v.ready === undefined || isClock(v.ready) ? null : "ready";
  if (key.kind === "e") return typeof v.name !== "string" || v.name.length > NAME_MAX ? "name" : !isDay(v.date) ? "date" : typeof v.in !== "boolean" ? "in" : v.guests === undefined || whole(v.guests, GUESTS_MAX) ? null : "guests";
  if (key.kind === "b") return typeof v.name !== "string" || v.name.length > NAME_MAX ? "name" : !isDay(v.date) ? "date" : typeof v.what === "string" && v.what.trim() && v.what.length <= BRING_MAX ? null : "what";
  if (key.kind === "l") return !whole(v.portions, LEFT_MAX) ? "portions" : !isDay(v.date) ? "date" : typeof v.said === "string" ? null : "said";
  if (key.kind === "h") return typeof v.name !== "string" || v.name.length > NAME_MAX ? "name" : typeof v.said !== "string" ? "said" : v.n !== undefined && !whole(v.n, LEFT_MAX) ? "n" : v.to === undefined || (typeof v.to === "string" && v.to.length <= LEFT_TO_MAX) ? null : "to";
  if (key.kind === "t") return typeof v.name !== "string" || v.name.length > NAME_MAX ? "name" : isDay(v.date) ? null : "date";
  if (key.kind === "r") return dishProblem(v);
  return about(v) ?? (!isDay(v.date) ? "date" : typeof v.at !== "number" ? "at" : v.serves !== undefined && !whole(v.serves, LIMITS.serves) ? "serves" : v.from !== undefined && typeof v.from !== "string" ? "from" : null);
}
const about = (v: Record<string, unknown>): string | null =>
  typeof v.name !== "string" || !v.name.trim() || v.name.length > MEAL_NAME_MAX ? "name" : v.minutes !== undefined && !whole(v.minutes, LIMITS.minutes) ? "minutes" : null;
/** Why a dish of the team is not one, or null. */
export function dishProblem(v: object): string | null {
  const d = v as Record<string, unknown>, bad = about(d);
  return bad ?? (!whole(d.serves, LIMITS.serves) ? "serves" : !lines(d.ingredients, LIMITS.ingredients, 2000) ? "ingredients" : !lines(d.steps, LIMITS.steps, LIMITS.step) ? "steps" : null);
}

export type Brings = Person & { what: string };
/** What someone takes of what is left over. */
export interface Takes { n: number; to?: string }
export type Eats = Person & { guests?: number };
export interface Dinner extends DinnerValue { id: string; dish?: SharedDish; cooks: Person[]; /** "19:30": about when it is ready, as a cook said last. */ ready?: string; /** Who said they eat along, and who said they do not. */ eats: { yes: Eats[]; no: Person[] }; brings: Brings[]; /** What was left over, and who has some of it. */ left?: { portions: number; said: string; have: (Person & Takes)[] }; /** Who says thanks to whoever cooked. */ thanks: Person[]; shopped?: number }

export function readDinners(entries: readonly DinnersEntry[]): Dinner[] {
  const all = new Map<string, Dinner>();
  for (const e of entries) { const k = dinnerOf(e.id); if (k?.kind === "d") { const v = e.value as DinnerValue; all.set(k.dinner, { ...v, name: cleanName(v.name), id: k.dinner, cooks: [], eats: { yes: [], no: [] }, brings: [], thanks: [] }); } }
  for (const e of entries) { const k = dinnerOf(e.id), d = k?.kind === "l" && all.get(k.dinner), v = e.value as LeftValue; if (d && v.date === d.date) d.left = { portions: v.portions, said: v.said, have: [] }; }
  for (const e of [...entries].sort((a, b) => a.at - b.at)) {
    const k = dinnerOf(e.id), d = k && all.get(k.dinner);
    if (!k || !d) continue;
    // Checked again on the way out: its web page can be pressed.
    if (k.kind === "r") { const dish = readDish({ ...e.value, id: k.dinner }); if (dish) d.dish = { name: cleanName(dish.name), serves: dish.serves, ingredients: dish.ingredients, steps: dish.steps, ...(dish.minutes ? { minutes: dish.minutes } : {}), ...(dish.source ? { source: dish.source } : {}), ...((e.value as SharedDish).short === true ? { short: true } : {}) }; }
    if (k.kind === "c" && k.person === e.by) { const { name, ready } = e.value as CookValue; d.cooks.push({ id: e.by, name: cleanName(name) }); if (isClock(ready)) d.ready = ready; }
    if (k.kind === "e" && k.person === e.by && (e.value as EatValue).date === d.date) { const v = e.value as EatValue; d.eats[v.in ? "yes" : "no"].push({ id: e.by, name: cleanName(v.name), ...(v.in && v.guests ? { guests: v.guests } : {}) }); }
    if (k.kind === "b" && k.person === e.by && (e.value as BringValue).date === d.date) d.brings.push({ id: e.by, name: cleanName((e.value as BringValue).name), what: cleanName((e.value as BringValue).what) });
    if (k.kind === "h" && k.person === e.by && (e.value as HaveValue).said === d.left?.said) { const v = e.value as HaveValue; d.left.have.push({ id: e.by, name: cleanName(v.name), n: v.n ?? 1, ...(v.to ? { to: cleanName(v.to) } : {}) }); }
    if (k.kind === "t" && k.person === e.by && (e.value as ThanksValue).date === d.date) d.thanks.push({ id: e.by, name: cleanName((e.value as ThanksValue).name) });
    if (k.kind === "s") d.shopped = (e.value as ShoppedValue).serves;
  }
  return [...all.values()];
}

/** Nobody has to cook on a day out. */
export const isEatingOut = (name: string): boolean => flat(name) === "eating out";
export const mine = (d: Dinner, me: string): boolean => d.cooks.some((c) => c.id === me);
const said = ({ eats }: Dinner, me: string): boolean | null => (eats.yes.some((p) => p.id === me) ? true : eats.no.some((p) => p.id === me) ? false : null);
/** "You", "Asha and Ben", "You, Asha and 2 others", with what one does and what several do. */
function they(people: readonly Person[], me: string, you: string, one: string, many: string): string {
  const [a, b, ...rest] = [...people.filter((c) => c.id === me).map(() => "You"), ...people.filter((c) => c.id !== me).map((c) => c.name)];
  if (!a) return "";
  return !b ? `${a} ${a === "You" ? you : one}` : !rest.length ? `${a} and ${b} ${many}` : `${a}, ${b} and ${rest.length === 1 ? rest[0] : `${rest.length} others`} ${many}`;
}
/** "You cook", "Asha and Ben cook", "You, Asha and 2 others cook". */
export const cooksText = (cooks: readonly Person[], me: string): string => they(cooks, me, "cook", "cooks", "cook");
/** "ready about 7:30 PM", or nothing. */
export const readyText = (ready: string | undefined): string => (ready ? `ready about ${clock(ready)}` : "");
/** "Asha cooks, ready about 7:30 PM". */
export const cookingText = ({ cooks, ready }: Pick<Dinner, "cooks" | "ready">, me: string): string => [cooksText(cooks, me), readyText(ready)].filter(Boolean).join(", ");
/** The guests of everyone who is in, whoever cooks included. */
export const guestsOf = ({ eats }: Pick<Dinner, "eats">): number => eats.yes.reduce((n, p) => n + (p.guests ?? 0), 0);
/** "You and Asha are in, Kim is not, 2 guests come too". Whoever cooks eats too, so they are not named again. */
export function eatsText({ cooks, eats }: Pick<Dinner, "cooks" | "eats">, me: string): string {
  const others = (l: readonly Person[]): Person[] => l.filter((p) => !cooks.some((c) => c.id === p.id)), yes = they(others(eats.yes), me, "are in", "is in", "are in"), no = others(eats.no), not = they(no, me, "are not", "is not", "are not"), n = guestsOf({ eats });
  return [yes, !not ? "" : yes ? not.replace(/^You\b/, "you") : `${not} in`, n && `${counted(n, "guest")} ${n === 1 ? "comes" : "come"} too`].filter(Boolean).join(", ");
}
/** More are counted, so that a dinner stays one or two lines. */
const BROUGHT = 3, NAMED = 3;
/** "You bring bread, Asha brings salad". */
export function bringsText({ brings }: Pick<Dinner, "brings">, me: string): string {
  const all = [...brings.filter((b) => b.id === me), ...brings.filter((b) => b.id !== me)], named = all.slice(0, all.length > BROUGHT ? BROUGHT - 1 : BROUGHT), more = all.length - named.length;
  return [...named.map((b) => `${b.id === me ? "You bring" : `${b.name} brings`} ${b.what}`), ...(more ? [`${more} others bring something`] : [])].join(", ");
}
/** What is left over of a dinner of the last days, as the week says it. */
export interface LeftOver { id: string; name: string; date: string; portions: number; text: string; /** Portions nobody has said they want. */ free: number; mine: boolean; /** How many this person takes, and where to. */ takes?: Takes }
/** So many portions are spoken for. */
export const spokenFor = (have: readonly Takes[]): number => have.reduce((n, p) => n + p.n, 0);
/** "Priya has 20 for Night shelter, you have 5": once somebody takes more than one, each is said. */
function takenText(have: readonly (Person & Takes)[], me: string): string {
  const all = [...have.filter((p) => p.id === me), ...have.filter((p) => p.id !== me)], named = all.slice(0, all.length > NAMED ? NAMED - 1 : NAMED), more = all.slice(named.length);
  return [...named.map((p) => `${p.id === me ? "you have" : `${p.name} has`} ${p.n}${p.to ? ` for ${p.to}` : ""}`), ...(more.length ? [`${more.length} others have ${spokenFor(more)}`] : [])].join(", ");
}
/** "Dal from yesterday: 2 portions left over, Asha has one". Once all of it is spoken for, only who has some still sees it. */
export function leftOvers(dinners: readonly Dinner[], me: string, today: string): LeftOver[] {
  const old = addDays(today, -LEFT_DAYS);
  return dinners.filter((d) => d.left && d.date <= today && d.date >= old).sort((a, b) => (a.date === b.date ? a.at - b.at : a.date < b.date ? 1 : -1)).flatMap((d): LeftOver[] => {
    const { portions, have } = d.left as NonNullable<Dinner["left"]>, free = Math.max(0, portions - spokenFor(have)), own = have.find((p) => p.id === me), isMine = !!own, many = have.some((p) => p.n > 1 || p.to), who = (you: string, one: string, many: string): string => they(have, me, you, one, many).replace(/^You\b/, "you");
    const text = `${d.name} from ${dayInWords(d.date, today)}: ${many ? [free ? `${counted(free, "portion")} left over` : "nothing left over", takenText(have, me)].join(", ") : free ? [`${counted(free, "portion")} left over`, who("have one", "has one", "have one each")].filter(Boolean).join(", ") : who("have what was left", "has what was left", "have what was left")}`;
    return free || isMine ? [{ id: d.id, name: d.name, date: d.date, portions, text, free, mine: isMine, ...(own ? { takes: { n: own.n, ...(own.to ? { to: own.to } : {}) } } : {}) }] : [];
  });
}
/** "You and Asha say thanks". */
export const thanksText = ({ thanks }: Pick<Dinner, "thanks">, me: string): string => they(thanks, me, "say thanks", "says thanks", "say thanks");
/** Whoever did not cook it can say thanks once it is the day, and take it back. */
export const mayThank = (d: Dinner, me: string, today: string): boolean => d.date <= today && d.date >= addDays(today, -THANKS_DAYS) && d.cooks.length > 0 && !mine(d, me);
/** A line above the week: thanks for one's own dinner, or `ask` whether to say thanks for someone else's. */
export interface Thanks { id: string; name: string; text: string; ask: boolean }
export function thanksLines(dinners: readonly Dinner[], me: string, today: string): Thanks[] {
  const old = addDays(today, -THANKS_DAYS), yesterday = addDays(today, -1);
  // Today's dinner says it in its own row.
  return dinners.filter((d) => d.date < today && d.date >= old).sort((a, b) => (a.date === b.date ? a.at - b.at : a.date < b.date ? 1 : -1)).flatMap((d): Thanks[] => {
    const when = dayInWords(d.date, today);
    if (mine(d, me)) { const from = d.thanks.filter((p) => !d.cooks.some((c) => c.id === p.id)); return from.length ? [{ id: d.id, name: d.name, text: `${they(from, me, "thank", "thanks", "thank")} you for ${d.name} from ${when}`, ask: false }] : []; }
    // Asked once, the day after, and only of someone who was there.
    return d.date === yesterday && mayThank(d, me, today) && said(d, me) === true && !d.thanks.some((p) => p.id === me) ? [{ id: d.id, name: d.name, text: `${they(d.cooks, me, "cooked", "cooked", "cooked")} ${d.name} ${when}`, ask: true }] : [];
  });
}
/** How many eat along as far as they said, whoever cooks and the guests included. */
export const eaters = ({ cooks, eats }: Pick<Dinner, "cooks" | "eats">): number => new Set([...cooks, ...eats.yes].map((p) => p.id)).size + guestsOf({ eats });
/** "6 people are in, and it is for 4", while there is time to cook more. */
export const tooFew = (d: Pick<Dinner, "cooks" | "eats" | "serves" | "date">, today: string): string => (d.serves && d.date >= today && eaters(d) > d.serves ? `${counted(eaters(d), "person is", "people are")} in, and it is for ${d.serves}` : "");

/** A planned meal as the week draws it. On the shared week also who cooks and who eats along (`mine`: null until this person said). */
export type Planned = MealOut & { cooks?: { text: string; people: Person[]; mine: boolean; /** "19:30", or nothing. */ ready?: string }; eats?: { text: string; count: number; mine: boolean | null; /** How many guests this person brings. */ guests: number; /** Said when more are in than it is for. */ tooFew: string }; brings?: { text: string; /** The same by name, also for whoever reads it. */ named: string; mine: string; others: Brings[] }; /** "Ben does not eat nuts", when it has some. */ notFor?: string; /** Portions said to be left over. */ left?: number; /** "Asha says thanks", and whether this person may say it. */ thanks?: { text: string; mine: boolean; may: boolean } };
export type PlannedWeek = Omit<WeekOut, "days"> & { days: (Omit<WeekOut["days"][number], "meals"> & { meals: Planned[] })[] };

/** The dinners of seven days. `dish` is the dinner's own id when it has a dish that can be opened. */
export function dinnersOut(dinners: readonly Dinner[], from: string, me: string, today: string, notFor: (d: Dinner) => string = () => ""): PlannedWeek {
  const byId = new Map(dinners.map((d) => [d.id, d])), days = new Set(daysFrom(from));
  const meals = dinners.filter((d) => days.has(d.date)).map(({ id, date, at, name }): Meal => ({ id, date, at, name }));
  return {
    from, to: lastDay(from), today, days: weekOut(from, meals, new Map(), {}, today).map((day) => ({ ...day, meals: day.meals.map((m): Planned => {
      const d = byId.get(m.id);
      return { ...m, dish: d?.dish ? m.id : null, servings: d?.serves ?? null, minutes: d?.minutes ?? null, shoppedFor: d?.shopped ?? null, cooks: { text: d ? cookingText(d, me) : "", people: d?.cooks ?? [], mine: !!d && mine(d, me), ...(d?.ready ? { ready: d.ready } : {}) }, ...(d ? { eats: { text: eatsText(d, me), count: eaters(d), mine: said(d, me), guests: d.eats.yes.find((p) => p.id === me)?.guests ?? 0, tooFew: tooFew(d, today) }, ...(d.left ? { left: d.left.portions } : {}), thanks: { text: thanksText(d, me), mine: d.thanks.some((p) => p.id === me), may: mayThank(d, me, today) }, brings: { text: bringsText(d, me), named: bringsText(d, ""), mine: d.brings.find((b) => b.id === me)?.what ?? "", others: d.brings.filter((b) => b.id !== me) }, ...(d.date >= today ? { notFor: notFor(d) } : {}) } : {}) };
    }) })),
  };
}

export function stateOf(d: Dinner): NeedState {
  if (!d.dish?.ingredients.length) return "nothing";
  return d.shopped === undefined ? "new" : d.shopped === d.serves ? "there" : "changed";
}
export const neededOf = (d: Dinner, today: string): NeededMeal => ({ id: d.id, date: d.date, when: dayInWords(d.date, today), name: d.name, servings: d.serves ?? null, state: stateOf(d), shoppedFor: d.shopped ?? null });

// ------------------------------------------------------------------ writing

const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;
/** A dish as others may see it: without its notes and tags. One that is very long goes without its steps, and says so. */
export function toShare({ name, serves, minutes, ingredients, steps, source }: Dish): SharedDish | null {
  const all: SharedDish = { name, serves, ingredients, steps, ...(minutes ? { minutes } : {}), ...(source ? { source } : {}) }, short: SharedDish = { ...all, steps: [], short: true };
  return bytes(all) <= DISH_BYTES ? all : bytes(short) <= DISH_BYTES ? short : null;
}

export interface NewDinner { date: string; at: number; name: string; serves?: number; from?: string; dish?: SharedDish }
export const planOps = (id: string, { dish, ...d }: NewDinner): DinnersOp[] => [
  { op: "set", id: dinnerKey(id), value: { ...d, ...(dish?.minutes ? { minutes: dish.minutes } : {}) } }, ...(dish ? [{ op: "set" as const, id: dishKey(id), value: dish }] : []),
];

export const onDay = (dinners: readonly Dinner[], date: string): number => dinners.filter((d) => d.date === date).length;
export const dayFull = (dinners: readonly Dinner[], date: string, more = 1): boolean => onDay(dinners, date) + more > DAY_MAX;

/** Takes dinners off with their dishes. Who cooks and what was shopped stay a little longer, so that Undo brings them back too:
 *  nobody can write another person's word again. `lostOps` clears them later. */
export const removeOps = (entries: readonly { id: string }[], dinners: ReadonlySet<string>): DinnersOp[] =>
  entries.flatMap((e): DinnersOp[] => { const k = dinnerOf(e.id); return k && (k.kind === "d" || k.kind === "r") && dinners.has(k.dinner) ? [{ op: "del", id: e.id }] : []; });
/** What is left of dinners that were taken off, unless Undo may still bring them back (`justGone`), and who ate along, brought something had some of what was left or said thanks more than a week ago: that is many small entries, and nobody plans from them. */
export function lostOps(entries: readonly Pick<DinnersEntry, "id" | "value">[], today: string, justGone: (dinner: string) => boolean = () => false): DinnersOp[] {
  const days = new Map(entries.flatMap((e) => { const k = dinnerOf(e.id); return k?.kind === "d" ? [[k.dinner, (e.value as DinnerValue).date] as const] : []; })), before = addDays(today, -WEEK);
  return entries.flatMap((e): DinnersOp[] => { const k = dinnerOf(e.id), date = k && days.get(k.dinner); return k && (date ? "ebhlt".includes(k.kind) && date < before : !justGone(k.dinner)) ? [{ op: "del", id: e.id }] : []; });
}

/** What has to go so that `more` dinners fit: the oldest that are over, or null when there are not enough of them. */
export function roomFor(dinners: readonly Dinner[], more: number, today: string): Set<string> | null {
  const over = dinners.length + more - DINNERS_MAX;
  if (over <= 0) return new Set();
  // The last weeks can still be looked at.
  const before = addDays(today, -4 * WEEK);
  const old = dinners.filter((d) => d.date < before).sort((a, b) => (a.date < b.date ? -1 : 1)).slice(0, over);
  return old.length < over ? null : new Set(old.map((d) => d.id));
}
