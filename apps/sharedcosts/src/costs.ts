// From what a person or the Agent gives to a cost or a payment that adds up, or one sentence that says what to change. The form
// runs the same function while the person types, so what it shows is what will be kept. Pure.
import { isCurrency } from "@mini/types/currencies";
import { isDay } from "./days";
import { type Cost, find, type Group, ME, NOTE_MAX, oneLine, type Payment, type Person, sameName, type Share, type Split, SPLITS, stillIn, worthOf, WHAT_MAX } from "./group";
import { isKind, isStoredKind, KINDS } from "./kinds";
import { type Item, ITEM_MAX, ITEMS_MAX, sharesOf, sumOf } from "./items";
import { decimalsToShow, MAX_MINOR, plainMoney, readAmount, readRate, toDecimal } from "./money";
import { comesOn } from "./monthly";
import { shareOut } from "./split";

type Typed = string | number;
export interface CostFields {
  what?: string;
  amount?: Typed;
  date?: string;
  /** One person who paid it all; or `paid`, with what each of several paid. */
  paidBy?: string;
  paid?: { person: string; amount: Typed }[];
  /** Whom it is shared between equally. Everyone who has not left without it. */
  for?: string[];
  split?: Split;
  /** For the other ways to split: each person's number of parts, exact amount or percent. */
  shares?: { person: string; value: Typed }[];
  /** A bill by who had what: each item with what it cost and who had it, everyone without `for`. Takes the place of `for`, `split` and `shares`. */
  items?: { what?: string; amount?: Typed; for?: string[] }[];
  currency?: string;
  rate?: Typed;
  /** The rate says how much of the cost's currency one unit of the group's currency buys. */
  rateOtherWay?: boolean;
  note?: string;
  /** What kind of cost it is (kinds.ts). An empty one leaves that to its words. */
  category?: string;
  /** It comes every month: the next one can be added from it. A number is the day it comes on, for one that came earlier in a short month. */
  monthly?: boolean | number;
}
export interface PaymentFields { from?: string; to?: string; amount?: Typed; date?: string; note?: string }

/** Which part of the form a sentence belongs to. */
export type Place = "what" | "amount" | "date" | "paid" | "for" | "rate" | "note" | "to" | `item.${number}`;
export interface Problem { help: string; at: Place }
class Wrong extends Error { constructor(readonly at: Place, readonly help: string) { super(help); } }
const wrong = (at: Place, help: string): never => { throw new Wrong(at, help); };

/** Runs a reading, and gives its problem back as a value. */
function reading<T>(work: () => T): { ok: T } | Problem {
  try { return { ok: work() }; } catch (e) { if (e instanceof Wrong) return { help: e.help, at: e.at }; throw e; }
}

/** The one person a name or an id means. */
export function personIn(people: readonly Person[], given: unknown): Person | string {
  const names = people.map((p) => p.name).join(", ");
  if (typeof given !== "string" || !given.trim()) return `Give a name. In the group are: ${names}.`;
  const me = people.find((p) => p.me);
  if (me && /^(me|you|i|myself)$/i.test(given.trim())) return me;
  const found = find(people, given), [one] = found;
  if (one && found.length === 1) return one;
  return found.length ? `“${oneLine(given)}” could be ${found.map((p) => p.name).join(" or ")}. Give the full name.` : `There is no “${oneLine(given)}” in the group. In it are: ${names}.`;
}

const personAt = (people: readonly Person[], given: unknown, at: Place): string => { const p = personIn(people, given); return typeof p === "string" ? wrong(at, p) : p.id; };

function note(given: unknown): { note?: string } {
  if (given === undefined) return {};
  const t = typeof given === "string" ? given.trim() : wrong("note", "The note must be text.");
  if (t.length > NOTE_MAX) wrong("note", `The note can be up to ${NOTE_MAX} characters.`);
  return t ? { note: t } : {};
}
/** `was`: one from a later version of the app stays as long as nobody chooses another. */
function category(given: unknown, was?: string): { category?: string } {
  if (given === undefined || given === "") return {};
  return isKind(given) || (given === was && isStoredKind(given)) ? { category: given } : wrong("note", `category is one of: ${KINDS.join(", ")}.`);
}
const day = (given: string | undefined, today: string): string => (given === undefined ? today : isDay(given) ? given : wrong("date", "Choose a real day, written like 2026-12-03."));

function amountOf(given: unknown, code: string, at: Place): number {
  if (typeof given !== "string" && typeof given !== "number") return wrong(at, "Type the amount.");
  const r = readAmount(given, code);
  return "minor" in r ? r.minor : wrong(at, r.help);
}
/** One of several amounts that add up to the whole: left empty or 0, the person has no part in it. */
const partOf = (given: unknown, code: string, at: Place): number => (given === undefined || (typeof given === "string" && /^[0.,\s]*$/.test(given)) || given === 0 ? 0 : amountOf(given, code, at));

/** Percent as hundredths of one: "33.33" is 3333. */
function percentOf(given: unknown): number {
  const m = /^(\d{1,3})(?:[.,](\d{1,2}))?\s*%?$/.exec(String(given ?? "").trim());
  if (given === undefined || given === "") return 0;
  if (!m) return wrong("for", "Type each percent as a number with at most two decimals, like 33.33.");
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}
const PARTS_MAX = 1000;
function countOf(given: unknown): number {
  const t = String(given ?? "").trim();
  return !t ? 0 : /^\d+$/.test(t) && Number(t) <= PARTS_MAX ? Number(t) : wrong("for", "Parts are whole numbers, like 2 for a couple and 1 for one person.");
}

/** Everyone once, in the order of the group, without those who have nothing. */
function tidy(shares: readonly Share[], people: readonly Person[], at: Place): Share[] {
  const twice = shares.find(([id], i) => shares.findIndex(([x]) => x === id) !== i);
  if (twice) wrong(at, `${people.find((p) => p.id === twice[0])?.name} is given twice.`);
  return people.flatMap((p) => shares.filter(([id, n]) => id === p.id && n > 0));
}

/** "₹40 of ₹120 is missing", when amounts for several people do not add up to the whole. */
function mustAddUp(shares: readonly Share[], amount: number, code: string, at: Place, whose: string): void {
  const sum = shares.reduce((n, [, x]) => n + x, 0), say = (n: number): string => plainMoney(n, code);
  if (sum < amount) wrong(at, `${whose} to ${say(sum)}. ${say(amount - sum)} of ${say(amount)} is missing.`);
  if (sum > amount) wrong(at, `${whose} to ${say(sum)}. That is ${say(sum - amount)} more than ${say(amount)}.`);
}

function sharesFrom(f: CostFields, amount: number, code: string, people: readonly Person[]): Pick<Cost, "split" | "of"> {
  const split = f.split ?? "equally";
  if (!SPLITS.includes(split)) wrong("for", `split is one of: ${SPLITS.join(", ")}.`);
  if (split === "equally") {
    if (f.shares) wrong("for", "Give split as parts, amounts or percent when you give shares.");
    if (f.for !== undefined && !Array.isArray(f.for)) wrong("for", "for is a list of names, like [\"Me\", \"Ana\"].");
    const of = tidy([...new Set((f.for ?? stillIn(people).map((p) => p.id)).map((x) => personAt(people, x, "for")))].map((id): Share => [id, 1]), people, "for");
    return of.length ? { split, of } : wrong("for", "Choose at least one person it was for.");
  }
  if (!Array.isArray(f.shares)) wrong("for", "Give each person's share.");
  const read = split === "parts" ? countOf : split === "percent" ? percentOf : (v: unknown): number => partOf(v, code, "for");
  const of = tidy((f.shares ?? []).map((s): Share => [personAt(people, s?.person, "for"), read(s?.value)]), people, "for");
  if (!of.length) wrong("for", split === "parts" ? "Give at least one person a part." : split === "percent" ? "Type each person's percent. They add up to 100." : "Type each person's amount.");
  if (split === "amounts") mustAddUp(of, amount, code, "for", "The amounts add up");
  if (split === "percent") {
    const sum = of.reduce((n, [, x]) => n + x, 0);
    // Three times 33.33 is what people type for a third each. It is shared out as thirds.
    if (Math.abs(sum - 10_000) > of.length) wrong("for", `The percents add up to ${sum / 100}. They need to add up to 100.`);
  }
  return { split, of };
}

/** Nothing typed in it yet: the form keeps such a row, and it is passed over. */
const blank = (i: NonNullable<CostFields["items"]>[number] | undefined): boolean => !i?.for?.length && !String(i?.what ?? "").trim() && !String(i?.amount ?? "").trim();
function itemsFrom(f: CostFields, amount: number, code: string, people: readonly Person[]): Pick<Cost, "split" | "of" | "items"> {
  if (f.for !== undefined || f.shares !== undefined || (f.split !== undefined && f.split !== "amounts")) wrong("for", "Give items alone, without for, split or shares.");
  if (!Array.isArray(f.items)) wrong("for", "items is a list of what was on the bill, each with what, amount and for.");
  const items = (f.items ?? []).flatMap((i, n): Item[] => {
    if (blank(i)) return [];
    const at: Place = `item.${n}`, what = oneLine(typeof i.what === "string" ? i.what : "") || `Item ${n + 1}`;
    if (what.length > ITEM_MAX) wrong(at, `What an item is called can be up to ${ITEM_MAX} characters.`);
    if (!String(i.amount ?? "").trim()) wrong(at, `Type what ${what} cost.`);
    if (i.for !== undefined && !Array.isArray(i.for)) wrong(at, "for is a list of names, like [\"Me\", \"Ana\"].");
    const whose = [...new Set((i.for ?? stillIn(people).map((p) => p.id)).map((x) => personAt(people, x, at)))];
    return [{ what, amount: amountOf(i.amount, code, at), for: whose.length ? whose : wrong(at, `Choose who had ${what}.`) }];
  });
  if (!items.length) wrong("item.0", "Add what was on the bill, and who had it.");
  if (items.length > ITEMS_MAX) wrong("for", `A bill can have up to ${ITEMS_MAX} items.`);
  return { split: "amounts", of: tidy(sharesOf(items, amount), people, "for"), items };
}

/** What the items typed so far come to, or null while there is one that cannot be read. */
export function itemsTotal(items: NonNullable<CostFields["items"]>, code: string): number | null {
  const r = reading(() => items.flatMap((i, n) => (blank(i) ? [] : [{ amount: amountOf(i.amount, code, `item.${n}`) }])));
  return "ok" in r && r.ok.length && sumOf(r.ok) <= MAX_MINOR ? sumOf(r.ok) : null;
}

type Kept = Pick<Cost, "id" | "at" | "by" | "spent" | "monthly" | "category">;
type Within = Pick<Group, "people" | "currency">;

/** A cost from its fields. */
export const costFrom = (f: CostFields, group: Within, today: string, { monthly: cameOn, category: was, ...kept }: Kept): { ok: Cost } | Problem => reading(() => {
  const { people, currency: home } = group;
  const code = f.currency === undefined ? home : typeof f.currency === "string" ? f.currency.trim().toUpperCase() : "";
  if (!isCurrency(code)) wrong("rate", "The currency is a three-letter code in use today, like INR, EUR or USD.");
  const what = typeof f.what === "string" ? oneLine(f.what) : "";
  const amount = amountOf(f.amount, code, "amount");
  let other: Cost["other"];
  if (code !== home) {
    if (f.rate === undefined || f.rate === "") wrong("rate", `Type the rate: how much ${f.rateOtherWay ? `${code} is 1 ${home}` : `${home} is 1 ${code}`}. Shared costs never looks one up.`);
    const r = readRate(f.rate ?? "");
    other = { currency: code, rate: "rate" in r ? r.rate : wrong("rate", r.help), ...(f.rateOtherWay ? { flipped: true as const } : {}) };
    const value = worthOf({ amount, other }, home);
    if (value < 1 || value > MAX_MINOR) wrong("rate", `At that rate the cost is ${value < 1 ? "less than the smallest amount" : "more than can be kept"} in ${home}. Check the rate.`);
  }
  if (f.paid !== undefined && !Array.isArray(f.paid)) wrong("paid", "paid is a list of people with what each paid.");
  const paid = f.paid ? tidy(f.paid.map((s): Share => [personAt(people, s?.person, "paid"), partOf(s?.amount, code, "paid")]), people, "paid")
    : [[personAt(people, f.paidBy ?? ME, "paid"), amount] as const];
  if (f.paid) mustAddUp(paid, amount, code, "paid", "What was paid adds up");
  const shared = f.items === undefined ? sharesFrom(f, amount, code, people) : itemsFrom(f, amount, code, people);
  const date = day(f.date, today);
  if (!what) wrong("what", "Write what it was for, like dinner.");
  if (what.length > WHAT_MAX) wrong("what", `What it was for can be up to ${WHAT_MAX} characters.`);
  return { ...kept, date, what, amount, paid, ...shared, ...(other ? { other } : {}), ...note(f.note), ...category(f.category, was), ...(f.monthly ? { monthly: comesOn(date, f.monthly === true ? cameOn : f.monthly) } : {}) };
});

/** The fields a cost came from, amounts as decimals. All of them, so that giving them again takes away what came since. People are named by id, so a later change of name does not matter. */
export function fieldsOf(c: Cost, home: string): CostFields {
  const dec = (n: number): number => toDecimal(n, c.other?.currency ?? home), [first] = c.paid;
  return {
    what: c.what, amount: dec(c.amount), date: c.date, note: c.note ?? "", category: c.category ?? "", monthly: c.monthly ?? false,
    ...(c.paid.length === 1 && first ? { paidBy: first[0] } : { paid: c.paid.map(([person, n]) => ({ person, amount: dec(n) })) }),
    ...(c.items ? { items: c.items.map((i) => ({ what: i.what, amount: dec(i.amount), for: [...i.for] })) } : c.split === "equally" ? { for: c.of.map(([id]) => id) } : { split: c.split, shares: c.of.map(([person, n]) => ({ person, value: c.split === "percent" ? n / 100 : c.split === "amounts" ? dec(n) : n })) }),
    currency: c.other?.currency ?? home, ...(c.other ? { rate: c.other.rate, rateOtherWay: !!c.other.flipped } : {}),
  };
}

/** A cost with some fields changed: what is given wins, and takes away what it replaces. */
export function changedFields(was: CostFields, now: CostFields): CostFields {
  const f: CostFields = { ...was };
  if (now.paidBy !== undefined) delete f.paid;
  if (now.paid !== undefined) delete f.paidBy;
  if (now.for !== undefined || now.split === "equally") { delete f.shares; delete f.split; }
  if (now.shares !== undefined) delete f.for;
  if (now.items !== undefined) { delete f.for; delete f.split; delete f.shares; }
  if (now.for !== undefined || now.split !== undefined || now.shares !== undefined) delete f.items;
  if (now.currency !== undefined && now.currency !== was.currency) { delete f.rate; delete f.rateOtherWay; }
  return { ...f, ...Object.fromEntries(Object.entries(now).filter(([, v]) => v !== undefined)) };
}

export const paymentFrom = (f: PaymentFields, group: Within, today: string, kept: Pick<Payment, "id" | "at" | "by" | "got">): { ok: Payment } | Problem => reading(() => {
  const from = personAt(group.people, f.from ?? ME, "paid"), to = personAt(group.people, f.to, "to");
  if (from === to) wrong("to", "Choose two different people.");
  return { ...kept, date: day(f.date, today), from, to, amount: amountOf(f.amount, group.currency, "amount"), ...note(f.note) };
});

/**
 * Shares what is still missing equally between those with nothing typed yet: for a bill where some know what they had and the
 * rest is split. Null when nothing is missing, or nobody is left to take it.
 */
export function shareRest(given: readonly { person: string; value: string }[], split: "amounts" | "percent", amount: number, code: string): { person: string; value: string }[] | null {
  const r = reading(() => given.map((g) => (split === "percent" ? percentOf(g.value) : partOf(g.value, code, "for"))));
  if ("help" in r) return null;
  const left = (split === "percent" ? 10_000 : amount) - r.ok.reduce((n, x) => n + x, 0), empty = given.flatMap((_, i) => (r.ok[i] === 0 ? [i] : []));
  if (left <= 0 || !empty.length) return null;
  const parts = shareOut(left, empty.map(() => 1));
  return given.map((g, i) => {
    const n = parts[empty.indexOf(i)];
    return n === undefined ? g : { person: g.person, value: split === "percent" ? String(n / 100) : toDecimal(n, code).toFixed(decimalsToShow(n, code)) };
  });
}

export interface LastSplit { what: string; date: string; split: "equally" | "parts" | "percent"; /** What each person has in that split, by id: "1" for those in an equal one. */ values: Record<string, string> }
/**
 * How the newest cost called `what` was split, so that the next rent goes like the last one. Null when there is none, when it was
 * split by amounts, which are right for that bill alone, or when somebody in it has left the group.
 */
export function lastSplit(entries: readonly { kind: string; what: string; date: string; split?: Split; shares?: { person: string; value: number }[] }[], what: string, people: readonly (Pick<Person, "id" | "name"> & { hasLeft?: boolean })[]): LastSplit | null {
  const last = what.trim() ? entries.find((e) => e.kind === "cost" && sameName(e.what, what)) : undefined;
  if (!last?.split || !last.shares || last.split === "amounts") return null;
  const { split } = last, values: Record<string, string> = {};
  for (const s of last.shares) {
    const p = people.find((x) => x.name === s.person);
    if (!p || p.hasLeft) return null;
    values[p.id] = split === "equally" ? "1" : String(s.value);
  }
  return { what: last.what, date: last.date, split, values };
}
