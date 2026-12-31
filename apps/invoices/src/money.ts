// Amounts of money, quantities and rates, as whole numbers so sums are exact. An amount counts the currency's smallest parts
// (12.50 euros is 1250, 1200 yen is 1200), a quantity counts thousandths (1.5 hours is 1500) and a rate counts thousandths of a
// percent (8.875 % is 8875). Reading what a person typed and writing an amount live here; the view writes amounts with the
// browser's own `Intl` (viewMoney.ts) and falls back to `plainMoney`, which the worker always uses. Pure.
import { currencyOf } from "@mini/types/currencies";

/** Below this many whole units a price, a payment and a total stay exact however many lines there are. */
export const MAX_WHOLE = 10_000_000_000;
export const QUANTITY_PARTS = 1000;
export const RATE_PARTS = 1000;
const MAX_QUANTITY = 1_000_000;
const PART_DIGITS = 3;

export const digitsOf = (code: string): number => currencyOf(code).digits;
export const toDecimal = (minor: number, code: string): number => minor / 10 ** digitsOf(code);

/** A decimal number as whole parts of `digits` decimals, or null when it has more decimals than that. 0.1 + 0.2 counts as 0.3. */
export function wholeParts(value: number, digits: number): number | null {
  const parts = value * 10 ** digits, whole = Math.round(parts);
  return Math.abs(parts - whole) > 1e-4 ? null : whole + 0;
}

/** a × b ÷ c, rounded to the nearest whole number; a half goes away from zero. Exact for any whole numbers. */
export function share(a: number, b: number, c: number): number {
  const top = BigInt(a) * BigInt(b), under = BigInt(c), size = top < 0n ? -top : top;
  const out = Number((size * 2n + under) / (under * 2n));
  return top < 0n ? -out : out;
}

// ------------------------------------------------------------------ writing

/** The decimals to write: none for a whole amount when `short`, else the currency's own. */
export const decimalsToShow = (minor: number, code: string, short = false): number => (short && minor % 10 ** digitsOf(code) === 0 ? 0 : digitsOf(code));

/** Several currencies can have one sign ($5 and $5): beside those in the person's own, `home`, the other is written by its code. */
export const needsCode = (code: string, home: string): boolean => code !== home && currencyOf(code).symbol === currencyOf(home).symbol;

/** An amount as the worker writes it: "₹1,20,000", "€12.50", "AED 40", "-£5". */
export function plainMoney(minor: number, code: string, decimals = decimalsToShow(minor, code, true), byCode = false): string {
  const { symbol: sign, digits } = currencyOf(code), symbol = byCode ? code : sign;
  const all = String(Math.abs(minor)).padStart(digits + 1, "0"), cut = all.length - digits;
  const every = code === "INR" ? /\B(?=(\d\d)*\d\d\d$)/g : /\B(?=(\d\d\d)+$)/g;
  const gap = /[A-Za-zčł]$/.test(symbol) ? " " : "";
  return `${minor < 0 ? "-" : ""}${symbol}${gap}${all.slice(0, cut).replace(every, ",")}${decimals > 0 ? `.${all.slice(cut)}` : ""}`;
}

/** Thousandths as a person writes them: 1500 is "1.5", 2000 is "2". */
export const thousandths = (n: number): string => String(n / 1000);
export const rateWords = (rate: number): string => `${thousandths(rate)}%`;

/** A kept amount as it stands in a field: "80", "12.50". */
export const inField = (minor: number, code: string): string => toDecimal(minor, code).toFixed(decimalsToShow(minor, code, true));

// ------------------------------------------------------------------ reading

/** Wide digits and signs, as a Japanese or Chinese keyboard types them ("１，２００"), as the usual ones. */
const narrow = (text: string): string => text.replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\uffe5/g, "¥");

export type NumberProblem = "unclear" | "decimals" | "big";
export type NumberRead = { value: number } | { problem: NumberProblem };

/**
 * Digits with separators as whole parts of `own` decimals. How a separator is read:
 * - a comma and a point together: the last one marks the decimals, the other groups thousands (1,234.50 and 1.234,50);
 * - the same one more than once: thousands (1.234.567 and 1,23,456);
 * - a single one with one or two digits after it: decimals (12.5 and 12,50);
 * - a single one with exactly three digits after it is the ambiguous case. It means thousands (1.234 and 1,234 are 1234),
 *   because no currency with two decimals or none writes three. Where three decimals are possible the point marks them and the
 *   comma groups thousands. `0.250` is never thousands.
 * Apostrophes and spaces group thousands (1'234.50, 1 234,50). Anything else is not read at all.
 */
export function readDigits(text: string, own: number): NumberRead {
  const t = narrow(text).trim().replace(/’/g, "'").replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, "$1'");
  if (!/^\d[\d.,']*$|^[.,]\d+$/.test(t) || /[.,']$/.test(t)) return { problem: "unclear" };
  const marks = t.replace(/[\d']/g, ""), last = marks.slice(-1), tail = last ? t.slice(t.lastIndexOf(last) + 1) : "";
  let point = "";
  if (marks.includes(".") && marks.includes(",")) point = last;
  else if (marks.length === 1 && (tail.length !== 3 || /^0*[.,]/.test(t) || (own === 3 && last === "."))) point = last;
  if (point && marks.split(point).length !== 2) return { problem: "unclear" };

  const cut = point ? t.lastIndexOf(point) : t.length, groups = t.slice(0, cut).split(/[.,']/), [first = "", ...rest] = groups;
  // Groups of three, or of two before the last three as in India. The first may be shorter, never longer.
  if (rest.length && (first.length > 3 || !first || rest.some((g, i) => g.length !== 3 && (i === rest.length - 1 || g.length !== 2)))) return { problem: "unclear" };
  const whole = groups.join("").replace(/^0+(?=\d)/, "") || "0", part = point ? t.slice(cut + 1) : "";
  if (/'/.test(part)) return { problem: "unclear" };
  if (/[1-9]/.test(part.slice(own))) return { problem: "decimals" };
  if (whole.length > 11 || Number(whole) >= MAX_WHOLE) return { problem: "big" };
  return { value: Number(whole) * 10 ** own + Number(part.slice(0, own).padEnd(own, "0") || "0") };
}

/** The amount without the currency's own sign or code at either end, and without the "/-" that says that nothing follows ("500/-"). Another currency's is not taken off: it is a different amount. */
function bareAmount(text: string, code: string): string {
  const t = narrow(text).trim().replace(/(\d)\s?\/[-=]$/, "$1"), signs = [code, currencyOf(code).symbol, ...(code === "INR" ? ["Rs.", "Rs"] : [])];
  for (const s of signs.map((x) => x.toLowerCase())) {
    if (t.toLowerCase().startsWith(s)) return t.slice(s.length).trim();
    if (t.toLowerCase().endsWith(s)) return t.slice(0, -s.length).trim();
  }
  return t;
}

export type Said = { value: number } | { help: string };

/** An amount a person typed ("1,250.50", "€80", "1.250,50"), or a sentence that says what to type. */
export function readAmount(text: string, code: string): Said {
  const { name, digits } = currencyOf(code), read = readDigits(bareAmount(text, code), digits);
  if ("value" in read) return read;
  if (read.problem === "big") return { help: "That amount is too large. Type one below 10 billion." };
  if (read.problem === "decimals") return { help: digits === 0 ? `Type a whole number: ${name} have no smaller part.` : `Type at most ${digits} decimals, as ${name} have.` };
  return { help: `Type the amount as a number, like ${digits === 0 ? "1200" : digits === 3 ? "12.500" : "12.50"}.` };
}

/**
 * What was typed as an amount in one currency, for a field that is now read in another: "12.500" is twelve and a half in Kuwaiti
 * dinars and twelve thousand five hundred in euros, so it is written again where it would become another number. One with more
 * decimals than the new currency has gets a nought behind them: then it is asked for, and never read as thousands.
 */
export function sameIn(text: string, from: string, to: string): string {
  const was = readAmount(text, from), is = readAmount(text, to);
  if ("help" in was || "help" in is || was.value * 10 ** digitsOf(to) === is.value * 10 ** digitsOf(from)) return text;
  const amount = toDecimal(was.value, from), minor = wholeParts(amount, digitsOf(to));
  return minor === null ? amount.toFixed(PART_DIGITS + 1) : inField(minor, to);
}

/** How many of something: "2", "1.5", "0,75", "1:30" is refused. */
export function readQuantity(text: string): Said {
  const read = readDigits(text, PART_DIGITS);
  if ("problem" in read) return { help: read.problem === "decimals" ? "Type at most 3 decimals." : read.problem === "big" ? "Type a number up to 1,000,000." : "Type a number, like 2 or 1.5." };
  return read.value > MAX_QUANTITY * QUANTITY_PARTS ? { help: "Type a number up to 1,000,000." } : read;
}

/** A percentage: "19", "8.875", "7,7 %". Nobody groups thousands in one, so a single separator marks the decimals. */
export function readRate(text: string): Said {
  const m = /^(\d{1,3})?(?:[.,](\d{1,3}))?\s*%?$/.exec(narrow(text).trim());
  const value = m && (m[1] || m[2]) ? Number(m[1] ?? 0) * RATE_PARTS + Number((m[2] ?? "").padEnd(PART_DIGITS, "0")) : null;
  return value === null ? { help: "Type a percentage, like 19 or 7.5." } : value > 100 * RATE_PARTS ? { help: "Type a percentage up to 100." } : { value };
}
