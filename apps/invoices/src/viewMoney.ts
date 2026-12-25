// Amounts as the person's own computer writes them: `Intl` of the browser, in their language. Where it cannot (a currency it
// does not know, no `Intl` at all) the worker's plain form stands in, so an amount is never missing.
import { homeNumbers } from "@mini/types/region";
import { currencyOf } from "@mini/types/currencies";
import { decimalsToShow, digitsOf, plainMoney, toDecimal } from "./money";
import type { Writer } from "./words";

/** English written elsewhere groups rupees in thousands; people who use rupees read lakhs. */
const localeFor = (code: string, language: string): string => (code === "INR" && /^en\b/.test(language) ? "en-IN" : language);

export function writerIn(language: string = homeNumbers() ?? "en"): Writer {
  const formats = new Map<string, Intl.NumberFormat | null>();
  const format = (code: string, decimals: number, style: "currency" | "decimal"): Intl.NumberFormat | null => {
    const key = `${code} ${decimals} ${style}`;
    let f = formats.get(key);
    if (f === undefined) {
      try { f = new Intl.NumberFormat(localeFor(code, language), { style, ...(style === "currency" ? { currency: code, currencyDisplay: "narrowSymbol" } : {}), minimumFractionDigits: decimals, maximumFractionDigits: decimals }); } catch { f = null; }
      formats.set(key, f);
    }
    return f;
  };
  return {
    say: (minor, code) => { const d = decimalsToShow(minor, code, true); return format(code, d, "currency")?.format(toDecimal(minor, code)) ?? plainMoney(minor, code, d); },
    full: (minor, code) => format(code, digitsOf(code), "currency")?.format(toDecimal(minor, code)) ?? plainMoney(minor, code, digitsOf(code)),
    bare: (minor, code) => format(code, digitsOf(code), "decimal")?.format(toDecimal(minor, code)) ?? plainMoney(minor, code, digitsOf(code)).replace(currencyOf(code).symbol, "").trim(),
    number: (n) => { try { return new Intl.NumberFormat(language, { maximumFractionDigits: 3 }).format(n); } catch { return String(n); } },
  };
}
