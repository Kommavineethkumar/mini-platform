// Amounts of the team's subscriptions: each in the currency it was written down in, which need not be the one of this person's bills.
import { RollingTally } from "@mini/kit";
import { currencyOf } from "@mini/types/currencies";
import { cashOf, type YearSum } from "./teamSubs";
import { type Money, moneyIn } from "@mini/sdk/view-money";

const made = new Map<string, Money>();
export function moneyOf(currency: string): Money {
  const have = made.get(currency) ?? moneyIn(cashOf(currency));
  made.set(currency, have);
  return have;
}
/** In a sentence. */
export const sayPrice = (amount: number, currency: string, about?: boolean): string => `${about ? "about " : ""}${moneyOf(currency).say(amount)}`;
/** "₹55,440 and about $1,200 a year" */
export const sayYear = (sums: readonly YearSum[]): string => {
  const all = sums.map((s) => sayPrice(s.amount, s.currency, s.about)), last = all.pop();
  return `${all.length ? `${all.join(", ")} and ` : ""}${last} a year`;
};
export const Price = ({ amount, currency, about }: { amount: number; currency: string; about?: boolean }) =>
  <span class="bi-amount num">{about && <span class="bi-about">about </span>}<RollingTally value={moneyOf(currency).say(amount)} /></span>;
export const symbolOf = (currency: string): string => currencyOf(currency).symbol;
