// What the app keeps, and what follows from it: a group of people, their costs and payments, what each one's part is, and each
// one's balance. Stored values may be old, damaged or edited by hand, so everything passes through the readers here. Pure.
import { isCurrency } from "@mini/types/currencies";
import { budgetOf, type Plan, readKept } from "./budget";
import { dayCount, isDay, isMonth, monthOf } from "./days";
import { type Item, readItems } from "./items";
import { isStoredKind } from "./kinds";
import { convert, MAX_MINOR } from "./money";
import { settle, shareOut } from "./split";

export interface Person {
  id: string; name: string; me?: true;
  /** In a group a team shares: the teammate this is, by their id there. */
  user?: string;
  /** They moved out or went home: what they owe and get back stays, and a new cost is not split with them unless somebody says so. */
  hasLeft?: true;
}
/** Whom a new cost is for when nobody says so: everyone who has not left. */
export const stillIn = <P extends { hasLeft?: boolean }>(people: readonly P[]): P[] => { const still = people.filter((p) => !p.hasLeft); return still.length ? still : [...people]; };
/** How many a budget for each person is for: in the month that runs those still in. A whole trip, and a month that is over, has the costs of who left since, so it counts them too. */
export const budgetFor = (people: readonly { hasLeft?: boolean }[], thisMonth: boolean): number => (thisMonth ? stillIn(people) : people).length;
/** A teammate, as the workspace names them. */
export interface Teammate { id: string; name: string }

/** A number for each person, by the person's id: an amount in minor units, a count of parts, or hundredths of a percent. */
export type Share = readonly [person: string, n: number];
export const SPLITS = ["equally", "parts", "amounts", "percent"] as const;
export type Split = (typeof SPLITS)[number];

export interface Cost {
  id: string;
  date: string;
  /** When it was written down, in milliseconds: the order inside a day. */
  at: number;
  what: string;
  /** In minor units of the cost's own currency, like the amounts in `paid`, and in `of` when it is split by amounts. */
  amount: number;
  paid: Share[];
  split: Split;
  of: Share[];
  /** The items of the bill, for one split by who had what (items.ts): `split` is "amounts" then, and `of` follows from them. */
  items?: Item[];
  /** For a cost in another currency than the group's: which, and the rate the person typed. */
  other?: { currency: string; rate: string; flipped?: true };
  note?: string;
  /** What kind of cost the person said it is (kinds.ts). Without it, its words say. */
  category?: string;
  /** It comes every month, on this day of it (monthly.ts). */
  monthly?: number;
  /** Who wrote it down, in a group a team shares. */
  by?: Teammate;
  /** In a group a team shares: a teammate asked to check it, by their id there, with what they said. A change to the cost answers it and
   *  takes it away. `kept` is who said instead that the cost is right as it is. */
  question?: { by: string; text?: string; kept?: string };
  /** My share as it was written into Spending, in the group's currency (spending.ts). */
  spent?: { amount: number; date: string; what: string };
}
/** Money one person gave another to settle, in the group's currency. */
export interface Payment {
  id: string; date: string; at: number; from: string; to: string; amount: number; note?: string; by?: Teammate;
  /** Who said that the money came, by their id in the workspace: whoever got it, and nobody for them. */
  got?: string;
}
export type Entry = Cost | Payment;
export const isPayment = (e: Entry): e is Payment => "from" in e;

export interface Group {
  id: string;
  name: string;
  currency: string;
  people: Person[];
  /** The months that have entries, each under a key of its own. */
  months: string[];
  archived?: true;
  /** When it was deleted: it can come back for a while. */
  deleted?: number;
  changed: number;
  /** Who paid the last cost: the next one starts with the same person. */
  last?: string;
  /** My shares are written into Spending, for costs from this day on. */
  spend?: string;
  /** The trip in Trips whose costs these are, by its id alone: what it is called stays there. */
  trip?: string;
  /** The day they agreed to settle up by. It is over once everyone was even (`Sums.met`). */
  settleBy?: string;
  /** What they want to spend in all, in the group's currency, and what else there is to say of it (budget.ts). */
  budget?: number; plan?: Plan;
  /** Kept with every change, so a list of groups is read without their costs. */
  sums: Sums;
  /** Shared with a team. The team's rooms have the group, and what is kept here is this person's copy of it (team.ts). */
  team?: Team;
}
export interface Team {
  /** Which workspace or project has it: the key of its scope, the project's id ("" for a whole workspace), and its name. */
  scope: string; project: string; place: string;
  /** Who shared it, and who the person here is. */
  by: Teammate; self: string;
  /** Heard of, and its costs not read yet: nothing can be said about who owes what. */
  unread?: true;
}
export interface Sums {
  entries: number; costs: number; total: number; mine: number; payments: number;
  /** Payments to me that I have not confirmed, in a group a team shares. */
  unsure: number;
  /** Costs of mine that a teammate asks to check. */
  asked: number;
  /** Everyone was even at the end of the day to settle up by, or since: what is owed now came later. */
  met?: true;
  /** With a budget for each month: what the months since then came to, the last ones. */
  byMonth?: [month: string, total: number][];
}
export const NO_SUMS: Sums = { entries: 0, costs: 0, total: 0, mine: 0, payments: 0, unsure: 0, asked: 0 };

export const GROUP_NAME_MAX = 60;
export const NAME_MAX = 40;
export const PEOPLE_MAX = 30;
export const WHAT_MAX = 120;
export const NOTE_MAX = 500;
export const QUESTION_MAX = 200;
/** The most entries a group holds: far more than a flat share writes in ten years, and its sums stay exact. */
export const ENTRIES_MAX = 5000;
export const ME = "Me";
/** An id as Trips makes them, whoever hands it over. */
export const isTripId = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,64}$/.test(v);
/** The group that keeps a trip's costs: the one a team shares before one's own, and never one that is put away. */
export const groupOfTrip = <G extends { trip?: string; archived?: boolean; shared?: unknown }>(groups: readonly G[], trip: string): G | undefined => {
  const its = groups.filter((g) => g.trip === trip && !g.archived);
  return its.find((g) => g.shared) ?? its[0];
};

// ------------------------------------------------------------------ reading what was stored

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const count = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) ? v : 0);
const readTeammate = (v: unknown): Teammate | null => (isObj(v) && text(v.id) ? { id: text(v.id), name: text(v.name) } : null);
const isAmount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= MAX_MINOR;

export function readPeople(v: unknown): Person[] {
  const people: Person[] = [];
  for (const p of list(v)) {
    if (!isObj(p) || !text(p.id) || !text(p.name).trim() || people.some((x) => x.id === p.id)) continue;
    people.push({ id: text(p.id), name: text(p.name), ...(p.me === true && !people.some((x) => x.me) ? { me: true as const } : {}), ...(text(p.user) ? { user: text(p.user) } : {}), ...(p.hasLeft === true ? { hasLeft: true as const } : {}) });
  }
  return people;
}

export function readGroup(v: unknown): Group | null {
  if (!isObj(v) || !text(v.id) || !text(v.name).trim() || !isCurrency(v.currency)) return null;
  const people = readPeople(v.people);
  const team = readTeam(v.team);
  if (!people.length && !team?.unread) return null;
  const sums = isObj(v.sums) ? v.sums : {};
  return {
    id: text(v.id), name: text(v.name), currency: v.currency, people, months: [...new Set(list(v.months).filter(isMonth))].sort(),
    ...(v.archived === true ? { archived: true as const } : {}), ...(count(v.deleted) > 0 ? { deleted: count(v.deleted) } : {}), changed: count(v.changed), ...(text(v.last) ? { last: text(v.last) } : {}), ...(isDay(v.spend) ? { spend: v.spend } : {}), ...(isTripId(v.trip) ? { trip: v.trip } : {}), ...(isDay(v.settleBy) ? { settleBy: v.settleBy } : {}), ...readKept(v.budget, v.plan),
    sums: { entries: count(sums.entries), costs: count(sums.costs), total: count(sums.total), mine: count(sums.mine), payments: count(sums.payments), unsure: count(sums.unsure), asked: count(sums.asked), ...(sums.met === true ? { met: true as const } : {}), ...(Array.isArray(sums.byMonth) ? { byMonth: sums.byMonth.flatMap((m): [string, number][] => { const [month, n] = list(m); return isMonth(month) ? [[month, count(n)]] : []; }) } : {}) },
    ...(team ? { team } : {}),
  };
}

export type GroupPart = "people" | "months" | "team";
/** Which parts of a stored group are there and cannot be read whole. Its entries hang on them, so they are never written over. */
export function unreadParts(v: unknown): GroupPart[] {
  if (!isObj(v)) return [];
  const bad = (x: unknown, good: (row: unknown) => boolean): boolean => x !== undefined && x !== null && !(Array.isArray(x) && x.every(good));
  return [
    ...(bad(v.people, (p) => isObj(p) && !!text(p.id) && !!text(p.name).trim()) ? ["people" as const] : []),
    ...(bad(v.months, isMonth) ? ["months" as const] : []),
    ...(v.team !== undefined && v.team !== null && !readTeam(v.team) ? ["team" as const] : []),
  ];
}

function readTeam(v: unknown): Team | null {
  const by = isObj(v) ? readTeammate(v.by) : null;
  return isObj(v) && by && text(v.scope) ? { scope: text(v.scope), project: text(v.project), place: text(v.place), by, self: text(v.self), ...(v.unread === true ? { unread: true as const } : {}) } : null;
}

function readShares(v: unknown, people: readonly Person[]): Share[] | null {
  const out: Share[] = [];
  for (const s of list(v)) {
    const [person, n] = list(s);
    if (!people.some((p) => p.id === person) || !isAmount(n) || out.some(([id]) => id === person)) return null;
    out.push([text(person), n]);
  }
  return out.length ? out : null;
}

export const readSpent = (s: unknown): Cost["spent"] | null => (isObj(s) && isAmount(s.amount) && isDay(s.date) ? { amount: s.amount, date: s.date, what: text(s.what) } : null);

function readQuestion(q: unknown): Cost["question"] | null {
  if (!isObj(q) || !text(q.by)) return null;
  const said = oneLine(text(q.text)).slice(0, QUESTION_MAX).trim();
  return { by: text(q.by), ...(said ? { text: said } : {}), ...(text(q.kept) ? { kept: text(q.kept) } : {}) };
}

/** A rate given as a number may have three decimals. Typed like that it could be thousands, so it is written with a zero more. */
const clear = (rate: string): string => (/^[1-9]\d{0,2}\.\d{3}$/.test(rate) ? `${rate}0` : rate);

/** One entry as kept, or null when it is not one, or names someone who is not in the group. */
export function readEntry(v: unknown, people: readonly Person[]): Entry | null {
  if (!isObj(v) || !text(v.id) || !isDay(v.date) || !isAmount(v.amount)) return null;
  const by = readTeammate(v.by);
  const base = { id: text(v.id), date: v.date, at: typeof v.at === "number" && Number.isFinite(v.at) ? v.at : 0, amount: v.amount, ...(text(v.note) ? { note: text(v.note) } : {}), ...(by ? { by } : {}) };
  if ("from" in v) {
    const known = (id: unknown): boolean => people.some((p) => p.id === id);
    return known(v.from) && known(v.to) && v.from !== v.to ? { ...base, from: text(v.from), to: text(v.to), ...(text(v.got) ? { got: text(v.got) } : {}) } : null;
  }
  const paid = readShares(v.paid, people), of = readShares(v.of, people);
  const split = SPLITS.find((s) => s === v.split);
  if (!paid || !of || !split || !text(v.what)) return null;
  const o = v.other, spent = readSpent(v.spent), question = readQuestion(v.question), items = split === "amounts" ? readItems(v.items, new Set(people.map((p) => p.id)), v.amount, of) : null;
  if (o !== undefined && !(isObj(o) && isCurrency(o.currency) && /^\d+(\.\d+)?$/.test(text(o.rate)) && /[1-9]/.test(text(o.rate)))) return null;
  return {
    ...base, what: text(v.what), paid, split, of, ...(items ? { items } : {}),
    ...(isObj(o) ? { other: { currency: text(o.currency), rate: clear(text(o.rate)), ...(o.flipped === true ? { flipped: true as const } : {}) } } : {}),
    ...(isStoredKind(v.category) ? { category: v.category } : {}), ...(count(v.monthly) >= 1 && count(v.monthly) <= 31 ? { monthly: count(v.monthly) } : {}), ...(question ? { question } : {}), ...(spent ? { spent } : {}),
  };
}

export const readMonth = (v: unknown, month: string, people: readonly Person[]): Entry[] =>
  list(isObj(v) ? v.entries : undefined).flatMap((e) => { const r = readEntry(e, people); return r && monthOf(r.date) === month ? [r] : []; });

/** The rows of a stored month that cannot be read, or null when it is there and none of it can be. */
export function unreadRows(v: unknown, month: string, people: readonly Person[]): unknown[] | null {
  if (v === undefined || v === null) return [];
  return isObj(v) && Array.isArray(v.entries) ? v.entries.filter((e) => { const r = readEntry(e, people); return !r || monthOf(r.date) !== month; }) : null;
}

/** What stands in a stored value beside what this version reads of it: a newer version wrote it, or it is damaged. */
export const besideIn = (stored: unknown, read: object): Record<string, unknown> => Object.fromEntries(isObj(stored) ? Object.entries(stored).filter(([k, v]) => v !== undefined && v !== null && !(k in read)) : []);
/** The same for each of a list, by its id, where there is something. */
export function besideAll(stored: unknown, read: readonly { id: string }[]): Map<string, Record<string, unknown>> {
  const by = new Map(read.map((r) => [r.id, r]));
  return new Map(list(stored).flatMap((one) => { const id = isObj(one) ? text(one.id) : "", r = by.get(id), more = r ? besideIn(one, r) : {}; return Object.keys(more).length ? [[id, more] as const] : []; }));
}

/** Newest day first, and inside a day the one written last. */
export const newestFirst = (a: Entry, b: Entry): number => (a.date === b.date ? b.at - a.at : a.date < b.date ? 1 : -1);

// ------------------------------------------------------------------ what follows

/** What a cost comes to in the group's currency. */
export const worthOf = (c: Pick<Cost, "amount" | "other">, currency: string): number =>
  c.other ? convert(c.amount, c.other.currency, currency, c.other.rate, !!c.other.flipped) : c.amount;

/** Whose turn it is to take the extra cent: it moves on with the day and the amount, and is the same each time it is worked out. */
const turnOf = (value: number, date: string, people: number): number => (dayCount(date) + Math.floor(value / people)) % people;

export interface Effect { person: string; paid: number; part: number }

/** What an entry does to each person it names, in the group's currency. Paid and parts each add up to the entry's value. */
export function effectsOf(e: Entry, currency: string): Effect[] {
  if (isPayment(e)) return [{ person: e.from, paid: e.amount, part: 0 }, { person: e.to, paid: 0, part: e.amount }];
  const value = worthOf(e, currency);
  const out = new Map<string, Effect>();
  const give = (shares: readonly Share[], key: "paid" | "part"): void => {
    shareOut(value, shares.map(([, n]) => n), turnOf(value, e.date, shares.length)).forEach((n, i) => {
      const person = shares[i]?.[0] ?? "";
      const was = out.get(person) ?? { person, paid: 0, part: 0 };
      out.set(person, { ...was, [key]: n });
    });
  };
  give(e.paid, "paid");
  give(e.of, "part");
  return [...out.values()];
}

/** What all entries together come to, worked out in one pass. The lists are in the order of the people. */
export interface Tally {
  /** Each one's balance: above zero gets money back, below zero owes. They add up to zero. */
  balances: number[];
  /** How many entries name each one. */
  named: number[];
  /** All costs together, and how many there are. */
  total: number; costs: number;
}
export function tally(group: Pick<Group, "people" | "currency">, entries: readonly Entry[]): Tally {
  const at = new Map(group.people.map((p, i) => [p.id, i])), out: Tally = { balances: group.people.map(() => 0), named: group.people.map(() => 0), total: 0, costs: 0 };
  for (const e of entries) {
    for (const x of effectsOf(e, group.currency)) {
      const i = at.get(x.person) ?? 0;
      out.balances[i] = (out.balances[i] ?? 0) + x.paid - x.part;
      out.named[i] = (out.named[i] ?? 0) + 1;
      if (!isPayment(e)) out.total += x.part;
    }
    if (!isPayment(e)) {
      out.costs++;
      // Someone who had a thing so cheap that no cent of it is theirs is still named on the bill.
      const counted = new Set([...e.paid, ...e.of].map(([p]) => p));
      for (const p of new Set(e.items?.flatMap((x) => x.for))) { const i = at.get(p); if (i !== undefined && !counted.has(p)) out.named[i] = (out.named[i] ?? 0) + 1; }
    }
  }
  return out;
}
export const balancesOf = (group: Pick<Group, "people" | "currency">, entries: readonly Entry[]): number[] => tally(group, entries).balances;

/** Whether everyone was even at the end of `day` or at any moment after it. A payment that evened things out on the day itself counts too, whatever was added later that day. */
function evenSince(group: Pick<Group, "people" | "currency">, entries: readonly Entry[], day: string): boolean {
  const left = new Map<string, number>(), sorted = [...entries].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.at - b.at));
  for (const [i, e] of sorted.entries()) {
    const last = sorted[i - 1];
    if (!left.size && (e.date > day || (last?.date === day && isPayment(last)))) return true;
    for (const x of effectsOf(e, group.currency)) { const n = (left.get(x.person) ?? 0) + x.paid - x.part; if (n) left.set(x.person, n); else left.delete(x.person); }
  }
  return !left.size;
}
/** The day a group is to be settled by, while that is still open. */
export const settleDay = (g: Pick<Group, "settleBy" | "sums">): string | undefined => (g.settleBy && g.sums.payments && !g.sums.met ? g.settleBy : undefined);

/** So many months are kept in the sums: this one is among them, with some that costs were already written into. */
const MONTHS_KEPT = 24;
/** What each month came to, from the one that a budget for each month counts from. Undefined for any other budget. */
export function byMonthOf(group: Pick<Group, "currency" | "budget" | "plan">, entries: readonly Entry[]): Sums["byMonth"] {
  const since = budgetOf(group)?.since, out = new Map<string, number>();
  if (!since) return undefined;
  for (const e of entries) { const month = monthOf(e.date); if (!isPayment(e) && month >= since) out.set(month, (out.get(month) ?? 0) + worthOf(e, group.currency)); }
  return [...out].sort(([a], [b]) => (a < b ? -1 : 1)).slice(-MONTHS_KEPT);
}

export function sumsOf(group: Pick<Group, "people" | "currency" | "settleBy" | "budget" | "plan">, entries: readonly Entry[]): Sums {
  const { balances, total, costs } = tally(group, entries), byMonth = byMonthOf(group, entries);
  return { entries: entries.length, costs, total, mine: balances[group.people.findIndex((p) => p.me)] ?? 0, payments: settle(balances).length, unsure: toConfirm(group.people, entries), asked: toCheck(group.people, entries), ...(group.settleBy && evenSince(group, entries, group.settleBy) ? { met: true as const } : {}), ...(byMonth ? { byMonth } : {}) };
}

/** Whether whoever got a payment has said so. Null where nobody can: they are not a teammate anyone knows of. */
export function confirmed(p: Payment, people: readonly Person[]): boolean | null {
  const user = people.find((x) => x.id === p.to)?.user;
  return user ? p.got === user : null;
}
const toConfirm = (people: readonly Person[], entries: readonly Entry[]): number => {
  const me = people.find((p) => p.me);
  return me ? entries.filter((e) => isPayment(e) && e.to === me.id && confirmed(e, people) === false).length : 0;
};

/** Whether a question about a cost is for this person to answer: they wrote it down or paid it, and someone else asked. */
export const forMe = (c: Cost, me: Person | undefined): boolean =>
  !!me?.user && !!c.question && c.question.by !== me.user && (c.by?.id === me.user || c.paid.some(([id]) => id === me.id));
const toCheck = (people: readonly Person[], entries: readonly Entry[]): number => {
  const me = people.find((p) => p.me);
  return entries.filter((e) => !isPayment(e) && !e.question?.kept && forMe(e, me)).length;
};

// ------------------------------------------------------------------ names

const plain = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
export const sameName = (a: string, b: string): boolean => plain(a) === plain(b);

/** `name`, or the first of "name 2", "name 3" that nobody in `taken` has: two people in a group are never called the same. */
export function freeName(name: string, taken: readonly string[]): string {
  for (let i = 1; ; i++) {
    const tail = i === 1 ? "" : ` ${i}`, tried = `${name.slice(0, NAME_MAX - tail.length).trim()}${tail}`;
    if (!taken.some((t) => sameName(t, tried))) return tried;
  }
}

/** One line without doubled spaces or control characters. */
export const oneLine = (s: string): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim();

/** What a name or an id means among `all`: exactly that one, or the only one that starts with it or has it as a word. */
export function find<T extends { id: string; name: string }>(all: readonly T[], given: string): T[] {
  const byId = all.filter((x) => x.id === given.trim());
  if (byId.length) return byId;
  const same = all.filter((x) => sameName(x.name, given));
  const want = plain(given);
  return same.length || !want ? same : all.filter((x) => ` ${plain(x.name)}`.includes(` ${want}`));
}

/** "Ana, Ben and Carla" */
export const andWords = (words: readonly string[]): string => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);

/** "ana" typed in a hurry is Ana. A name with a capital anywhere, a digit or an address stays as it was typed. */
const asName = (n: string): string => (/^\p{Ll}/u.test(n) && !/[\p{Lu}\d@]/u.test(n) ? n.charAt(0).toUpperCase() + n.slice(1) : n);
/** Several names typed in one line: "Ana, Ben and Carla". Doubled ones once. */
export function splitNames(typed: string): string[] {
  const names = typed.split(/[,;\n]| and | & /i).map((n) => asName(oneLine(n))).filter(Boolean);
  return names.filter((n, i) => names.findIndex((x) => sameName(x, n)) === i);
}

/** Why this cannot be the name of someone in the group, or null. */
export function nameProblem(name: string, others: readonly Pick<Person, "name">[]): string | null {
  if (!name) return "Type a name.";
  if (name.length > NAME_MAX) return `A name can be up to ${NAME_MAX} characters.`;
  if ([ME, "you", "I", "myself"].some((me) => sameName(name, me))) return "You are in the group already. Give the others by their names.";
  const taken = others.find((p) => sameName(p.name, name));
  return taken ? `${taken.name} is in the group already. Add something to tell them apart, like ${taken.name.slice(0, NAME_MAX - 3)} B.` : null;
}

/** Why a new person may not go by the name the person who keeps the group has given as their own (`mine`), or null: they would be in it twice. */
export const ownNameProblem = (name: string, mine: string | null): string | null =>
  mine && sameName(name, mine) ? `${name} is your own name, and you are in the group already. Leave it out. For someone else called ${name}, add something to tell you apart, like ${name.slice(0, NAME_MAX - 3)} B.` : null;
