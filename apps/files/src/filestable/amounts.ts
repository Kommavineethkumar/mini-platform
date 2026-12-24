// Make a table from these files (Labs): amounts of money as invoices write them, "1.234,56 €", "£1,234.56", "₹1,23,456.00", "CHF 1'234.50",
// "Rs. 1,180/-" and "(12.00)", and in which way a file writes its decimals. Pure.

export interface Amount { n: number; /** How sure it is that this is money and not a count: a sign beside it, or two decimals. */ money: boolean; cur?: string; from: number; to: number;
  /** "1.234" alone: a thousand and more, or one and a bit. Read as the rest of the file writes. */ either?: true }
export type Style = "point" | "comma";

/** What a sign or a code says. "$", "¥" and "kr" belong to several countries, so they stay as they are written. */
const SIGNS: Record<string, string> = { "€": "EUR", "£": "GBP", "₹": "INR", "₩": "KRW", "₽": "RUB", "₺": "TRY", "₫": "VND", "₪": "ILS", "฿": "THB", "₴": "UAH", "₦": "NGN", "₱": "PHP", "$": "$", "¥": "¥", "rs": "INR", "rs.": "INR", "kr": "kr", "kr.": "kr", "zł": "PLN", "kč": "CZK", "ft": "HUF", "r$": "BRL", "us$": "USD", "ca$": "CAD", "c$": "CAD", "au$": "AUD", "a$": "AUD", "nz$": "NZD", "s$": "SGD", "hk$": "HKD" };
const CODES = "EUR|GBP|USD|INR|CHF|CAD|AUD|NZD|SGD|HKD|SEK|NOK|DKK|PLN|CZK|HUF|RON|TRY|ILS|AED|SAR|QAR|ZAR|NGN|KES|EGP|BRL|MXN|ARS|CLP|COP|JPY|CNY|KRW|TWD|THB|IDR|MYR|PHP|VND|PKR|BDT|LKR|NPR";
const SIGN = `(?:US|CA|AU|NZ|HK|[RACS])?\\$|[€£¥₹₩₽₺₫₪฿₴₦₱]|(?<![\\p{L}])(?:Rs\\.?|kr\\.?|zł|Kč|Ft|${CODES})(?![\\p{L}])`;
/** The one a person typed, a sign or a code, as the table writes it; nothing when it is neither. */
export function currencyOf(text: string): string | undefined {
  const s = text.trim();
  return SIGNS[s.toLowerCase()] ?? (new RegExp(`^(?:${CODES})$`, "i").test(s) ? s.toUpperCase() : undefined);
}
const AMOUNT = new RegExp(`(?<![\\p{L}\\p{N}.,/#'’-]|\\d:)(${SIGN})?\\s?([-−(])?(${SIGN})?\\s?(\\d(?:[\\d.,'’]|[\\u00a0\\u202f ](?=\\d{3}(?!\\d)))*)(/-)?\\)?(?:\\s?(${SIGN}))?(?!\\s?%|[\\p{L}\\p{N}]|[-/:]\\d|\\.\\d)`, "gu");
const DECIMALS = /[.,](\d{1,2})$/;

/** The digits of a number as written, or nothing when they are grouped in no way people write. */
export function readDigits(given: string, style?: Style): { n: number; decimals: number; style?: Style; either?: true } | undefined {
  const s = given.replace(/[.,'’\s]+$/, "").replace(/[\u00a0\u202f ]/g, " ");
  if (!/^\d/.test(s) || s.replace(/\D/g, "").length > 13) return undefined;
  const points = s.split(".").length - 1, commas = s.split(",").length - 1;
  let point: Style | undefined, either = false;
  if (points && commas) point = s.lastIndexOf(".") > s.lastIndexOf(",") ? "point" : "comma";
  else if (points + commas === 1) {
    const last = DECIMALS.exec(s)?.[1];
    if (last || /[ '’]/.test(s)) point = points ? "point" : "comma";
    else if (/^\d{1,3}[.,]\d{3}$/.test(s) && !/^0/.test(s)) { either = !style; point = style ?? (points ? "comma" : "point"); }
    // "1.2345": a rate, not an amount.
    else return undefined;
  } else if (points + commas > 1) point = points ? "comma" : "point";
  const mark = point === "comma" ? "," : ".", at = point ? s.lastIndexOf(mark) : -1, whole = at < 0 ? s : s.slice(0, at), rest = at < 0 ? "" : s.slice(at + 1);
  if (/[.,'’ ]/.test(rest) || rest.length > 4) return undefined;
  // Groups of three, or as India writes them: the last of three and the ones before of two.
  const groups = whole.split(/[.,'’ ]/), first = groups[0] ?? "", tail = groups.slice(1);
  if (tail.length && !(first.length <= 3 && (tail.every((g) => g.length === 3) || (tail.at(-1)?.length === 3 && first.length <= 2 && tail.slice(0, -1).every((g) => g.length === 2))))) return undefined;
  const n = Number(`${groups.join("")}${rest ? `.${rest}` : ""}`);
  return Number.isFinite(n) ? { n, decimals: rest.length, ...(point && !either && (rest || tail.length) ? { style: point } : {}), ...(either ? { either: true } : {}) } : undefined;
}

/** Every amount in a line of text, in order. A percentage, a date, a code or a phone number is none. */
export function amountsIn(text: string, style?: Style): Amount[] {
  const out: Amount[] = [];
  for (const m of text.matchAll(AMOUNT)) {
    const [all, before, minus, inner, digits = "", dash, after] = m, read = readDigits(digits, style);
    if (!read) continue;
    // A year, a long code or "007" with nothing that says money.
    const signs = [before, inner, after].filter((x) => x !== undefined), sign = signs.find((x) => x.length === 3 && /^[A-Z]+$/.test(x)) ?? signs[0], bare = !sign && !dash && !read.decimals;
    if (bare && (/^0\d/.test(digits) || /^\d{6,}$/.test(digits))) continue;
    const lead = all.length - all.trimStart().length, cur = sign ? SIGNS[sign.toLowerCase()] ?? sign.toUpperCase() : undefined;
    out.push({ n: minus ? -read.n : read.n, money: !!sign || !!dash || read.decimals === 2, ...(cur ? { cur } : {}), from: m.index + lead, to: m.index + all.trimEnd().length, ...(read.either ? { either: true } : {}) });
  }
  return out;
}

/** How a file writes its decimals, told by the amounts that can only be read one way. */
export function styleOf(texts: Iterable<string>): Style | undefined {
  let point = 0, comma = 0;
  for (const text of texts) for (const m of text.matchAll(AMOUNT)) { const s = readDigits(m[4] ?? "")?.style; if (s === "point") point++; else if (s === "comma") comma++; }
  return point === comma ? undefined : point > comma ? "point" : "comma";
}

export const cents = (n: number) => Math.round(n * 100);
/** Kept as "1234.50": the same whoever reads it later. */
export const plainAmount = (n: number): string => (Number.isInteger(n) ? n.toFixed(2) : n.toFixed(Math.max(2, Math.min(4, (String(n).split(".")[1] ?? "").length))));
/** What a person typed into an amount's cell; nothing when it is no amount. */
export function typedAmount(text: string, style?: Style): string | undefined {
  const s = text.trim(), all = amountsIn(s, style), [one] = all;
  return one && all.length === 1 && one.from === 0 && one.to === s.length ? plainAmount(one.n) : undefined;
}
