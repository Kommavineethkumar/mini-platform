// Amounts of money. An amount is a whole number of the smallest parts, so sums are exact. The smallest part is always a
// thousandth (`SCALE`), which every currency's own fits into, so changing the currency never rounds and never rewrites a price.
// Reading an amount a person typed, and writing one, live here; the view writes amounts with the browser's `Intl` (viewMoney.ts)
// and falls back to `plainMoney`, which the worker always uses. Pure. The rules for separators are those of the Spending app.
import { currencyOf, isCurrency, timesUsual } from "@mini/types/currencies";

export const SCALE = 3;
const ONE = 10 ** SCALE;
/** A currency that writes every decimal that is kept. An undo reads a price in it: it may be from before the currency changed. */
export const FINEST = "KWD";
/** Below this many whole units, so the total of a full list still adds up exactly. */
export const MAX_WHOLE = 1_000_000_000;

export const toDecimal = (minor: number): number => minor / ONE;
/** Back from the decimal an answer carries. */
export const toKept = (decimal: number): number => Math.round(decimal * ONE);

const digitsOf = (code: string): number => currencyOf(code).digits;

/** A decimal number as a kept amount, or null when it has more decimals than the currency. 0.1 + 0.2 counts as 0.3. */
export function fromDecimal(value: number, code: string): number | null {
  if (!Number.isFinite(value) || value < 0 || value >= MAX_WHOLE) return null;
  const parts = value * 10 ** digitsOf(code), whole = Math.round(parts);
  return Math.abs(parts - whole) > 1e-4 ? null : whole * 10 ** (SCALE - digitsOf(code));
}

/** The decimals to write: none for a whole amount, else the currency's own, or as many as are kept when it was typed in a currency with more. */
export function decimalsToShow(minor: number, code: string): number {
  if (minor % ONE === 0) return 0;
  const own = digitsOf(code);
  return own > 0 && minor % 10 ** (SCALE - own) === 0 ? own : minor % 10 === 0 ? 2 : SCALE;
}
/** How many decimals a column of amounts needs: none when all are whole. */
export const columnDecimals = (minors: readonly number[], code: string): number => minors.reduce((most, n) => Math.max(most, decimalsToShow(n, code)), 0);

/** 1234567.5 with separators: "1,234,567.50", or "12,34,567.50" as rupees are written in India. */
function grouped(minor: number, code: string, decimals: number): string {
  const digits = String(minor).padStart(SCALE + 1, "0");
  const every = code === "INR" ? /\B(?=(\d\d)*\d\d\d$)/g : /\B(?=(\d\d\d)+$)/g;
  return `${digits.slice(0, -SCALE).replace(every, ",")}${decimals > 0 ? `.${digits.slice(-SCALE).slice(0, decimals)}` : ""}`;
}

/** An amount in words the worker can write: "₹1,200", "€12.50", "AED 40". */
export function plainMoney(minor: number, code: string, decimals = decimalsToShow(minor, code)): string {
  const { symbol } = currencyOf(code);
  return `${symbol}${/[A-Za-zčł]$/.test(symbol) ? " " : ""}${grouped(minor, code, decimals)}`;
}

// ------------------------------------------------------------------ reading

/** An amount to show as an example, in the way the currency is written. */
export const example = (code: string): string => (digitsOf(code) === 0 ? "48000" : timesUsual(code) > 1 ? String(250 * timesUsual(code)) : digitsOf(code) === 3 ? "249.500" : "249.50");

const unclear = (code: string) => ({ help: `Type the price as a number, like ${example(code)}.` });

/**
 * Digits with separators as a kept amount, or what to tell the person. How a separator is read:
 * - a comma and a point together: the last one marks the decimals, the other groups thousands (1,234.50 and 1.234,50);
 * - the same one more than once: thousands (1.234.567 and 1,23,456);
 * - a single one with one or two digits after it: decimals (12.5 and 12,50);
 * - a single one with exactly three digits after it is the ambiguous case. It means thousands (1.234 and 1,234 are 1234),
 *   because no currency with two decimals or none writes three. In a currency with three decimals the point marks them and
 *   the comma groups thousands. `0.250` is never thousands.
 * Apostrophes and spaces group thousands (1'234.50). The currency's own sign, code or short name beside it is read over.
 */
export function readPrice(text: string, code: string): { minor: number } | { help: string } {
  const { symbol, name } = currencyOf(code), own = digitsOf(code), typed = text.trim();
  const before = /^[^\d.,]*[A-Za-z][^\d]*|^[^\d.,]*/u.exec(typed)?.[0] ?? "";
  const after = /(?:[\p{L}\p{Sc}/][^\d]*)?$/u.exec(typed.slice(before.length))?.[0] ?? "";
  for (const word of [before, after].map((w) => w.replace(/[.\s]/g, "").toLowerCase())) {
    if (word && ![symbol.toLowerCase(), code.toLowerCase(), "rs", "/-"].includes(word)) return /\p{Sc}/u.test(word) || isCurrency(word.toUpperCase()) ? { help: `Prices here are in ${name}. Type it in ${symbol}.` } : unclear(code);
  }
  // A space between groups of three, as some places write them, reads like an apostrophe.
  const t = typed.slice(before.length, typed.length - after.length).trim().replace(/’/g, "'").replace(/(\d)\s(?=\d{3}(?!\d))/g, "$1'");
  if (!/^\d[\d.,']*$|^[.,]\d+$/.test(t) || /[.,']$/.test(t)) return unclear(code);
  const marks = t.replace(/[\d']/g, ""), last = marks.slice(-1);
  const tail = last ? t.slice(t.lastIndexOf(last) + 1) : "";
  let point = "";
  if (marks.includes(".") && marks.includes(",")) point = last;
  else if (marks.length === 1 && (tail.length !== 3 || /^0*[.,]/.test(t) || (own === 3 && last === "."))) point = last;
  if (point && marks.split(point).length !== 2) return unclear(code);

  const cut = point ? t.lastIndexOf(point) : t.length;
  const groups = t.slice(0, cut).split(/[.,']/);
  const [first = "", ...rest] = groups;
  // Groups of three, or of two before the last three as in India. The first may be shorter, never longer.
  if (rest.length && (first.length > 3 || !first || rest.some((g, i) => (i === rest.length - 1 ? g.length !== 3 : g.length !== 3 && g.length !== 2)))) return unclear(code);
  const whole = groups.join("").replace(/^0+(?=\d)/, "") || "0", part = point ? t.slice(cut + 1) : "";
  if (/'/.test(part)) return unclear(code);
  if (part.length > own && /[1-9]/.test(part.slice(own))) return { help: own === 0 ? `Type a whole number: ${name} have no smaller part.` : `Type at most ${own} decimals, as ${name} have.` };
  if (whole.length > 10 || Number(whole) >= MAX_WHOLE) return { help: "That price is too large to keep. Type one below 1 billion." };
  return { minor: Number(whole) * ONE + Number(part.slice(0, own).padEnd(SCALE, "0")) };
}
