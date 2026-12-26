// A budget as an action answers it, and in words: written alike on the group's page, in the insights, on paper and for the Agent. Pure.
import { type Budget, type Days, daysLeft, daysOf, limitOf, type PaceState } from "./budget";
import { dayName } from "./days";
import { daysName, monthName } from "./insights";
import { digitsOf, toDecimal } from "./money";
import { budgetWords, type Say, wentOver } from "./words";

/** Amounts in the group's currency, with its decimals. */
export interface BudgetOut {
  /** For everyone together. */
  amount: number; spent: number; /** Below 0 when they are over it. */ left: number; text: string;
  /** For each person, when it was set like that. */
  each?: number;
  /** For each month: the month these figures are of. */
  month?: string;
  /** The first and the last day, how many there are, and how many are left with today. Of the month, for a budget for each month. */
  from?: string; to?: string; days?: number; daysLeft?: number;
  /** What is left for each of those days. */
  perDay?: number;
}
/** What the insights add: where it is going, and the person's own part of an amount for each person. */
export interface BudgetFull extends BudgetOut { /** Which of the days today is; 0 before the first. */ day?: number; pace?: PaceState; expected?: number; once?: number; myPart?: number; today: string }

/** Beside "about": the first two or three digits, and never a part of a smallest coin. */
function roughly(minor: number, digits: number): number {
  const step = 10 ** Math.max(0, String(Math.round(Math.abs(minor))).length - digits);
  return Math.round(minor / step) * step;
}

export function budgetFigures(b: Budget, people: number, spent: number, month: string | undefined, code: string, today: string, say: Say): BudgetOut {
  const limit = limitOf(b, people), left = limit - spent, dec = (n: number): number => toDecimal(n, code), span: Days | null = daysOf(b, month), d = span && daysLeft(span, today);
  const out: BudgetOut = {
    amount: dec(limit), spent: dec(spent), left: dec(left), text: "", ...(b.each ? { each: dec(b.amount) } : {}), ...(month ? { month } : {}), ...(span && d ? { ...span, days: d.days, daysLeft: d.left } : {}),
    // On the last day it is just what is left.
    ...(d && d.left > 1 && left > 0 ? { perDay: dec(roughly(left / d.left, 2)) } : {}),
  };
  return { ...out, text: budgetLine(out, code, say, today) };
}

const minorIn = (code: string) => (n: number): number => Math.round(n * 10 ** digitsOf(code));
const ofMonth = (o: BudgetOut, today: string): string => (o.month ? ` for ${monthName(o.month, today)}` : "");

/** "₹32,000 of the ₹50,000 budget spent, ₹18,000 left" */
export function budgetSpent(o: BudgetOut, code: string, say: Say, today: string): string {
  const minor = minorIn(code);
  return budgetWords(minor(o.spent), minor(o.amount), code, say, ofMonth(o, today));
}
/** "about ₹2,100 a day for the 4 days left" */
const perDayWords = (o: BudgetOut, code: string, say: Say): string => (o.perDay ? `about ${say(minorIn(code)(o.perDay), code)} a day for the ${o.daysLeft} days${o.daysLeft === o.days ? "" : " left"}` : "");
/** Both in one calm line. */
export const budgetLine = (o: BudgetOut, code: string, say: Say, today: string): string => [budgetSpent(o, code, say, today), perDayWords(o, code, say)].filter(Boolean).join(", ");

/** Nearly used: this part of it or less is left. */
const NEARLY = 1 / 10;
/** Said once, with the change that took the group near its budget, to its end or over it. */
export function budgetNews(was: BudgetOut | undefined, now: BudgetOut | undefined, code: string, say: Say, today: string): string {
  if (!now) return "";
  const minor = minorIn(code), near = (b: BudgetOut): boolean => b.left <= b.amount * NEARLY;
  if (now.left < 0) return wentOver(was, { left: now.left, text: budgetSpent(now, code, say, today) }).trim();
  const nothing = now.left === 0;
  if (!near(now) || (was && was.month === now.month && was.amount === now.amount && (nothing ? was.left <= 0 : near(was)))) return "";
  return nothing ? `${budgetSpent(now, code, say, today)}.` : `Only ${say(minor(now.left), code)} of the ${say(minor(now.amount), code)} budget${ofMonth(now, today)} is left.`;
}

/** The person's part of an amount for each person: "Your share is ₹8,000 of your ₹10,000". */
export function myPartWords(part: number, each: number | undefined, code: string, say: Say): string {
  const minor = minorIn(code), n = minor(part), all = each === undefined ? 0 : minor(each);
  return `Your share is ${say(n, code)}${!all ? "" : n > all ? `, ${say(n - all, code)} over your ${say(all, code)}` : ` of your ${say(all, code)}`}`;
}

/** Which day it is, and what is left for each of the others. */
export function dayWords(o: BudgetFull, code: string, say: Say): string[] {
  if (!o.from || !o.to || !o.days || o.day === undefined) return [];
  const when = o.month ? "" : `, ${daysName({ from: o.from, to: o.to }, o.today)}`, per = perDayWords(o, code, say);
  const day = o.pace === "over" ? (o.month ? "" : `The last day was ${dayName(o.to, o.today)}`) : o.day ? `Day ${o.day} of ${o.days}${when}` : `From ${dayName(o.from, o.today)}, for ${o.days === 1 ? "one day" : `${o.days} days`}`;
  return [day, per && per.charAt(0).toUpperCase() + per.slice(1)].filter(Boolean);
}

/** Where it is going, in plain words. Nothing once the money or the days are over: the figures say that. */
export function paceWords(o: BudgetFull, code: string, say: Say): string[] {
  const minor = minorIn(code), rough = (n: number): string => say(roughly(minor(n), 3), code), once = minor(o.once ?? 0);
  if (o.left < 0 || !o.pace || o.pace === "over") return [];
  if (o.pace === "before") return once ? [`${say(once, code)} is paid before the first day. It counts too`] : [];
  if (o.pace === "early") return (o.daysLeft ?? 0) > 1 ? ["It is too early to say where this ends"] : [];
  const end = o.pace === "above" ? `, over the ${say(minor(o.amount), code)} budget` : o.pace === "about" ? ", just about the budget" : ", inside the budget";
  return [`Going on like this, it comes to about ${rough(o.expected ?? 0)}${end}`, ...(once ? [`${say(once, code)} is counted once in that and not for each day: large costs${o.month ? "" : ", or ones paid outside these days"}`] : [])];
}
/** All of it for the Agent and for a screen reader. */
export const aboutWords = (o: BudgetFull, code: string, say: Say): string => [budgetSpent(o, code, say, o.today), ...dayWords(o, code, say), ...paceWords(o, code, say), ...(o.each !== undefined && o.myPart !== undefined ? [myPartWords(o.myPart, o.each, code, say)] : [])].map((s) => `${s}.`).join(" ");
/** One line for a text to share and for paper. A budget for all costs is not one for the period above it, so that is said. */
export const sharedLine = (o: BudgetOut, code: string, say: Say, today: string, all: boolean): string => { const s = budgetSpent(o, code, say, today); return all || o.month ? s : `In all, ${s.replace(/^(All|The) /, (w) => w.toLowerCase())}`; };
