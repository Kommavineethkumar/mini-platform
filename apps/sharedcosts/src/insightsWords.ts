// The sentences of the insights, written alike on screen, on paper, in the text to copy and for the Agent. `Say` writes the amounts. Pure.
import type { InsightsOut } from "./insightsOut";
import { digitsOf } from "./money";
import type { Say } from "./words";
import { capital, countWord } from "./words";

type Minor = (amount: number) => number;
export interface Money { currency: string; say: Say; /** The answers carry decimals; words are made from whole parts. */ minor: Minor }
const words = ({ currency, say, minor }: Money) => (n: number): string => say(minor(n), currency);

/** "₹12,000 for 8 costs". */
export const spentWords = (o: Pick<InsightsOut, "total" | "costs">, m: Money): string => (o.costs ? `${words(m)(o.total)} for ${countWord(o.costs, "cost")}` : "no costs");
/** "About ₹3,200 in a usual month", "About ₹900 a day". Cents say nothing beside a word like "about", unless there is little else. */
export function usualWords({ usual }: Pick<InsightsOut, "usual">, m: Money): string {
  if (!usual) return "";
  const one = 10 ** digitsOf(m.currency), exact = m.minor(usual.amount);
  return `About ${m.say(exact < 10 * one ? exact : Math.round(exact / one) * one, m.currency)} ${usual.unit === "month" ? "in a usual month" : "a day"}`;
}
/** "₹500 more than in November", "₹40 less than in the 10 days before", "The same as in October". Nothing where both are. */
export function beforeWords(o: Pick<InsightsOut, "before">, m: Money): string {
  if (!o.before) return "";
  const { called, total, change } = o.before, say = words(m), when = `${called.startsWith("the day ") ? "on" : "in"} ${called}`;
  // “No costs” is said beside it, and nothing twice says nothing.
  if (!total) return change ? `Nothing was spent ${when}` : "";
  return change ? `${say(Math.abs(change))} ${change > 0 ? "more" : "less"} than ${when}` : `The same as ${when}`;
}
/** "Paid ₹300 more than their share". */
export function differenceWords(p: { paid: number; part: number; me?: boolean }, m: Money): string {
  const by = m.minor(p.paid) - m.minor(p.part);
  if (!p.paid && !p.part) return "In none of these costs";
  return by ? `Paid ${m.say(Math.abs(by), m.currency)} ${by > 0 ? "more" : "less"} than ${p.me ? "your" : "their"} share` : `Paid just ${p.me ? "your" : "their"} share`;
}
/** "Paid ₹800, share ₹400, gave ₹50, got ₹20": what is not there is left out. */
export function madeWords(b: { paid: number; part: number; gave: number; got: number }, m: Money): string {
  const say = words(m), out = [b.paid && `paid ${say(b.paid)}`, b.part && `share ${say(b.part)}`, b.gave && `gave ${say(b.gave)}`, b.got && `got ${say(b.got)}`].filter(Boolean).join(", ");
  return out ? capital(out) : "In no cost or payment yet";
}
export const percentWords = (n: number): string => (n ? `${n}%` : "under 1%");

/** The period, what it came to, and who paid what of it: the lines above who owes whom. `name` writes a person as the others know them. */
export function totalsLines(o: InsightsOut, m: Money, name: (p: { name: string; me: boolean }) => string): string[] {
  const say = words(m), in_ = o.people.filter((p) => p.paid || p.part);
  return [`${o.label}: ${spentWords(o, m)}.`, ...(o.usual ? [`${usualWords(o, m)}.`] : []), ...(o.kinds.length > 1 ? ["", ...o.kinds.map((k) => `${k.name}: ${say(k.total)}`)] : []), ...(in_.length ? ["", ...in_.map((p) => `${name(p)} paid ${say(p.paid)}, share ${say(p.part)}`)] : [])];
}
