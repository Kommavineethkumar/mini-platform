// How a budget stands in a month, and the words for it: what is left, whether the spending is on pace for the days that are left, and
// what moved in from the months before. The view, the worker, the widget and the Agent all say it through here. Pure.
import { type Book, type Entry, OTHER, signed, sum } from "./book";
import { addMonths, dayNumber, daysInMonth, monthName, monthOf } from "./days";
import type { Cash } from "./money";
import { roughly, type Say } from "./month";

/**
 * planned: the month is still to come. kept: it is over, with something left. In the month it is: unspent; pace; ahead (at this rate it
 * will not last); within (too few payments to speak of a rate, like one rent); nearly (a tenth or less is left); used; over.
 */
export const STATES = ["planned", "unspent", "pace", "within", "ahead", "nearly", "used", "over", "kept"] as const;
export type BudgetState = (typeof STATES)[number];

export interface Standing {
  limit: number;
  /** What moved in from the month before: below 0 when that went over. */
  carried: number;
  spent: number;
  state: BudgetState;
  /** What the month comes to at this rate, where there is enough to go by. */
  projected: number | null;
}

/** A rate needs this many days gone, and payments on this many of them. */
const DAYS_GONE = 5, DAYS_PAID = 3;
/** How far past the budget a month has to be heading before it is said. */
const SLACK = 1.05;
const NEARLY = 0.9;

/**
 * What the month comes to if it goes on like this, or null when that would be a guess: early in the month, or with only a few payments.
 * A payment that is more than a third of what is left beside the larger ones (rent, a school fee) counts once and is no rate, and so does
 * what is written down for a later day.
 */
export function projection(entries: readonly Pick<Entry, "date" | "amount" | "back">[], month: string, today: string): number | null {
  const day = dayNumber(today);
  if (month !== monthOf(today) || day < DAYS_GONE) return null;
  const gone = entries.filter((e) => e.date <= today), so = sum(gone), usual = gone.filter((e) => !e.back).sort((a, b) => b.amount - a.amount);
  let once = 0, rest = sum(usual);
  while (usual[0] && usual[0].amount * 3 > rest) { once += usual[0].amount; rest -= usual[0].amount; usual.shift(); }
  if (new Set(usual.map((e) => e.date)).size < DAYS_PAID) return null;
  return Math.round(once + (Math.max(0, so - once) / day) * daysInMonth(month)) + sum(entries) - so;
}

/** `entries` are those of the budget, in this month. */
export function standing(entries: readonly Pick<Entry, "date" | "amount" | "back">[], limit: number, carried: number, month: string, today: string): Standing {
  const spent = sum(entries), all = limit + carried, left = all - spent, now = monthOf(today), projected = projection(entries, month, today);
  const state = (): BudgetState => {
    if (month > now) return "planned";
    if (left < 0) return "over";
    if (left === 0) return "used";
    if (month < now) return "kept";
    if (!entries.length) return "unspent";
    const lasts = projected === null ? null : projected <= all;
    if (spent >= all * NEARLY && !lasts) return "nearly";
    if (projected !== null) return projected > all * SLACK ? "ahead" : "pace";
    return spent / all <= dayNumber(today) / daysInMonth(month) ? "pace" : "within";
  };
  return { limit, carried, spent, state: state(), projected };
}

export const leftOf = (s: Pick<Standing, "limit" | "carried" | "spent">): number => s.limit + s.carried - s.spent;

/** "31st" */
const nth = (n: number): string => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

/** How it is going, in a few words. What is left stands beside it, so it is only said where the words need it. */
export function paceWords(s: Standing, month: string, cash: Cash, say: Say): string {
  switch (s.state) {
    case "planned": return s.spent ? `Planned, with ${say(s.spent)} written down already` : "Planned";
    case "unspent": return "Nothing spent yet";
    case "pace": return "On pace";
    case "within": return "Within budget";
    case "ahead": return `Ahead of pace: at this rate about ${say(roughly(s.projected ?? s.spent, cash))} by the ${nth(daysInMonth(month))}`;
    case "nearly": return "Nearly used";
    case "used": return "Used up";
    case "over": return "Over budget";
    case "kept": return "Stayed within budget";
  }
}

/** "₹900 left", "₹400 over" or "Nothing left". */
export function leftWords(s: Pick<Standing, "limit" | "carried" | "spent">, say: Say): string {
  const left = leftOf(s);
  return left < 0 ? `${say(-left)} over` : left === 0 ? "Nothing left" : `${say(left)} left`;
}

/** "₹340 of ₹500", or "₹340 spent" where the month before went over by all of it: "of -₹50" says nothing. */
export const spentWords = (s: Pick<Standing, "limit" | "carried" | "spent">, say: Say): string => (s.limit + s.carried > 0 ? `${say(s.spent)} of ${say(s.limit + s.carried)}` : `${say(s.spent)} spent`);

/** The short form beside a category's bar in the month, and in the command bar. */
export const shortWords = (s: Pick<Standing, "limit" | "carried" | "spent" | "state">, say: Say): string =>
  s.state === "used" ? "Used up" : s.state === "nearly" ? `Nearly used, ${leftWords(s, say)}` : leftWords(s, say);

/** Where the budget comes from: "₹3,000 a month + ₹450 from November". `later`: the month before is not over, so what it leaves is not known. */
export function basisWords(limit: number, carried: number, carries: boolean, month: string, today: string, say: Say): string {
  const before = monthName(addMonths(month, -1), today), each = `${say(limit)} a month`;
  if (carries && month > monthOf(today)) return `${each}, plus what is left in ${before}`;
  return carried > 0 ? `${each} + ${say(carried)} from ${before}` : carried < 0 ? `${each}, less ${say(-carried)} that ${before} went over` : each;
}

const RANK: Partial<Record<BudgetState, number>> = { nearly: 1, used: 2, over: 3 };
/** What to say when a new entry took a budget into being nearly used, used up or over: "The Food budget is nearly used, ₹120 left." */
export function crossedWords(name: string, was: Standing, now: Standing, say: Say): string | null {
  const to = RANK[now.state] ?? 0;
  if (to <= (RANK[was.state] ?? 0)) return null;
  return `${name} is ${now.state === "nearly" ? `nearly used, ${leftWords(now, say)}` : now.state === "used" ? "used up" : `now ${leftWords(now, say)}`}.`;
}

/** Which category an entry counts under: one that is gone counts under Other. */
export const countsUnder = (e: Pick<Entry, "cat">, book: Pick<Book, "categories">): string => (book.categories.some((c) => c.id === e.cat) ? e.cat : OTHER);

/** What was spent in each category. */
export function spentBy(entries: readonly Entry[], book: Pick<Book, "categories">): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of entries) { const id = countsUnder(e, book); out.set(id, (out.get(id) ?? 0) + signed(e)); }
  return out;
}

/** To two figures, and never below one whole: "about ₹5,200" for ₹5,234.17. */
export function about(minor: number, cash: Cash): number {
  const one = 10 ** cash.scale, step = Math.max(one, 10 ** (Math.floor(Math.log10(Math.max(1, minor))) - 1));
  return Math.max(one, Math.round(minor / step) * step);
}

/** Full months the suggestion looks back on. */
export const USUAL_MONTHS = 3;
/** The months before this one that a usual month is worked out from, oldest first: at most three, from the first one with entries. */
export function usualMonths(all: readonly string[], today: string): string[] {
  const first = [monthOf(today), ...all].sort()[0] ?? "", months: string[] = [];
  for (let i = USUAL_MONTHS; i > 0; i--) { const m = addMonths(monthOf(today), -i); if (m >= first) months.push(m); }
  return months;
}
