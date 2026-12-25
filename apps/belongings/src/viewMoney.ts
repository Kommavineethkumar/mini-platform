// Amounts as the person's own computer writes them: `Intl` of the browser, in their language. Where it cannot (a currency it
// does not know, no `Intl` at all) the worker's plain form stands in, so an amount is never missing.
import { homeNumbers } from "@mini/types/region";
import { decimalsToShow, plainMoney, toDecimal } from "./money";

/** English written elsewhere groups rupees in thousands; people who use rupees read lakhs. */
const localeFor = (code: string, language: string | undefined): string | undefined => (code === "INR" && /^en\b/.test(language ?? "en") ? "en-IN" : language);

export function sayMoney(minor: number, code: string, decimals = decimalsToShow(minor, code), language: string | undefined = homeNumbers()): string {
  try {
    return new Intl.NumberFormat(localeFor(code, language), { style: "currency", currency: code, currencyDisplay: "narrowSymbol", minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(toDecimal(minor));
  } catch { return plainMoney(minor, code, decimals); }
}
