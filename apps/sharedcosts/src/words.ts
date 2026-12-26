// The sentences of the app: who gets back what, who paid, for whom. The person who keeps the group is "you" in a sentence.
// `Say` writes an amount: plainly in the worker, as the person's own language does in the view. Pure.
import { currencyOf } from "@mini/types/currencies";
import { dayInWords } from "./days";
import { andWords, type Cost, effectsOf, type Entry, type Group, isPayment, type Person, type Share, type Sums } from "./group";
import { type Item, sumOf } from "./items";

/** Writes an amount in a currency. */
export type Say = (minor: number, code: string) => string;

export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export const countWord = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

interface Named { name: string; me?: boolean }
/** "you" for the person who keeps the group, else the name. */
export const called = (p: Named | undefined): string => (p?.me ? "you" : p?.name ?? "someone");
const who = (people: readonly Person[], id: string): Person | undefined => people.find((p) => p.id === id);

/** Two currencies can share a sign ($5 and $5): then the other one is written by its code. */
export const needsCode = (code: string, home: string): boolean => code !== home && currencyOf(code).symbol === currencyOf(home).symbol;

/** "gets back ₹40", "owes ₹25", "is even"; for you: "get back ₹40". */
export function stateWords(balance: number, me: boolean, code: string, say: Say): string {
  if (balance === 0) return me ? "are even" : "is even";
  return `${balance > 0 ? (me ? "get back" : "gets back") : me ? "owe" : "owes"} ${say(Math.abs(balance), code)}`;
}

/** Where the person stands in several groups: "You get back ₹1,200 and $5, and owe ₹300". What one group owes them does not pay another, so
 *  the two are not taken from each other. `mine`: their balance in each group, in smallest parts. */
export function mineWords(mine: readonly { balance: number; currency: string }[], say: Say): string {
  const sum = (way: 1 | -1): string => {
    const all = new Map<string, number>();
    for (const { balance, currency } of mine) if (balance * way > 0) all.set(currency, (all.get(currency) ?? 0) + balance * way);
    return andWords([...all].map(([code, n]) => say(n, code)));
  };
  const back = sum(1), owe = sum(-1);
  return back || owe ? `You ${[back && `get back ${back}`, owe && `owe ${owe}`].filter(Boolean).join(", and ")}` : "";
}

/** "3 payments to settle", "Everyone is even", "No costs yet". */
export function groupState(sums: Pick<Sums, "entries" | "payments">): string {
  if (sums.payments) return `${countWord(sums.payments, "payment")} to settle`;
  return sums.entries ? "Everyone is even" : "No costs yet";
}

/** "Settle up by 5 January", "Settle up today", once the day is over "Was to be settled by 5 January", or nothing. */
export function settleWords(day: string | undefined, today: string, name = dayInWords): string {
  const on = day && name(day, today);
  if (!on) return "";
  return on === "today" ? "Settle up today" : `${day < today ? "Was to be settled" : "Settle up"} by ${on}`;
}

interface Found { kind: string; value: number; mine: number }
/** What a search found comes to: "3 costs found, ₹84 in all. Your share is ₹28". A payment is counted and never added to the costs. `mine` is left out for who is not in the group. */
export function foundWords(found: readonly Found[], code: string, say: Say, inIt: boolean): string {
  const spent = found.filter((f) => f.kind === "cost"), paid = found.length - spent.length, all = (of: "value" | "mine"): string => say(spent.reduce((n, f) => n + f[of], 0), code);
  if (!spent.length) return paid ? `${countWord(paid, "payment")} found.` : "";
  return `${countWord(spent.length, "cost")} found, ${all("value")} in all${paid ? `, and ${countWord(paid, "payment")}` : ""}.${inIt ? ` Your share is ${all("mine")}.` : ""}`;
}

/** "₹32,000 of the ₹50,000 budget spent, ₹18,000 left", "₹2,000 over the ₹50,000 budget". */
export function budgetWords(spent: number, budget: number, code: string, say: Say, /** " for December", for a budget for each month. */ when = ""): string {
  const all = say(budget, code), left = budget - spent;
  if (!spent) return `The budget${when} is ${all}`;
  return left > 0 ? `${say(spent, code)} of the ${all} budget${when} spent, ${say(left, code)} left` : left ? `${say(-left, code)} over the ${all} budget${when}` : `All of the ${all} budget${when} is spent`;
}

/** An amount means nothing in another currency. */
export const NO_BUDGET = "The budget was in the old currency, so it was taken away.";

interface Left { left: number; text: string }
/** Said once, with the change that took the group over its budget. */
export const wentOver = (was: Left | undefined, now: Left | undefined): string => (now && now.left < 0 && !(was && was.left < 0) ? ` That is ${now.text}.` : "");

/** "1 payment to confirm", or nothing. */
export const confirmWords = (n: number | undefined): string => (n ? `${countWord(n, "payment")} to confirm` : "");

/** "1 cost to check", or nothing. */
export const checkWords = (n: number | undefined): string => (n ? `${countWord(n, "cost")} to check` : "");
/** "Ben asks to check this: “I was not there”", and once someone did: "Ben asked to check this. Ana said that it is right". */
export function questionWords(q: { by: string; mine: boolean; text?: string; kept?: string; keptByMe?: boolean }): string {
  const asks = `${q.mine ? "You asked" : `${q.by} ${q.kept ? "asked" : "asks"}`} to check this${q.text ? `: “${q.text}”` : ""}`;
  return q.kept ? `${asks}. ${q.keptByMe ? "You" : q.kept} said that it is right` : asks;
}

/** "You paid", "Ana and Ben paid", "4 people paid". */
export function paidWords(paid: readonly Share[], people: readonly Person[]): string {
  return paid.length > 3 ? `${paid.length} people paid` : `${capital(andWords(paid.map(([id]) => called(who(people, id)))))} paid`;
}

/** "for everyone", "for you and Ana", "for 5 of 8 people". */
export function forWords(of: readonly Share[], people: readonly Person[]): string {
  if (of.length === people.length) return "for everyone";
  return of.length > 3 ? `for ${of.length} of ${people.length} people` : `for ${andWords(of.map(([id]) => called(who(people, id))))}`;
}

const splitNames: Record<Cost["split"], string> = { equally: "", parts: "by parts", amounts: "by exact amounts", percent: "by percent" };
export const splitWords = (c: Pick<Cost, "split" | "items">): string => (c.items ? "by who had what" : splitNames[c.split]);

/** What the bill comes to beyond its items, and whose it is. "" when they add up. */
export function beyondWords(items: readonly Item[], amount: number, code: string, say: Say): string {
  const over = amount - sumOf(items);
  if (over === 0) return "";
  return over > 0 ? `The bill is ${say(over, code)} more than the items, like tax or a tip. That is shared by how much each had.` : `The bill is ${say(-over, code)} less than the items, like a discount. That is taken off by how much each had.`;
}

/** "€50, 1 EUR = 90.5 INR": the amount as it was paid and the rate the person typed. "" for a cost in the group's own currency. */
export function otherWords(c: { amount: number; currency?: string; rate?: string; flipped?: boolean }, home: string, say: Say): string {
  if (!c.currency || c.currency === home) return "";
  const [one, many] = c.flipped ? [home, c.currency] : [c.currency, home];
  return `${say(c.amount, c.currency)}, 1 ${one} = ${c.rate} ${many}`;
}

/** What a payment is called: "Ben paid Ana", "You paid Ben". */
export const paymentWords = (from: Named | undefined, to: Named | undefined): string => `${capital(called(from))} paid ${called(to)}`;
/** What a payment still to make is called: "Ben pays Ana", "You pay Ben". */
export const payWords = (from: Named | undefined, to: Named | undefined): string => `${capital(called(from))} ${from?.me ? "pay" : "pays"} ${called(to)}`;

export const titleOf = (e: Entry, people: readonly Person[]): string => (isPayment(e) ? paymentWords(who(people, e.from), who(people, e.to)) : e.what);

const NAMED = 3;
/** What a cost comes to, as it is typed: "Each pays ₹312.50; Ana gets back ₹937.50." */
export function costSentence(c: Cost, group: Pick<Group, "people" | "currency">, say: Say): string {
  const effects = effectsOf(c, group.currency), parts = [...new Set(effects.filter((x) => c.of.some(([id]) => id === x.person)).map((x) => x.part))].sort((a, b) => a - b);
  const clauses: string[] = [];
  if (c.split === "equally" && c.of.length > 1) clauses.push(`Each pays ${parts.map((n) => say(n, group.currency)).join(" or ")}`);
  const payers = effects.filter((x) => x.paid > 0);
  const open = payers.filter((x) => x.paid !== x.part);
  if (!open.length && payers.length === effects.length) return "Everyone here paid their own part, so nobody owes anything.";
  for (const x of open.slice(0, NAMED)) { const p = who(group.people, x.person); clauses.push(`${called(p)} ${stateWords(x.paid - x.part, !!p?.me, group.currency, say)}`); }
  if (open.length > NAMED) clauses.push(`and ${open.length - NAMED} more who paid`);
  return `${capital(clauses.join("; "))}.`;
}
