// Reading a change to a group's budget as an action gives it, and the budget with its pace as the insights answer it. Pure.
import { type Budget, budgetOf, daysLeft, daysOf, limitOf, monthFor, paceOf } from "./budget";
import { budgetFigures, type BudgetFull } from "./budgetWords";
import { sayIn } from "./answers";
import { isDay, isMonth, monthOf } from "./days";
import { budgetFor, effectsOf, type Entry, type Group, isPayment, worthOf } from "./group";
import { readAmount, toDecimal } from "./money";

export interface BudgetFields {
  /** 0 or an empty one takes it away. */
  budget?: string | number;
  budgetEach?: boolean; budgetMonthly?: boolean;
  /** Both, or empty for no days. */
  budgetFrom?: string; budgetTo?: string;
  /** From an undo: the month that a budget for each month counted from. */
  budgetSince?: string;
}
const FIELDS = ["budget", "budgetEach", "budgetMonthly", "budgetFrom", "budgetTo", "budgetSince"] as const;

/** What a change can put back, as it stands. */
export const heldBudget = (b: Budget | null, code: string): Required<BudgetFields> => ({ budget: b ? toDecimal(b.amount, code) : 0, budgetEach: !!b?.each, budgetMonthly: !!b?.since, budgetFrom: b?.from ?? "", budgetTo: b?.to ?? "", budgetSince: b?.since ?? "" });

/** The budget as it is to be: what was not named stays as it was. Null for none, undefined when nothing about it was given, and a sentence
 *  that says what to change. */
export function budgetFrom(given: BudgetFields, was: Budget | null, code: string, today: string): Budget | null | undefined | string {
  if (FIELDS.every((f) => given[f] === undefined)) return undefined;
  const { budget } = given;
  if (budget === 0 || (typeof budget === "string" && /^[0.,\s]*$/.test(budget))) return null;
  const r = budget === undefined ? was && { minor: was.amount } : typeof budget === "string" || typeof budget === "number" ? readAmount(budget, code) : { help: "Type the budget as a number." };
  if (!r) return "Give the budget too: how much the group wants to spend.";
  if ("help" in r) return r.help;
  const amount = r.minor, each = given.budgetEach ?? !!was?.each, monthly = given.budgetMonthly ?? (!!was?.since && !given.budgetFrom);
  if (monthly) {
    if (given.budgetFrom || given.budgetTo) return "A budget for each month has no first and last day. Leave the days out, or set it for the whole time.";
    const same = was?.since && was.amount === amount && was.each === each ? was.since : monthOf(today), since = isMonth(given.budgetSince) && given.budgetSince <= monthOf(today) ? given.budgetSince : same;
    return { amount, each, since };
  }
  const from = given.budgetFrom ?? was?.from ?? "", to = given.budgetTo ?? was?.to ?? "";
  if (!from && !to) return { amount, each };
  if (!isDay(from) || !isDay(to)) return "Give both the first and the last day, or neither.";
  return from > to ? "The first day is after the last one." : { amount, each, from, to };
}

/** `month`: the one that is looked at, when that is not this one. */
export function budgetIn(g: Group, entries: readonly Entry[], today: string, asked?: string): BudgetFull | undefined {
  const b = budgetOf(g);
  if (!b) return undefined;
  const month = monthFor(b, today, asked), its = entries.flatMap((e) => (isPayment(e) || (month && monthOf(e.date) !== month) ? [] : [e])), costs = its.map((c) => ({ date: c.date, value: worthOf(c, g.currency) }));
  const people = budgetFor(g.people, month === monthOf(today)), spent = costs.reduce((n, c) => n + c.value, 0), limit = limitOf(b, people), span = daysOf(b, month), pace = span && paceOf(costs, limit, span, today), me = g.people.find((p) => p.me), dec = (n: number): number => toDecimal(n, g.currency);
  const mine = me && its.reduce((n, c) => n + (effectsOf(c, g.currency).find((x) => x.person === me.id)?.part ?? 0), 0);
  return {
    ...budgetFigures(b, people, spent, month, g.currency, today, sayIn(g.currency)), today, ...(b.each && mine !== undefined ? { myPart: dec(mine) } : {}),
    ...(pace && span ? { day: daysLeft(span, today).day, pace: pace.state, ...(pace.expected === undefined ? {} : { expected: dec(pace.expected) }), once: dec(pace.once) } : {}),
  };
}
