// The team's subscriptions: what is in the room, when each one renews, and what was decided about it. Pure.
//
// Room `subscriptions` of the workspace or project in front. A subscription is one entry, `s:<id>`; for one shared from a person's own
// bills the id is that bill's own, so the app knows it is shared without writing that down. Who uses it is one entry each,
// `u:<subscription>~<person>`, which only that person writes. What it cost before is one more, `p:<subscription>`, and
// how many seats are paid for another, `n:<subscription>`, and that nothing is paid before its first payment a third, `t:<subscription>`. One the team is only asked
// to pay for is under `s:<id>` too, as a wish (wishes.ts). Whoever looks after one may ask everyone whether they use it: `q:<subscription>`
// (asking.ts), and whoever can not look after one any more says so in `o:<subscription>` (keeper.ts). What the team may pay in a year is one entry, `l:year` (limit.ts). The room lets everyone who may write change every entry: that whoever
// looks after a subscription decides about it is the team's agreement, shown and kept to here, not a lock. Mini pays and cancels nothing.
import { hasCardNumber, perYear } from "./core";
import { currencyOf, isCurrency } from "@mini/types/currencies";
import { addDays, compareDays, dateText, dayOfMonth, daysBetween, isDay, monthsBetween, monthsOn, rhythmText, type Unit, whenText } from "./days";
import type { Limit } from "./limit";
import { NEEDS, type Offer, offerIsOver, offerOf } from "./keeper";
import { type Cash, MAX_WHOLE } from "@mini/sdk/money";

export const ROOM = "subscriptions";
export const NAME_MAX = 80;
export const ABOUT_MAX = 300;
const PERSON_MAX = 120;
export const SEATS_MAX = 100_000;
const ID_MAX = 100;
/** How long before it renews a subscription asks to be decided about. */
const DECIDE_DAYS = 30;
/** One that is paid more often than this asks for no decision each time: a month is too short to think it over again. */
const LONG_DAYS = 60;
/** A free trial is often as short as two weeks: it is tried first, and asks for a decision this long before. */
const TRIAL_DAYS = 7;
/** How many earlier prices are kept, and for how long after a change the list says so. */
const PAST_MAX = 10;
const NEW_PRICE_DAYS = 60;
const YEAR_DAYS = 366;

export interface Person { id: string; name: string }
/** `for`: the renewal it was decided for. A later one is decided anew; a plan to cancel stays until it is done or taken back. */
export interface Plan { say: "keep" | "cancel"; for: string; name: string }
export interface Sub {
  kind: "sub"; name: string;
  /** In the smallest parts of its currency. */
  amount: number; currency: string; varies?: true;
  every: number; unit: Unit;
  /** A day it renews on; the others follow from it. */
  start: string; /** On the last day of every month. */ last?: true;
  /** It has to be cancelled this many days before it renews. */
  cancelDays?: number;
  about?: string;
  /** Who looks after it. */
  owner: Person;
  plan?: Plan;
  /** The day somebody said it is cancelled. */
  over?: string;
}
/** Asked for, and paid by nobody yet. `no`: who said not now, and when. */
export interface Wish { kind: "wish"; name: string; amount: number; currency: string; every: number; unit: Unit; /** What it is for. */ about?: string; by: Person; on: string; no?: Person & { on: string } }
export interface Use { kind: "use"; name: string; uses: boolean }
/** A price it had, until the day it changed. */
export interface Past { amount: number; currency: string; until: string }
/** Newest first. */
export interface Prices { kind: "prices"; past: Past[] }
/** How many people it is paid for. The amount is for all of them. */
export interface Seats { kind: "seats"; count: number }
/** Nothing is paid before that day, the one of its first payment. It counts while the subscription is still paid next on it. */
export interface Trial { kind: "trial"; until: string }
/** Everyone is asked whether they use it. */
export interface Question { kind: "question"; by: Person; on: string }
export type Value = Sub | Wish | Use | Prices | Seats | Trial | Question | Offer | Limit;
export interface Entry { id: string; value: Value; seq: number; by: string; at: number; pending?: boolean }

export type Where = "decide" | "cancel" | "running" | "over";
export interface User extends Person { uses: boolean; /** When they said so, as the entry says it. */ seq: number; at: number }
export interface Row {
  key: string; seq: number; sub: Sub; where: Where;
  /** When it is paid next. */
  next: string;
  /** The first renewal that can still be avoided, and the last day to cancel for it. */
  renewal: string; by: string;
  /** Who said whether they use it, by name. */
  users: User[];
  /** What it cost before, newest first. */
  past: Past[];
  /** How many people it is paid for, where that is known. */
  seats?: number;
  /** It is tried for free until this day, when it is paid for the first time. */
  trial?: string;
  /** Who asked everyone whether they use it, as the entry says it. */
  question?: Question & { seq: number; at: number };
  /** Somebody else is wanted to look after it. */
  offer?: Offer;
}

export const subKey = (id: string): string => `s:${id}`;
export const useKey = (key: string, person: string): string => `u:${key.slice(2)}~${person}`;
export const pricesKey = (key: string): string => `p:${key.slice(2)}`;
export const seatsKey = (key: string): string => `n:${key.slice(2)}`;
export const trialKey = (key: string): string => `t:${key.slice(2)}`;
export const questionKey = (key: string): string => `q:${key.slice(2)}`;
export const newId = (): string => crypto.randomUUID();
export const cashOf = (code: string): Cash => ({ code, scale: currencyOf(code).digits });

// ---------------------------------------------------------------- what may be in the room

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Control characters, and those that turn the direction of the text around them. */
const HIDDEN = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu;
export const clean = (s: string, max: number): string => s.replace(HIDDEN, " ").replace(/\s+/g, " ").trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trim();
const line = (v: unknown, max: number): v is string => typeof v === "string" && v !== "" && v === clean(v, max);
const maybe = (v: unknown, ok: (v: unknown) => boolean): boolean => v === undefined || ok(v);
const person = (v: unknown): v is Person => isObj(v) && typeof v.id === "string" && v.id !== "" && v.id.length <= ID_MAX && line(v.name, PERSON_MAX);
const whole = (v: unknown, from: number, to: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= from && v <= to;
const priced = (v: { amount?: unknown; currency?: unknown }): boolean => isCurrency(v.currency) && whole(v.amount, 1, MAX_WHOLE * 10 ** currencyOf(v.currency).digits);
const rhythm = (v: Record<string, unknown>): boolean => whole(v.every, 1, 365) && ["day", "week", "month", "year"].includes(v.unit as string);
const only = (v: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(v).every((k) => keys.includes(k));

/** Why an entry may not be in the room; null when it may. Everything in it was typed on somebody's computer, so all of it is checked. */
export function entryProblem(id: string, value: unknown): string | null {
  if (!isObj(value)) return "Not an entry";
  if (id.startsWith("u:")) return value.kind === "use" && /^u:[^~]+~.+$/.test(id) && only(value, ["kind", "name", "uses"]) && line(value.name, PERSON_MAX) && typeof value.uses === "boolean" ? null : "Not who uses it";
  if (id.startsWith("p:")) return value.kind === "prices" && id.length > 2 && id.length <= ID_MAX && !id.includes("~") && only(value, ["kind", "past"]) && Array.isArray(value.past) && value.past.length > 0 && value.past.length <= PAST_MAX
    && value.past.every((p, i, all) => isObj(p) && only(p, ["amount", "currency", "until"]) && priced(p) && isDay(p.until) && (i === 0 || p.until <= all[i - 1].until)) ? null : "Not what it cost before";
  if (id.startsWith("n:")) return value.kind === "seats" && id.length > 2 && id.length <= ID_MAX && !id.includes("~") && only(value, ["kind", "count"]) && whole(value.count, 1, SEATS_MAX) ? null : "Not a number of seats";
  if (id.startsWith("t:")) return value.kind === "trial" && id.length > 2 && id.length <= ID_MAX && !id.includes("~") && only(value, ["kind", "until"]) && isDay(value.until) ? null : "Not a free trial";
  if (id.startsWith("q:")) return value.kind === "question" && id.length > 2 && id.length <= ID_MAX && !id.includes("~") && only(value, ["kind", "by", "on"]) && person(value.by) && isDay(value.on) ? null : "Not a question to everyone";
  if (id.startsWith("o:")) return value.kind === "offer" && id.length > 2 && id.length <= ID_MAX && !id.includes("~") && only(value, ["kind", "id", "name", "on", "of"]) && person(value) && isDay(value.on) && typeof value.of === "string" && value.of !== "" && value.of.length <= ID_MAX ? null : "Not one to look after";
  if (id.startsWith("l:")) return value.kind === "limit" && id === "l:year" && only(value, ["kind", "amount", "currency", "by", "on"]) && priced(value) && person(value.by) && isDay(value.on) ? null : "Not a limit";
  if (!id.startsWith("s:") || id.length < 3 || id.length > ID_MAX || id.includes("~")) return "Not a subscription";
  if (value.kind === "wish") return only(value, ["kind", "name", "amount", "currency", "every", "unit", "about", "by", "on", "no"]) && line(value.name, NAME_MAX) && maybe(value.about, (v) => line(v, ABOUT_MAX)) && priced(value) && rhythm(value) && person(value.by) && isDay(value.on)
    && maybe(value.no, (v) => isObj(v) && only(v, ["id", "name", "on"]) && person(v) && isDay(v.on)) ? null : "Not what somebody asks for";
  if (value.kind !== "sub") return "Not a subscription";
  if (!only(value, ["kind", "name", "amount", "currency", "varies", "every", "unit", "start", "last", "cancelDays", "about", "owner", "plan", "over"])) return "More than a subscription has";
  if (!line(value.name, NAME_MAX) || !maybe(value.about, (v) => line(v, ABOUT_MAX))) return "Not its words";
  if (!priced(value) || !maybe(value.varies, (v) => v === true)) return "Not an amount";
  if (!rhythm(value) || !isDay(value.start) || !maybe(value.last, (v) => v === true) || !maybe(value.cancelDays, (v) => whole(v, 0, 365))) return "Not when it renews";
  if (!person(value.owner)) return "Nobody looks after it";
  if (!maybe(value.plan, (v) => isObj(v) && only(v, ["say", "for", "name"]) && (v.say === "keep" || v.say === "cancel") && isDay(v.for) && line(v.name, PERSON_MAX))) return "Not a plan";
  return maybe(value.over, isDay) ? null : "Not a day";
}

// ---------------------------------------------------------------- when it renews

type Rhythm = Pick<Sub, "every" | "unit" | "start" | "last">;
/** The first renewal on `from` or later. A shorter month takes its last day, and the one after goes back to the usual one. */
export function renewalFrom({ every, unit, start, last }: Rhythm, from: string): string {
  if (unit === "day" || unit === "week") {
    const step = unit === "week" ? every * 7 : every;
    return addDays(start, Math.max(0, Math.ceil(daysBetween(start, from) / step)) * step);
  }
  const step = unit === "year" ? every * 12 : every, on = last ? 31 : dayOfMonth(start);
  const day = (n: number) => monthsOn(start, n * step, on);
  let n = Math.max(0, Math.floor(monthsBetween(start, from) / step));
  while (day(n) < from) n++;
  return day(n);
}
/** The day to count from for one that is paid on `day` of the month and next on `next`, the end of a shorter one: the last time it had its
 *  own day. `next` itself where a payment would then seem to come before it. */
export function countedFrom({ every, unit, next }: { every: number; unit: Unit; next: string }, day: number, today: string): string {
  const step = unit === "year" ? every * 12 : every;
  // Eight years hold a 29th of February.
  for (let n = 1; n <= 8; n++) {
    const start = monthsOn(next, -n * step, day);
    if (dayOfMonth(start) === day) return renewalFrom({ every, unit, start }, today) === next ? start : next;
  }
  return next;
}
/** Paid so seldom that each renewal is worth a decision. */
export const isLong = ({ every, unit }: Pick<Sub, "every" | "unit">): boolean => every * { day: 1, week: 7, month: 30, year: 365 }[unit] >= LONG_DAYS;

function stand(sub: Sub, today: string, until?: string): Pick<Row, "where" | "next" | "renewal" | "by" | "trial"> {
  // Nobody said how early: the day before it renews is still in time.
  const days = sub.cancelDays ?? 1, next = renewalFrom(sub, today), { plan } = sub;
  const renewal = plan?.say === "cancel" ? plan.for : renewalFrom(sub, addDays(today, days)), by = addDays(renewal, -days);
  const trial = !sub.over && next > today && next === until;
  const where: Where = sub.over ? "over" : plan?.say === "cancel" ? "cancel" : (isLong(sub) || (trial && renewal === until)) && plan?.for !== renewal && daysBetween(today, by) <= (trial ? TRIAL_DAYS : DECIDE_DAYS) ? "decide" : "running";
  return { where, next, renewal, by, ...(trial ? { trial: next } : {}) };
}

/** Who said whether they use each one, by name. It counts only from that person. */
export function usersOf(entries: readonly Entry[]): Map<string, User[]> {
  const users = new Map<string, User[]>();
  for (const e of entries) {
    if (e.value.kind !== "use") continue;
    const at = e.id.indexOf("~"), key = `s:${e.id.slice(2, at)}`, id = e.id.slice(at + 1);
    if (e.by === id) users.set(key, [...(users.get(key) ?? []), { id, name: e.value.name, uses: e.value.uses, seq: e.seq, at: e.at }]);
  }
  for (const all of users.values()) all.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return users;
}
/** Every subscription with where it stands, the ones that renew first on top. */
export function rowsOf(entries: readonly Entry[], today: string): Row[] {
  const users = usersOf(entries), before = new Map(entries.flatMap((e) => (e.value.kind === "prices" ? [[subKey(e.id.slice(2)), e.value.past] as const] : [])));
  const questions = new Map(entries.flatMap((e) => (e.value.kind === "question" ? [[subKey(e.id.slice(2)), { ...e.value, seq: e.seq, at: e.at }] as const] : [])));
  const seats = new Map(entries.flatMap((e) => (e.value.kind === "seats" ? [[subKey(e.id.slice(2)), e.value.count] as const] : [])));
  const trials = new Map(entries.flatMap((e) => (e.value.kind === "trial" ? [[subKey(e.id.slice(2)), e.value.until] as const] : [])));
  const offers = new Map(entries.flatMap((e) => (e.value.kind === "offer" ? [[subKey(e.id.slice(2)), e.value] as const] : [])));
  return entries.flatMap((e): Row[] => (e.value.kind !== "sub" ? [] : [{
    key: e.id, seq: e.seq, sub: e.value, ...(offerOf(e.value, offers.get(e.id)) ? { offer: offers.get(e.id) } : {}), ...stand(e.value, today, trials.get(e.id)), users: users.get(e.id) ?? [], past: before.get(e.id) ?? [], ...(seats.has(e.id) ? { seats: seats.get(e.id) } : {}), ...(questions.has(e.id) ? { question: questions.get(e.id) } : {}),
  }])).sort((a, b) => (a.where === "over" && b.where === "over" ? compareDays(b.sub.over, a.sub.over) : compareDays(a.where === "running" ? a.next : a.by, b.where === "running" ? b.next : b.by)) || a.sub.name.localeCompare(b.sub.name) || a.key.localeCompare(b.key));
}
/** What I wrote about subscriptions that are no longer here, or that somebody else looks after now. */
export const leftOver = (entries: readonly Entry[], me: string): string[] =>
  entries.filter((e) => ((e.value.kind === "use" && e.id.endsWith(`~${me}`)) || (["prices", "seats", "trial", "question"].includes(e.value.kind) && e.by === me)) && !entries.some((s) => s.id === `s:${e.id.slice(2).split("~")[0]}`) || (e.by === me && offerIsOver(e, entries))).map((e) => e.id);

// ---------------------------------------------------------------- who does what

export interface Me extends Person { /** Looks after the workspace, so may put right what a teammate who left can not. */ manages: boolean; /** May only look, so nothing can be asked of them. */ looks?: boolean }
export const looksAfter = (sub: Sub, me: Me): boolean => sub.owner.id === me.id || me.manages;
/** It waits for me: I look after it, and it has to be decided about or cancelled. */
export const needsMe = (row: Row, me: Me): boolean => row.sub.owner.id === me.id && (row.where === "decide" || row.where === "cancel");

/** What waits for me, for the morning reminder: the id a bill of my own has too, and the last day for it. */
export const waiting = (entries: readonly Entry[], me: string, today: string): { id: string; by: string }[] =>
  rowsOf(entries, today).filter((r) => needsMe(r, { id: me, name: "", manages: false })).map((r) => ({ id: r.key.slice(2), by: r.by }));

export interface Told { name: string; amount: number; currency: string; varies: boolean; every: number; unit: Unit; next: string; /** An earlier day it was paid on, when `next` is in a month too short for its usual day. */ start?: string; last: boolean; cancelDays: number | null; about: string; seats?: number; /** Nothing is paid before `next`. */ trial?: boolean; /** The old amount was wrong all along: it is no earlier price. */ mistake?: boolean }
/** What was typed, as it is kept. A plan stays while it is still about the same renewal. */
export function tell(was: Pick<Sub, "owner"> & Partial<Sub>, t: Told, today: string): Sub {
  const about = clean(t.about, ABOUT_MAX);
  // The day it began is kept while it leads to the same renewals.
  const same = was.start && was.every === t.every && was.unit === t.unit && !!was.last === t.last && renewalFrom(was as Sub, today) === t.next;
  return {
    kind: "sub", name: clean(t.name, NAME_MAX), amount: t.amount, currency: t.currency, ...(t.varies ? { varies: true as const } : {}), every: t.every, unit: t.unit, start: same && was.start ? was.start : t.start ?? t.next, ...(t.last ? { last: true as const } : {}),
    ...(t.cancelDays === null ? {} : { cancelDays: t.cancelDays }), ...(about ? { about } : {}), owner: was.owner, ...(was.plan && same ? { plan: was.plan } : {}), ...(was.over ? { over: was.over } : {}),
  };
}
/** What it cost before, once `t` is kept. Of two changes on one day only the first counts: what was in between never held. */
export function pastAfter({ sub, past }: Pick<Row, "sub" | "past">, t: Told, today: string): Past[] {
  if (t.mistake || sub.varies || t.varies || (sub.amount === t.amount && sub.currency === t.currency)) return past;
  const [last] = past;
  if (last?.until !== today) return [{ amount: sub.amount, currency: sub.currency, until: today }, ...past].slice(0, PAST_MAX);
  return last.amount === t.amount && last.currency === t.currency ? past.slice(1) : past;
}
const without = (sub: Sub, ...keys: (keyof Sub)[]): Sub => Object.fromEntries(Object.entries(sub).filter(([k]) => !keys.includes(k as keyof Sub))) as unknown as Sub;
export const planned = (row: Row, say: Plan["say"], me: Person): Sub => ({ ...without(row.sub, "over"), plan: { say, for: row.renewal, name: me.name } });
export const ended = (sub: Sub, today: string): Sub => ({ ...without(sub, "plan"), over: today });
/** Without its end or its plan: it runs on. */
export const runsOn = (sub: Sub): Sub => without(sub, "plan", "over");
/** The Portal gives an entry's fields back in an order of its own. */
const inOrder = (v: unknown): unknown => (Array.isArray(v) ? v.map(inOrder) : isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, inOrder(v[k])])) : v);
const alike = (a: object, b: object): boolean => JSON.stringify(inOrder(a)) === JSON.stringify(inOrder(b));
export const sameWords = (a: Sub, b: Sub): boolean => alike(without(a, "plan", "over", "owner"), without(b, "plan", "over", "owner"));
export const sameValue = (a: Value, b: Value): boolean => alike(a, b);
export const showsCard = (about: string): boolean => hasCardNumber(about, true);

// ---------------------------------------------------------------- in words

/** "every year", "every 3 months". */
export const howOften = (sub: Sub): string => rhythmText(sub.every, sub.unit);
/** "3 use it", "nobody uses it"; nothing while nobody said. */
export function usersText(users: readonly User[]): string {
  const yes = users.filter((u) => u.uses).length;
  return !users.length ? "" : yes ? `${yes} ${yes === 1 ? "uses" : "use"} it` : `${users.length} ${users.length === 1 ? "does" : "do"} not need it`;
}
/** "10 seats". */
export const seatsText = (seats: number): string => `${seats} ${seats === 1 ? "seat" : "seats"}`;
/** "10 seats, 4 use it", as short as it can be told in the list. */
export const useText = ({ seats, users }: Pick<Row, "seats" | "users">): string => [seats ? seatsText(seats) : "", usersText(users)].filter(Boolean).join(", ");
/** What the seats and the answers come to; nothing while nobody said that they use it. */
export function spareText({ seats, users }: Pick<Row, "seats" | "users">): string {
  const yes = users.filter((u) => u.uses).length;
  if (!seats || !yes) return "";
  if (yes > seats) return `${yes} people use it, and ${seatsText(seats)} ${seats === 1 ? "is" : "are"} paid for.`;
  return yes === seats ? (seats === 1 ? "The one seat is used." : `All ${seats} seats are used.`) : `As far as people have said, ${seats - yes} of the ${seats} seats ${seats - yes === 1 ? "is" : "are"} not used.`;
}
/** "Free until 7 Jan": the day it is paid for the first time. */
export const freeText = ({ trial }: Pick<Row, "trial">, today: string): string => (trial ? `Free until ${dateText(trial, today)}` : "");
/** Where it stands, as a sentence without its full stop. */
export function stateText(row: Row, today: string): string {
  const { sub, where, renewal, by, next, trial } = row, late = by < today, free = trial ? freeText(row, today) : "";
  if (where === "over") return `Cancelled ${dateText(sub.over ?? today, today)}`;
  if (where === "cancel") return late ? `It was to be cancelled by ${dateText(by, today)}, before it renewed ${dateText(renewal, today)}` : `To be cancelled ${byText(by, today)}, before ${trial === renewal ? "the first payment" : "it renews"} ${dateText(renewal, today)}`;
  if (where === "decide") return `${free || `Renews ${dateText(renewal, today)}`}. Keep or cancel it ${byText(by, today)}`;
  return free || `Renews ${whenText(next, today)}`;
}
const fold = (s: string): string => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
/** Every word of `query` is in one of `texts`. */
export function holds(query: string, texts: readonly (string | undefined)[]): boolean {
  const all = fold(texts.filter(Boolean).join(" "));
  return fold(query).split(/\s+/).every((w) => all.includes(w));
}
/** The subscriptions that hold every word of `query`: in the name, in what the team should know, or as somebody who looks after it or says anything about using it. */
export const search = (rows: readonly Row[], query: string): Row[] => rows.filter(({ sub, users, offer, trial }) => holds(query, [sub.name, sub.about, sub.owner.name, offer && NEEDS, trial && "free trial", ...users.map((u) => u.name)]));
/** "up from ₹999", with the price as `say` writes it. Empty when it never changed, or is another amount each time. */
export function changeText({ sub, past }: Pick<Row, "sub" | "past">, say: (amount: number, currency: string) => string): string {
  const [last] = past;
  return !last || sub.varies ? "" : `${last.currency !== sub.currency || last.amount === sub.amount ? "changed" : last.amount < sub.amount ? "up" : "down"} from ${say(last.amount, last.currency)}`;
}
/** It changed lately enough to be news in the list; one that has to be decided about says it for a year, as most were last paid at the old price. */
export const newPrice = ({ past, where }: Pick<Row, "past" | "where">, today: string): boolean => !!past[0] && daysBetween(past[0].until, today) <= (where === "running" ? NEW_PRICE_DAYS : YEAR_DAYS);
export const byText = (by: string, today: string): string => (by === today ? "today" : `by ${dateText(by, today)}`);

export interface YearSum { currency: string; amount: number; about: boolean }
/** What the running ones cost in a year, for each currency by itself: nothing is converted. The largest number of subscriptions first. */
export function yearly(rows: readonly Row[]): YearSum[] {
  const by = new Map<string, YearSum & { count: number }>();
  for (const { sub, where } of rows) {
    if (where === "over") continue;
    const s = by.get(sub.currency) ?? { currency: sub.currency, amount: 0, about: false, count: 0 };
    by.set(sub.currency, { ...s, amount: s.amount + perYear(sub, sub.amount), about: s.about || !!sub.varies, count: s.count + 1 });
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.currency.localeCompare(b.currency)).map(({ count: _, ...s }) => s);
}
export const countText = (rows: readonly Row[]): string => { const n = rows.filter((r) => r.where !== "over").length; return n === 0 ? "No subscriptions are running now" : `${n} ${n === 1 ? "subscription" : "subscriptions"}`; };
