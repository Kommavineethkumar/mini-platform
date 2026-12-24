// The numbers of Team goals: what a person types, what is kept, and what is read. Kept as whole thousandths, so 0.1 and 0.2 add
// up to 0.3 on every computer, and written in the reader's own way ("1,250.5", "1.250,5"). Import-free.

/** Decimals a number may have. */
export const DECIMALS = 3;
const ONE = 10 ** DECIMALS;
/** One thousand billion, in thousandths. Up to here a thousandth is still exact when it is written out. */
export const AMOUNT_MAX = 1e12 * ONE;
/** One step of "One more". */
export const ONE_MORE = ONE;

/** A kept number: whole thousandths, and not too large to be read exactly. */
export const isAmount = (v: unknown): v is number => Number.isSafeInteger(v) && Math.abs(v as number) <= AMOUNT_MAX;

const formats = new Map<string, Intl.NumberFormat>();
function format(locale: string | undefined, grouped: boolean): Intl.NumberFormat {
  const key = `${locale ?? ""}|${grouped}`, f = formats.get(key) ?? new Intl.NumberFormat(locale, { maximumFractionDigits: DECIMALS, useGrouping: grouped });
  formats.set(key, f);
  return f;
}
/** "1,250.5", in the reader's own number format. */
export const shown = (m: number, locale?: string): string => format(locale, true).format(m / ONE || 0);
/** The same without separators between the thousands, for a box to type in. */
export const typedAs = (m: number, locale?: string): string => format(locale, false).format(m / ONE || 0);

const SPACES = /[\s\u00a0\u202f\u2009'\u2019]/g, MARKS = /[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, MINUS = /[-\u2212\u2010-\u2013\ufe63\uff0d]/g;

/**
 * What a person typed, in their own number format; null when it is no number, or one that cannot be kept. A separator that cannot
 * stand between thousands is read as the decimal one, whichever it is: "12,5" is twelve and a half everywhere, while "1,250"
 * is what the reader's own format makes of it.
 */
export function parseAmount(text: string, locale?: string): { value: number } | { why: string } {
  const none = { why: `Type a number, like ${shown(1_250_500, locale)}.` };
  const parts = format(locale, true).formatToParts(1_234_567.5), own = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const digits = [...format(locale, false).format(9_876_543_210)].reverse();
  let s = "";
  for (const ch of text.trim().replace(MARKS, "")) { const d = digits.indexOf(ch); s += d >= 0 ? String(d) : ch; }
  s = s.replace(MINUS, "-").replace(/^\+/, "");
  const below = s.startsWith("-") || s.endsWith("-");
  if (below) s = s.replace(/^-\s*|\s*-$/, "");
  // G: between thousands, D: the decimal separator.
  const group = own("group"), point = own("decimal") || ".";
  const marked = [...s.replace(SPACES, "G")].map((c) => (c === point ? "D" : c === group ? "G" : c)).join("");
  let m = /^(\d{1,3}(?:G\d{2,3})*G\d{3}|\d+)(?:D(\d*))?$/.exec(marked) ?? /^()D(\d+)$/.exec(marked);
  if (!m && (s.match(/[.,]/g) ?? []).length === 1) m = /^(\d*)[.,](\d+)$/.exec(s);
  if (!m) return none;
  const whole = (m[1] ?? "").replace(/G/g, "").replace(/^0+(?=\d)/, "") || "0", part = (m[2] ?? "").replace(/0+$/, "");
  if (part.length > DECIMALS) return { why: `Use at most ${DECIMALS} decimals.` };
  const value = whole.length > 13 ? Number.POSITIVE_INFINITY : Number(whole) * ONE + Number(part.padEnd(DECIMALS, "0"));
  if (!isAmount(value)) return { why: `Keep it to ${shown(AMOUNT_MAX, locale)} at most.` };
  return { value: below && value ? -value : value };
}
