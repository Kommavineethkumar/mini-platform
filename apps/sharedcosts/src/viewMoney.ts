// Amounts as the person's own computer writes them: `Intl` of the browser, in their language. Where it cannot (a currency it
// does not know, no `Intl` at all) the worker's plain form stands in, so an amount is never missing.
import { decimalsToShow, plainMoney, toDecimal } from "./money";
import { needsCode } from "./words";

/** `decimals`: how many to write, for amounts under each other. Left out, a whole amount has none. */
export type SayIn = (minor: number, code: string, decimals?: number) => string;

/** English written elsewhere groups rupees in thousands; people who use rupees read lakhs. */
const localeFor = (code: string, language: string | undefined): string | undefined => (code === "INR" && /^en\b/.test(language ?? "en") ? "en-IN" : language);

/** How amounts are written beside those of a group in the currency `home`. Whole amounts have no decimals. */
export function moneyIn(home: string, language: string | undefined = typeof navigator === "undefined" ? undefined : navigator.language): SayIn {
  const formats = new Map<string, Intl.NumberFormat | null>();
  return (minor, code, fixed) => {
    const byCode = needsCode(code, home), decimals = fixed ?? decimalsToShow(minor, code), key = `${code} ${decimals}`;
    let f = formats.get(key);
    if (f === undefined) {
      try { f = new Intl.NumberFormat(localeFor(code, language), { style: "currency", currency: code, currencyDisplay: byCode ? "code" : "narrowSymbol", minimumFractionDigits: decimals, maximumFractionDigits: decimals }); } catch { f = null; }
      formats.set(key, f);
    }
    return f ? f.format(toDecimal(minor, code)) : plainMoney(minor, code, byCode, decimals);
  };
}

/** How many decimals a column of amounts needs: none when all are whole. */
export const columnDecimals = (minors: readonly number[], code: string): number => minors.reduce((most, n) => Math.max(most, decimalsToShow(n, code)), 0);
