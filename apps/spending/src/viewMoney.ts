// Amounts as the person's own computer writes them: `Intl` of the browser, in their language. Where it cannot (a currency it
// does not know, no `Intl` at all) the worker's plain form stands in, so an amount is never missing.
import type { Cash } from "./money";
import { decimalsToShow, plainMoney, toDecimal } from "./money";

export interface Money {
  cash: Cash;
  /** In a sentence: whole amounts without decimals. */
  say: (minor: number) => string;
  /** In a column: every amount with the same number of decimals. */
  column: (minor: number, decimals: number) => string;
}

/** English written elsewhere groups rupees in thousands; people who use rupees read lakhs. */
const localeFor = (code: string, language: string | undefined): string | undefined => (code === "INR" && /^en\b/.test(language ?? "en") ? "en-IN" : language);

export function moneyIn(cash: Cash, language: string | undefined = typeof navigator === "undefined" ? undefined : navigator.language): Money {
  const formats = new Map<number, Intl.NumberFormat | null>();
  const column = (minor: number, decimals: number): string => {
    let f = formats.get(decimals);
    if (f === undefined) {
      try { f = new Intl.NumberFormat(localeFor(cash.code, language), { style: "currency", currency: cash.code, currencyDisplay: "narrowSymbol", minimumFractionDigits: decimals, maximumFractionDigits: decimals }); } catch { f = null; }
      formats.set(decimals, f);
    }
    return f ? f.format(toDecimal(minor, cash)) : plainMoney(minor, cash, decimals);
  };
  return { cash, column, say: (minor) => column(minor, decimalsToShow(minor, cash, true)) };
}

/** For a screen reader: "minus $5", since many leave out the sign of "-$5". */
export const spokenMoney = (money: Money, minor: number): string => (minor < 0 ? `minus ${money.say(-minor)}` : money.say(minor));

/** How many decimals a column of amounts needs: none when all are whole. */
export const columnDecimals = (minors: readonly number[], cash: Cash): number => minors.reduce((most, n) => Math.max(most, decimalsToShow(n, cash, true)), 0);
