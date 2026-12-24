// Work with a table on the page (Labs, `labsTableMath`): what the cells of one column say as figures, and exact sums of them.
// Every figure is a whole number of its smallest unit (BigInt) with a count of decimals, never a float, so 0.1 and 0.2 add up
// to 0.3. What cannot be read for sure is not read: a cell is left out and counted, and a whole column whose decimal mark could
// be either way has no figures at all. Pure: no DOM, no SDK. Which columns are looked at is columns.ts.

export type Mark = "." | ",";
export interface Amount { n: bigint; places: number }
/** `text`: words, a date, a code, or a figure that cannot be read for sure. `nil`: a dash or n/a, which stands for nothing. */
export type Cell = ({ is: "figure" } & Amount) | { is: "nil" | "blank" | "text" };
/** What may be done with a column: `sum` all of it; `rate`: percentages, prices per unit and the like, never added up; `mixed`:
 *  more than one currency, which are only counted. */
export type Kind = "sum" | "rate" | "mixed";
/** How the column writes its figures, for writing one more in the same hand. */
export interface Hand { mark: Mark; group: string; indian: boolean; paren: boolean; before: string; after: string }
export interface Reading { cells: Cell[]; kind: Kind; /** "" for bare numbers. */ unit: string; hand: Hand; mark: Mark | null }

/** One cell taken apart: its sign, what stands round the digits, and the digits with their marks. */
interface Shape { neg: boolean; paren: boolean; before: string; after: string; body: string; /** "5,-": no cents. */ flat: boolean; /** A lone digit after a space, which may be a raised note mark. */ note: boolean }
type Shaped = Shape | "nil" | "blank" | "text";

const SIGNS: Record<string, string> = {
  "$": "$", "US$": "USD", "$US": "USD", "A$": "AUD", "AU$": "AUD", "C$": "CAD", "CA$": "CAD", "NZ$": "NZD", "HK$": "HKD", "S$": "SGD", "R$": "BRL", "NT$": "TWD", "MX$": "MXN",
  "€": "EUR", "£": "GBP", "¥": "¥", "₹": "INR", "₩": "KRW", "₽": "RUB", "₺": "TRY", "₪": "ILS", "฿": "THB", "₫": "VND", "₱": "PHP", "₦": "NGN", "₴": "UAH", "₸": "KZT", "₿": "BTC",
  "Rs": "Rs", "Rs.": "Rs", "Fr.": "CHF", "kr": "kr", "kr.": "kr", "zł": "PLN", "Kč": "CZK", "Ft": "HUF", "TL": "TRY", "RM": "MYR", "Rp": "IDR", "RMB": "CNY", "R": "ZAR", "лв": "BGN", "лв.": "BGN", "руб.": "RUB", "руб": "RUB", "lei": "RON",
};
const CODES = new Set("USD EUR GBP INR JPY CNY CHF AUD CAD NZD HKD SGD SEK NOK DKK PLN CZK HUF RUB TRY KRW ILS THB VND PHP NGN UAH BTC ZAR AED SAR QAR KWD BHD OMR EGP PKR LKR BDT NPR MYR IDR BRL MXN ARS CLP COP PEN RON BGN ISK TWD KES GHS MAD TND JOD".split(" "));
const own = (s: string): string | undefined => (Object.hasOwn(SIGNS, s) ? SIGNS[s] : CODES.has(s) ? s : undefined);

/** Digits of other scripts, by the first of each ten. */
const TENS = [0x660, 0x6f0, 0x966, 0x9e6, 0xa66, 0xae6, 0xbe6, 0xc66, 0xce6, 0xd66, 0xe50];
const HIDDEN = /[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
/** Western digits and marks, one kind of minus and of space, nothing invisible. */
function plain(text: string): string {
  return [...text.replace(HIDDEN, "")].map((ch) => {
    const c = ch.codePointAt(0) as number;
    if (c < 0x80) return ch;
    const ten = TENS.find((t) => c >= t && c <= t + 9);
    if (ten !== undefined) return String(c - ten);
    if (c >= 0xff01 && c <= 0xff5e) return String.fromCharCode(c - 0xfee0);
    if (ch === "￥") return "¥";
    if (ch === "￡") return "£";
    if (ch === "٫") return ".";
    if (ch === "٬") return "'"; // it only ever parts thousands
    if (ch === "٪") return "%";
    if (/[‐‑‒–—―−⁻﹣]/.test(ch)) return "-";
    if (/[’‘ʼ´]/.test(ch)) return "'";
    return ch;
  }).join("").replace(/\s+/g, " ").trim();
}

/** Marks that point to a note, after a figure: *, †, a raised digit or letter, [1], (a). */
const NOTES = /(?:\s?[*†‡§¶]+|(?<=[\d)%*†‡\s])[⁰¹²³⁴-⁹ᵃ-ᵛᵃᵇᶜᵈᵉ,]*[⁰¹²³⁴-⁹ᵃᵇᶜᵈᵉ]|\s?\[[\da-z]{1,2}\]|\s?\([a-z]\))$/u;
const NIL = /^(?:-+|n\s?[/.]?\s?a\.?|nil|none)$/i;
const MONTH = /^(?:jan|feb|mar|apr|may|mai|jun|jul|aug|sep|okt|oct|nov|dec|dez|de)(?:\p{L}*)\.?$/iu;
const NOT_UNITS = /^(?:st|nd|rd|th|am|pm|a\.m\.|p\.m\.|cr|dr|cr\.|dr\.|to|bis|or|and|of|e|to:|no|no\.)$/i;
const UNIT = /^(?:\/\s?)?[\p{L}µΩ°%‰][\p{L}²³µΩ%°./]{0,11}(?: [\p{L}²³]{1,6})?$/u;
/** Units that say a figure is a share, a degree or so much for each of something. */
const RATE = /[%‰/°]|^(?:x|×|pp|ppt|pts?|bps?|per .*)$|\bper\b/i;

/** What stands before the digits: at most one sign and one currency. */
function lead(s: string): { neg: boolean; cur: string } | null {
  let neg = false, signs = 0, rest = s.trim();
  for (;;) {
    const m = /^[-+]|[-+]$/.exec(rest);
    if (!m) break;
    if (++signs > 1) return null;
    neg = m[0] === "-";
    rest = rest.replace(/^[-+]|[-+]$/, "").trim();
  }
  return !rest || own(rest) ? { neg, cur: rest } : null;
}

/** Longer than any figure with its unit. */
const MAX_CELL = 60;
function shape(text: string): Shaped {
  if (text.length > MAX_CELL) return "text";
  let t = plain(text);
  if (!t) return "blank";
  for (let was = ""; was !== t && /[\d-]/.test(t);) { was = t; t = t.replace(NOTES, "").trim(); }
  const bare = t.replace(/^(\S{1,3}?)\s?(?=-+$)/, (all, c: string) => (own(c) ? "" : all));
  if (NIL.test(bare)) return "nil";
  if (!/\d/.test(t)) return "text";
  let paren = false;
  const inner = /^([^\d()]*)\(([^()]*\d[^()]*)\)([^\d()]*)$/.exec(t);
  if (inner) { paren = true; t = `${inner[1]}${(inner[2] as string).trim()}${inner[3]}`.trim(); } else if (/[()]/.test(t)) return "text";
  const m = /^([^\d.,']*?)([.,]?\d(?:[\d.,']|\s(?=\d{3}(?!\d)))*)(.*)$/.exec(t);
  if (!m) return "text";
  let body = m[2] as string, after = m[3] as string;
  const first = lead(m[1] as string);
  if (!first) return "text";
  // "5,-" and "5.-" are prices with no cents.
  const flat = /^\d(?:.*\d)?[.,]$/.test(body) && /^-+(?!\d)/.test(after);
  if (flat) after = after.replace(/^-+/, "");
  const loose = /[.,']+$/.exec(body);
  if (loose && !flat) { if (after.trim() || loose[0] !== ".") return "text"; body = body.slice(0, -1); }
  let neg = first.neg, note = false;
  after = after.trim();
  if (/-$/.test(after)) { if (neg) return "text"; neg = true; after = after.slice(0, -1).trim(); }
  // "1,234 1": tables.ts keeps a raised mark apart from its number, but a plain digit is all that is left of it.
  if (/^[1-9]$/.test(after) && /^\s/.test(m[3] as string) && /[.,' ]/.test(body)) { note = true; after = ""; }
  if (paren && neg) return "text";
  if (after && !own(after) && (!UNIT.test(after) || MONTH.test(after) || NOT_UNITS.test(after))) return "text";
  if (first.cur && own(after)) return "text"; // two currencies on one figure
  // "R5" and "RM12" are codes; "R 5" and "RM12.50" are money.
  if (/^(?:R|RM|TL|Rp|Ft|kr|lei)$/.test(first.cur) && !/\s$/.test(m[1] as string) && !/[.,' ]/.test(body)) return "text";
  return { neg: neg || paren, paren, before: first.cur, after, body, flat, note };
}

const other = (m: Mark): Mark => (m === "." ? "," : ".");
/** The decimal mark this figure can only have been written with; null when it says nothing ("120", "1,234"). */
function evidence(s: Shape): Mark | null {
  const b = s.body, marks = b.replace(/[^.,]/g, "");
  if (s.flat) return b.slice(-1) as Mark;
  if (!marks) return null;
  const last = marks.slice(-1) as Mark;
  if (new Set(marks).size === 2) return marks.indexOf(last) === marks.length - 1 && amount(s, last) ? last : null;
  if (marks.length > 1) return amount(s, other(last)) ? other(last) : null;
  const [whole = "", part = ""] = b.split(last);
  return (part.length !== 3 || whole.length > 3 || /^0?$/.test(whole) || /[ ']/.test(whole)) && amount(s, last) ? last : null;
}

const MAX_DIGITS = 30;
/** The figure, read with this decimal mark; null when its groups are not ones a person writes. */
function amount(s: Shape, mark: Mark): Amount | null {
  const parts = (s.flat ? s.body.slice(0, -1) : s.body).split(mark);
  const [whole = "", part = ""] = parts;
  if (parts.length > 2 || /\D/.test(part) || (parts.length === 2 && !part)) return null;
  const kinds = new Set(whole.replace(/\d/g, ""));
  if (kinds.size > 1) return null;
  const [g] = kinds;
  if (g !== undefined) {
    const sets = whole.split(g), [head = "", ...rest] = sets;
    const western = /^[1-9]\d{0,2}$/.test(head) && rest.every((r) => /^\d{3}$/.test(r));
    const indian = g === "," && rest.length > 1 && /^[1-9]\d?$/.test(head) && /^\d{3}$/.test(rest.at(-1) as string) && rest.slice(0, -1).every((r) => /^\d{2}$/.test(r));
    if (!western && !indian) return null;
  } else if (/^0\d/.test(whole)) return null; // a code, not a figure
  const digits = whole.replace(/\D/g, "") + part;
  if (!digits || digits.length > MAX_DIGITS) return null;
  const n = BigInt(digits);
  return { n: s.neg ? -n : n, places: part.length };
}

const isShape = (s: Shaped): s is Shape => typeof s === "object";
/** The mark most figures were written with; "either" when they do not agree. */
function vote(shapes: readonly Shaped[]): Mark | "either" | null {
  let dot = 0, comma = 0;
  for (const s of shapes) if (isShape(s)) { const e = evidence(s); if (e === ".") dot++; else if (e === ",") comma++; }
  if (!dot && !comma) return null;
  // One odd figure among many is a slip, and is then the one that is not read.
  return dot >= 3 * comma ? "." : comma >= 3 * dot ? "," : "either";
}
/** What the cells of a whole table say about the decimal mark, for a column that does not say it itself. */
export const markIn = (cells: readonly string[]): Mark | null => { const v = vote(cells.map(shape)); return v === "either" ? null : v; };

/** Which unit a figure has: "" for none, its currency, or the unit's own letters; both for "€1.2m". */
const unitOf = (s: Shape): string => [own(s.before) ?? "", own(s.after) ?? s.after].filter(Boolean).join(" ");
const isMoney = (unit: string): boolean => !!unit && (CODES.has(unit) || Object.values(SIGNS).includes(unit));

/**
 * The figures of one column, from its cells top to bottom. `hint`: the decimal mark the rest of the table uses. Null when the
 * cells are not figures, or could be read two ways.
 */
export function readFigures(texts: readonly string[], hint: Mark | null = null): Reading | null {
  const shapes = texts.map(shape), own = vote(shapes);
  if (own === "either") return null;
  let mark = own ?? hint;
  if (!mark) {
    // Nothing says it: 1,234 is a thousand and more nearly everywhere, while 1.234 is as likely one and a bit.
    if (shapes.some((s) => isShape(s) && s.body.includes("."))) return null;
    mark = ".";
  }
  const dec = mark, got = shapes.map((s) => (isShape(s) ? amount(s, dec) : null));
  const good = shapes.flatMap((s, i) => (isShape(s) && got[i] ? [{ s, i, unit: unitOf(s) }] : []));
  const said = good.length + shapes.filter((s, i) => s === "text" || (isShape(s) && !got[i])).length;
  if (good.length < 2 || good.length < 0.6 * said) return null;

  const skip = new Set<number>();
  // A lone digit after a few of the figures is a note mark; after many of them it is another column's.
  const noted = good.filter((g) => g.s.note);
  if (noted.length * 3 > good.length) for (const g of noted) skip.add(g.i);
  const tally = new Map<string, number>();
  for (const g of good) tally.set(g.unit, (tally.get(g.unit) ?? 0) + 1);
  const units = [...tally.keys()].filter(Boolean), bare = tally.get("") ?? 0;
  let unit = units.length === 1 ? units[0] as string : "";
  const mixed = units.length > 1 && units.every(isMoney), odd = good.length - bare;
  // A currency is often set on the first and last figure only, and holds for the rest. Any other unit on a few of them makes
  // those something else; on many of them the column is no list of like things.
  if (!mixed && (units.length > 1 || (bare && unit && !isMoney(unit)))) {
    if (odd * 3 > bare) return null;
    for (const g of good) if (g.unit) skip.add(g.i);
    unit = "";
  }
  const cells = shapes.map((s, i): Cell => {
    const a = got[i];
    return typeof s === "string" ? { is: s } : a && !skip.has(i) ? { is: "figure", ...a } : { is: "text" };
  });
  const kept = good.filter((g) => !skip.has(g.i));
  if (kept.length < 2) return null;
  const dressed = kept.find((g) => g.unit === unit) ?? kept[0] as (typeof kept)[number], grouped = kept.find((g) => /[.,' ]/.test(g.s.body.split(dec)[0] as string));
  const whole = grouped ? grouped.s.body.split(dec)[0] as string : "", space = (at: "before" | "after") => spaced(texts[dressed.i] as string, dressed.s[at], at);
  const hand: Hand = {
    mark: dec, paren: kept.some((g) => g.s.paren), indian: kept.some((g) => /,\d\d,/.test(g.s.body)),
    // Long figures written without a mark between their thousands stay so.
    group: grouped ? /[.,' ]/.exec(whole)?.[0] ?? "" : kept.some((g) => /^\d{4}/.test(g.s.body.split(dec)[0] as string)) ? "" : other(dec),
    before: mixed ? "" : space("before"), after: mixed ? "" : space("after"),
  };
  return { cells, kind: mixed ? "mixed" : RATE.test(unit) ? "rate" : "sum", unit, hand, mark: own };
}

/** Whether one cell alone reads as a figure, either way its marks are taken. */
export function looksLikeFigure(text: string): boolean { const s = shape(text); return isShape(s) && !!(amount(s, ".") ?? amount(s, ",")); }

/** What stands beside the digits, with the space the column puts there (one that does not break). */
function spaced(text: string, what: string, at: "before" | "after"): string {
  if (!what) return "";
  const t = plain(text), i = at === "before" ? t.indexOf(what) : t.lastIndexOf(what);
  const gap = at === "before" ? /^\s/.test(t.slice(i + what.length)) : /\s$/.test(t.slice(0, i));
  return at === "before" ? `${what}${gap ? "\u00a0" : ""}` : `${gap ? "\u00a0" : ""}${what}`;
}

// ---------------------------------------------------------------- arithmetic

const ten = (p: number): bigint => 10n ** BigInt(p);
const abs = (n: bigint): bigint => (n < 0n ? -n : n);
/** The same amount with at least `places` decimals. */
export const at = (a: Amount, places: number): bigint => a.n * ten(places - a.places);
export const mostPlaces = (list: readonly Amount[]): number => list.reduce((p, a) => Math.max(p, a.places), 0);

export function add(list: readonly Amount[]): Amount {
  const places = mostPlaces(list);
  return { n: list.reduce((n, a) => n + at(a, places), 0n), places };
}
export function minus(a: Amount, b: Amount): Amount { return add([a, { n: -b.n, places: b.places }]); }
export function compare(a: Amount, b: Amount): number {
  const p = Math.max(a.places, b.places), d = at(a, p) - at(b, p);
  return d < 0n ? -1 : d > 0n ? 1 : 0;
}
export const highest = (list: readonly Amount[]): Amount => list.reduce((m, a) => (compare(a, m) > 0 ? a : m));
export const lowest = (list: readonly Amount[]): Amount => list.reduce((m, a) => (compare(a, m) < 0 ? a : m));

/** The average to `places` decimals, half a unit rounded away from zero; `exact` when nothing was rounded. */
export function average(list: readonly Amount[], places: number): Amount & { exact: boolean } {
  const sum = add(list), top = sum.n * ten(places), under = BigInt(list.length) * ten(sum.places), whole = abs(top) / under, rest = abs(top) % under;
  const n = whole + (rest * 2n >= under ? 1n : 0n);
  return { n: top < 0n ? -n : n, places, exact: rest === 0n };
}
/** Without zeros at the end past `least` decimals. */
export function trim(a: Amount, least: number): Amount {
  let { n, places } = a;
  while (places > least && n % 10n === 0n) { n /= 10n; places--; }
  return { n, places };
}

/** A figure as the column writes them. */
export function write(a: Amount, hand: Hand): string {
  const digits = abs(a.n).toString().padStart(a.places + 1, "0"), whole = digits.slice(0, digits.length - a.places), part = a.places ? hand.mark + digits.slice(-a.places) : "";
  const cut = hand.indian ? /\B(?=(?:\d\d)*\d{3}$)/g : /\B(?=(?:\d{3})+$)/g;
  const body = `${hand.before}${hand.group ? whole.replace(cut, hand.group === " " ? "\u00a0" : hand.group === "'" ? "’" : hand.group) : whole}${part}${hand.after}`;
  return a.n >= 0n ? body : hand.paren ? `(${body})` : `−${body}`;
}
