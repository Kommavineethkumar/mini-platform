// Amounts of money. An amount is a whole number of the currency's smallest parts ("minor units"), so sums are exact: 12.50 is
// 1250, ¥1200 is 1200, and 1.250 Kuwaiti dinars are 1250. Reading an amount a person typed, and writing one, live here; the
// view writes amounts with the full `Intl` of the browser (viewMoney.ts). Pure.
import { currencyOf } from "@mini/types/currencies";

/** The largest single amount, in minor units. Thousands of them still add up exactly in a JavaScript number. */
export const MAX_MINOR = 1_000_000_000_000;

export const digitsOf = (code: string): number => currencyOf(code).digits;
export const toDecimal = (minor: number, code: string): number => minor / 10 ** digitsOf(code);

/** A decimal number in minor units, or null when it has more decimals than the currency. 0.1 + 0.2 counts as 0.3. */
export function fromDecimal(value: number, code: string): number | null {
  const parts = value * 10 ** digitsOf(code), whole = Math.round(parts);
  return Number.isFinite(value) && Math.abs(parts - whole) <= 1e-4 ? whole + 0 : null;
}

/** 1234567 as "12,345.67", or "12,34,567.50" as rupees are written in India. */
function grouped(minor: number, code: string, decimals: number): string {
  const own = digitsOf(code), digits = String(Math.abs(minor)).padStart(own + 1, "0");
  const every = code === "INR" ? /\B(?=(\d\d)*\d\d\d$)/g : /\B(?=(\d\d\d)+$)/g;
  return `${digits.slice(0, digits.length - own).replace(every, ",")}${decimals ? `.${digits.slice(-own)}` : ""}`;
}

/** Whole amounts are written without decimals, others with the currency's own. */
export const decimalsToShow = (minor: number, code: string): number => (minor % 10 ** digitsOf(code) === 0 ? 0 : digitsOf(code));

/** An amount in words the worker can write: "₹1,200", "€12.50", "AED 40", "-£5". `byCode` writes "USD 5" where "$5" could be two currencies. */
export function plainMoney(minor: number, code: string, byCode = false, decimals = decimalsToShow(minor, code)): string {
  const symbol = byCode ? code : currencyOf(code).symbol;
  return `${minor < 0 ? "-" : ""}${symbol}${/[A-Za-zčł]$/.test(symbol) ? " " : ""}${grouped(minor, code, decimals)}`;
}

// ------------------------------------------------------------------ reading

type AmountProblem = "unclear" | "decimals" | "zero" | "big";

/**
 * Digits with separators in minor units. How a separator is read:
 * - a comma and a point together: the last one marks the decimals, the other groups thousands (1,234.50 and 1.234,50);
 * - the same one more than once: thousands (1.234.567 and 1,23,456);
 * - a single one with one or two digits after it: decimals (12.5 and 12,50);
 * - a single one with exactly three digits after it is the ambiguous case. It means thousands (1.234 and 1,234 are 1234),
 *   because no currency with two decimals or none writes three. In a currency with three decimals the point marks them and
 *   the comma groups thousands. `0.250` is never thousands.
 * Apostrophes group thousands (1'234.50). Anything else is not read at all.
 */
function readDigits(text: string, code: string): { minor: number } | { problem: AmountProblem } {
  const own = digitsOf(code), t = text.replace(/’/g, "'");
  if (!/^\d[\d.,']*$|^[.,]\d+$/.test(t) || /[.,']$/.test(t)) return { problem: "unclear" };
  const marks = t.replace(/[\d']/g, ""), last = marks.slice(-1);
  const tail = last ? t.slice(t.lastIndexOf(last) + 1) : "";
  let point = "";
  if (marks.includes(".") && marks.includes(",")) point = last;
  else if (marks.length === 1 && (tail.length !== 3 || /^0*[.,]/.test(t) || (own === 3 && last === "."))) point = last;
  if (point && marks.split(point).length !== 2) return { problem: "unclear" };

  const cut = point ? t.lastIndexOf(point) : t.length;
  const groups = t.slice(0, cut).split(/[.,']/), [first = "", ...rest] = groups;
  // Groups of three, or of two before the last three as in India. The first may be shorter, never longer.
  if (rest.length && (first.length > 3 || !first || rest.some((g, i) => g.length !== 3 && (i === rest.length - 1 || g.length !== 2)))) return { problem: "unclear" };
  const whole = groups.join("").replace(/^0+(?=\d)/, "") || "0", part = point ? t.slice(cut + 1) : "";
  if (/'/.test(part)) return { problem: "unclear" };
  if (/[1-9]/.test(part.slice(own))) return { problem: "decimals" };
  const minor = whole.length > 13 ? Number.POSITIVE_INFINITY : Number(whole) * 10 ** own + Number(part.slice(0, own).padEnd(own, "0") || "0");
  return minor > MAX_MINOR ? { problem: "big" } : minor === 0 ? { problem: "zero" } : { minor };
}

/** An amount to show as an example, in the way the currency is written. */
export const example = (code: string): string => (["1200", "", "12.50", "12.500"][digitsOf(code)] ?? "12.50");

/** What to tell the person about an amount that was not read. */
function amountHelp(problem: AmountProblem, code: string): string {
  const { name, digits } = currencyOf(code);
  if (problem === "zero") return "Type an amount above 0.";
  if (problem === "big") return `That amount is too large to keep. The most is ${plainMoney(MAX_MINOR, code)}.`;
  if (problem === "decimals") return digits === 0 ? `Type a whole number: ${name} have no smaller part.` : `Type at most ${digits} decimals, as ${name} have.`;
  return `Type the amount as a number, like ${example(code)}.`;
}

/** Digits a person or a program gave: "12.50", "₹1,200", "120 INR", "1 234,50", or the number 12.5. Always above 0. */
export function readAmount(given: string | number, code: string): { minor: number } | { help: string } {
  if (typeof given === "number") {
    const minor = fromDecimal(given, code);
    const problem: AmountProblem | null = !Number.isFinite(given) ? "unclear" : given <= 0 ? "zero" : given * 10 ** digitsOf(code) > MAX_MINOR ? "big" : minor === null ? "decimals" : null;
    return problem || minor === null ? { help: amountHelp(problem ?? "decimals", code) } : { minor };
  }
  let t = given.replace(/\s+/g, " ").trim();
  // Its own currency beside it says nothing new. Another one's is refused below, as anything that is not a number.
  for (const mark of [code, currencyOf(code).symbol, ...(currencyOf(code).symbol.endsWith("$") ? ["$"] : []), ...(code === "INR" ? ["Rs.", "Rs"] : [])]) {
    const m = mark.toLowerCase(), l = t.toLowerCase();
    if (l.startsWith(m)) { t = t.slice(m.length).trim(); break; }
    if (l.endsWith(m)) { t = t.slice(0, -m.length).trim(); break; }
  }
  const r = readDigits(t.replace(/(\d) (?=\d{3}(?!\d))/g, "$1'"), code);
  return "minor" in r ? r : { help: amountHelp(r.problem, code) };
}

// ------------------------------------------------------------------ rates

/** A rate as typed: "90.5", "90,5", "0.0061", "1,234.50". Kept as text, so it is used exactly as the person wrote it. */
export function readRate(given: string | number): { rate: string } | { help: string } {
  const t = typeof given === "number" ? (Number.isFinite(given) && given > 0 ? given.toFixed(10).replace(/\.?0+$/, "") : "") : given.trim();
  const single = /^(\d{1,3})([.,])(\d+)$/.exec(t);
  // 17.250 could be seventeen thousand or a little over seventeen.
  if (typeof given === "string" && single && single[3]?.length === 3 && !/^0+$/.test(single[1] ?? "")) {
    return { help: `Write ${single[1]}${single[3]} without a separator, or ${single[1]}.${single[3]}0 with a zero at the end, so the rate is clear.` };
  }
  const both = /^\d{1,3}(?:([.,'])\d{3})+([.,])\d+$/.exec(t);
  const plain = both && both[1] !== both[2] ? `${t.slice(0, t.lastIndexOf(both[2] ?? "")).replace(/\D/g, "")}.${t.slice(t.lastIndexOf(both[2] ?? "") + 1)}` : t.replace(",", ".");
  if (!/^\d{1,10}(\.\d{1,10})?$/.test(plain) || !/[1-9]/.test(plain)) return { help: "Type the rate as a number above 0, like 90.5." };
  return { rate: plain };
}

/** An amount in another currency. `flipped`: the rate says how much of `from` one unit of `to` buys. Rounded to the nearest, halves up. */
export function convert(minor: number, from: string, to: string, rate: string, flipped: boolean): number {
  const [whole = "", part = ""] = rate.split(".");
  const r = BigInt(whole + part), one = 10n ** BigInt(part.length);
  const [over, under] = flipped ? [one, r] : [r, one];
  const top = BigInt(minor) * over * 10n ** BigInt(digitsOf(to)), bottom = under * 10n ** BigInt(digitsOf(from));
  return Number((top * 2n + bottom) / (bottom * 2n));
}
