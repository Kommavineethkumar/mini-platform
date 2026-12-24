// Amounts of money. An amount is a whole number of the smallest parts ("minor units"), so sums are exact: 12.50 is 1250.
// Reading an amount a person typed, and writing one, live here; the view writes amounts with the full `Intl` of the browser
// (viewMoney.ts) and falls back to `plainMoney`, which the worker always uses. Pure.
import { currencyOf, isCurrency } from "@mini/types/currencies";

/**
 * How amounts are kept: the currency, and how many decimals a kept amount has. `scale` is the currency's own number of
 * decimals, or more when the app was kept in a currency with more of them before, so changing the currency never rounds.
 */
export interface Cash { code: string; scale: number }

/** Below this many whole units: a year of payments at the limit still adds up exactly. */
export const MAX_WHOLE = 10_000_000_000;

export const toDecimal = (minor: number, cash: Cash): number => minor / 10 ** cash.scale;

/** A decimal number as a kept amount, or null when it has more decimals than the currency. 0.1 + 0.2 counts as 0.3. */
export function fromDecimal(value: number, cash: Cash): number | null {
  if (!Number.isFinite(value) || Math.abs(value) >= MAX_WHOLE) return null;
  const parts = value * 10 ** decimalsOf(cash);
  const whole = Math.round(parts);
  return Math.abs(parts - whole) > 1e-4 ? null : whole * 10 ** (cash.scale - decimalsOf(cash)) + 0;
}

/** The decimals a person may type: the currency's own. */
export const decimalsOf = (cash: Cash): number => currencyOf(cash.code).digits;

/** The decimals to write: none for a whole amount when `short`, else the currency's own, or all that are kept if there are more. */
export function decimalsToShow(minor: number, cash: Cash, short = false): number {
  if (short && minor % 10 ** cash.scale === 0) return 0;
  const own = decimalsOf(cash);
  return minor % 10 ** (cash.scale - own) === 0 ? own : cash.scale;
}

/** 1234567.5 with separators: "1,234,567.50", or "12,34,567.50" as rupees are written in India. */
function grouped(minor: number, cash: Cash, decimals: number): string {
  const digits = String(Math.abs(minor)).padStart(cash.scale + 1, "0");
  const whole = digits.slice(0, digits.length - cash.scale);
  const every = cash.code === "INR" ? /\B(?=(\d\d)*\d\d\d$)/g : /\B(?=(\d\d\d)+$)/g;
  const part = decimals > 0 ? `.${digits.slice(digits.length - cash.scale).slice(0, decimals).padEnd(decimals, "0")}` : "";
  return `${whole.replace(every, ",")}${part}`;
}

/** An amount in words the worker can write: "₹1,200", "€12.50", "AED 40", "-£5". */
export function plainMoney(minor: number, cash: Cash, decimals = decimalsToShow(minor, cash, true)): string {
  const { symbol } = currencyOf(cash.code);
  const gap = /[A-Za-zčł]$/.test(symbol) ? " " : "";
  return `${minor < 0 ? "-" : ""}${symbol}${gap}${grouped(minor, cash, decimals)}`;
}

// ------------------------------------------------------------------ reading

export type AmountProblem = "unclear" | "decimals" | "zero" | "big";

/**
 * Digits with separators as a kept amount. How a separator is read:
 * - a comma and a point together: the last one marks the decimals, the other groups thousands (1,234.50 and 1.234,50);
 * - the same one more than once: thousands (1.234.567 and 1,23,456);
 * - a single one with one or two digits after it: decimals (12.5 and 12,50);
 * - a single one with exactly three digits after it is the ambiguous case. It means thousands (1.234 and 1,234 are 1234),
 *   because no currency with two decimals or none writes three. In a currency with three decimals the point marks them and
 *   the comma groups thousands. `0.250` is never thousands.
 * Apostrophes group thousands (1'234.50). Anything else is not read at all.
 */
export function readDigits(text: string, cash: Cash): { minor: number } | { problem: AmountProblem } {
  const own = decimalsOf(cash);
  const t = text.replace(/’/g, "'");
  if (!/^\d[\d.,']*$|^[.,]\d+$/.test(t) || /[.,']$/.test(t)) return { problem: "unclear" };
  const marks = t.replace(/[\d']/g, "");
  const last = marks.slice(-1);
  const single = marks.length === 1;
  const tail = last ? t.slice(t.lastIndexOf(last) + 1) : "";
  const both = marks.includes(".") && marks.includes(",");
  let point = "";
  if (both) point = last;
  else if (single && (tail.length !== 3 || /^0*[.,]/.test(t) || (own === 3 && last === "."))) point = last;
  if (point && marks.split(point).length !== 2) return { problem: "unclear" };

  const cut = point ? t.lastIndexOf(point) : t.length;
  const groups = t.slice(0, cut).split(/[.,']/);
  const [first = "", ...rest] = groups;
  // Groups of three, or of two before the last three as in India. The first may be shorter, never longer.
  if (rest.length && (first.length > 3 || !first || rest.some((g, i) => (i === rest.length - 1 ? g.length !== 3 : g.length !== 3 && g.length !== 2)))) return { problem: "unclear" };
  const whole = groups.join("").replace(/^0+(?=\d)/, "") || "0";
  const part = point ? t.slice(cut + 1) : "";
  if (/'/.test(part)) return { problem: "unclear" };
  if (part.length > own && /[1-9]/.test(part.slice(own))) return { problem: "decimals" };
  if (whole.length > 11 || Number(whole) >= MAX_WHOLE) return { problem: "big" };
  const minor = Number(whole) * 10 ** cash.scale + Number(part.slice(0, own).padEnd(cash.scale, "0") || "0");
  return minor === 0 ? { problem: "zero" } : { minor };
}

/** What to tell the person about an amount that was not read. */
export function amountHelp(problem: AmountProblem, cash: Cash): string {
  const { name, digits } = currencyOf(cash.code);
  if (problem === "zero") return "Type an amount above 0.";
  if (problem === "big") return "That amount is too large to keep. Type one below 10 billion.";
  if (problem === "decimals") return digits === 0 ? `Type a whole number: ${name} have no smaller part.` : `Type at most ${digits} decimals, as ${name} have.`;
  return `Type the amount as a number, like ${example(cash)}.`;
}

/** An amount to show as an example, in the way the currency is written. */
export const example = (cash: Cash): string => (decimalsOf(cash) === 0 ? "1200" : decimalsOf(cash) === 3 ? "12.500" : "12.50");

/** What else people write beside an amount in some currencies. */
const ALSO: Record<string, string> = { INR: "rs. rs /-", PKR: "rs. /-", LKR: "rs. /-", NPR: "rs.", MUR: "rs.", CHF: "fr.", KES: "sh", TZS: "sh", UGX: "sh", EUR: "euros euro", AED: "dhs dh", CNY: "元", JPY: "円" };

/** `text` without the currency of the app at its start or end: "₹1,200", "1200 rs", "INR 1200". */
function withoutMark(text: string, cash: Cash): string {
  const { symbol } = currencyOf(cash.code), low = text.toLowerCase();
  // "₹1,200/-" is written with both.
  const withoutDash = (t: string): string => (ALSO[cash.code]?.includes("/-") ? t.trim().replace(/\s?\/-$/, "") : t.trim());
  const marks = [cash.code, symbol, ...(symbol.endsWith("$") ? ["$"] : []), ...(ALSO[cash.code]?.split(" ") ?? [])].map((m) => m.toLowerCase());
  for (const m of marks) {
    if (low.startsWith(m)) return withoutDash(text.slice(m.length));
    if (low.endsWith(m)) return withoutDash(text.slice(0, -m.length));
  }
  return text;
}

/** An amount typed in a field of its own: "12.50", "₹1,200", "120 rs". */
export function readMoney(raw: string, cash: Cash): { minor: number } | { help: string } {
  // Spaces that group digits (1 234,50) count as separators only where they group threes.
  const text = raw.trim().replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, "$1'");
  const bare = withoutMark(text, cash);
  const other = /^([A-Z]{3})\b|\b([A-Z]{3})$/.exec(bare);
  const sign = /[$€£¥₹₽₺₩₫₴₪₦₱฿]/.exec(bare)?.[0] ?? [other?.[1], other?.[2]].find(isCurrency);
  const { name, symbol } = currencyOf(cash.code);
  if (sign) return { help: `Amounts here are in ${name}. Type it in ${symbol}, without ${sign}.` };
  const r = readDigits(bare, cash);
  return "problem" in r ? { help: amountHelp(r.problem, cash) } : r;
}
