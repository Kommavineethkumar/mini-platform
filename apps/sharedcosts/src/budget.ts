// What a group wants to spend: in all, perhaps with its first and last day, or in each month; for everyone together, or for each person.
// How it is kept: `budget` is an amount for everyone and for all of the group's costs, as versions before this one know it. Whatever they
// do not know is in `plan` beside it: only the days while `budget` is there, or else an amount of its own. So an older Mini never takes an
// amount for each person or for a month for the whole, and when it sets a budget, that is the newer one and counts.
// A budget for each month counts from the month it was set or last changed in. The months before it have none. Pure.
import { lastDayOf } from "@mini/sdk/days";
import { dayCount, isDay, isMonth, monthOf } from "./days";
import { MAX_MINOR } from "./money";

export interface Plan { amount?: number; each?: true; /** For each month, from this one on. */ month?: string; from?: string; to?: string }
export interface Budget { amount: number; each: boolean; /** As in Plan. */ since?: string; from?: string; to?: string }
/** The two fields of a group that hold it. */
export interface Kept { budget?: number; plan?: Plan }
export interface Days { from: string; to: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isBudget = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= MAX_MINOR;
const daysIn = (v: Record<string, unknown>): Days | null => (isDay(v.from) && isDay(v.to) && v.from <= v.to ? { from: v.from, to: v.to } : null);

/** The two fields as stored or as a teammate's Mini wrote them: what cannot be read is as if it were not there. */
export function readKept(budget: unknown, plan: unknown): Kept {
  const p = isObj(plan) ? plan : {}, days = daysIn(p);
  if (isBudget(budget)) return { budget, ...(days && p.amount === undefined ? { plan: days } : {}) };
  if (!isBudget(p.amount) || (p.month !== undefined && !isMonth(p.month))) return {};
  return { plan: { amount: p.amount, ...(p.each === true ? { each: true as const } : {}), ...(isMonth(p.month) ? { month: p.month } : days ?? {}) } };
}
export function budgetOf({ budget, plan }: Kept): Budget | null {
  const amount = budget ?? plan?.amount;
  return amount ? { amount, each: !!plan?.each, ...(plan?.month ? { since: plan.month } : {}), ...(plan?.from && plan.to ? { from: plan.from, to: plan.to } : {}) } : null;
}
/** The other way: what is written for a budget. */
export function toKeep(b: Budget | null): Kept {
  if (!b) return {};
  const days = b.from && b.to && !b.since ? { from: b.from, to: b.to } : {};
  if (!b.each && !b.since) return { budget: b.amount, ...(b.from ? { plan: days } : {}) };
  return { plan: { amount: b.amount, ...(b.each ? { each: true as const } : {}), ...(b.since ? { month: b.since } : {}), ...days } };
}
export const sameBudget = (a: Kept, b: Kept): boolean => JSON.stringify(budgetOf(a)) === JSON.stringify(budgetOf(b));

/** What it comes to for everyone who is in the group now: `people` counts those who have not left. */
export const limitOf = (b: Budget, people: number): number => (b.each ? b.amount * people : b.amount);
/** The month a budget for each month is looked at in: this one, or the one asked for when it had a budget by then. */
export const monthFor = (b: Budget, today: string, asked?: string): string | undefined => (!b.since ? undefined : asked && asked >= b.since && asked < monthOf(today) ? asked : monthOf(today));
export const daysOf = (b: Budget, month: string | undefined): Days | null => (month ? { from: `${month}-01`, to: lastDayOf(month) } : b.from && b.to ? { from: b.from, to: b.to } : null);

/** How many days there are, how many are left with today, and which one today is: 0 before the first. */
export function daysLeft({ from, to }: Days, today: string): { days: number; left: number; day: number } {
  const days = dayCount(to) - dayCount(from) + 1, day = Math.min(Math.max(dayCount(today) - dayCount(from) + 1, 0), days);
  return { days, day, left: today > to ? 0 : days - Math.max(day - 1, 0) };
}

// ------------------------------------------------------------------ pace

/** A single cost of this part of the budget or more is no everyday one: a hotel, the rent. */
const LARGE = 1 / 5;
/** Nearer to the budget than this it comes to "about" the budget. */
const ABOUT = 1 / 20;
/** `before`: the first day is still to come. `early`: too few days are over to say. `over`: the last day is. The others say where it ends. */
export type PaceState = "before" | "early" | "within" | "about" | "above" | "over";
export interface Pace { state: PaceState; /** What it comes to in the end, if it goes on like this. */ expected?: number; /** Counted once, and in no rate: paid outside the days, still to come, or large. */ once: number }

/** Where the spending goes: what is counted once, and the everyday costs of the days that are over for each day still to come. Today only
 *  adds to it once it is above a usual day, since it is not over yet. */
export function paceOf(costs: readonly { date: string; value: number }[], limit: number, span: Days, today: string): Pace {
  const { days, day, left } = daysLeft(span, today), done = day - 1;
  const usual = costs.filter((c) => c.date >= span.from && c.date <= span.to && c.date <= today && c.value < limit * LARGE), sum = (all: readonly { value: number }[]): number => all.reduce((n, c) => n + c.value, 0);
  const once = sum(costs) - sum(usual);
  if (!day) return { state: "before", once };
  if (!left) return { state: "over", once };
  // A fifth of the days, and two at least. On the last day there is nothing to look ahead to.
  if (done < Math.max(2, Math.ceil(days / 5)) || left < 2) return { state: "early", once };
  const now = sum(usual.filter((c) => c.date === today)), past = sum(usual) - now, rate = past / done;
  const expected = Math.round(once + past + Math.max(rate, now) + rate * (days - day));
  return { state: expected > limit * (1 + ABOUT) ? "above" : expected >= limit * (1 - ABOUT) ? "about" : "within", expected, once };
}
