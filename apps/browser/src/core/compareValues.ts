// "Compare pages" (Labs, `labsComparePages`), what a value is: money, a number with its unit, a rating, a date, yes or no, or
// words. Pure. A value that can't be read with certainty stays words: it is shown as the page wrote it and never ranked.

export type ValueType = "price" | "number" | "rating" | "date" | "yesno" | "text";
/**
 * A value read from a page's words. `n` is there only for a plain number (no range, nothing else beside it), and `u` says what it
 * counts: two values are ranked against each other only when their `u` is the same.
 */
export interface Measured { type: ValueType; n?: number; u?: string }
/** What helps to read a page's numbers: its language, the currency it states, and its site (for a sign many currencies share). */
export interface PageWords { lang?: string; currency?: string; site?: string }

/** Lower case, no accents, no marks: for finding the same words written another way. */
export const plain = (s: string): string => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

const SIGNS: Record<string, string> = { "€": "EUR", "£": "GBP", "₹": "INR", "₩": "KRW", "₺": "TRY", "₽": "RUB", "₪": "ILS", "₫": "VND", "฿": "THB", "₴": "UAH", "₦": "NGN", zł: "PLN", kč: "CZK", ft: "HUF", lei: "RON" };
/** Signs several countries write: which one it is has to come from the page's own data. */
const SHARED: Record<string, readonly string[]> = {
  $: ["USD", "CAD", "AUD", "NZD", "SGD", "HKD", "MXN", "ARS", "CLP", "COP", "TWD"], "¥": ["JPY", "CNY"], kr: ["SEK", "NOK", "DKK", "ISK"],
  rs: ["INR", "PKR", "LKR", "NPR", "MUR"], "₨": ["PKR", "LKR", "NPR", "MUR"], taka: ["BDT", "INR"],
};
const DOLLARS: Record<string, string> = { us$: "USD", u$: "USD", ca$: "CAD", c$: "CAD", a$: "AUD", au$: "AUD", nz$: "NZD", s$: "SGD", hk$: "HKD", nt$: "TWD", mx$: "MXN", r$: "BRL" };
const PER: Record<string, string> = { month: "month", mo: "month", monat: "month", mois: "month", mes: "month", pcm: "month", pm: "month", night: "night", nacht: "night", nuit: "night", day: "day", tag: "day", week: "week", pw: "week", year: "year", yr: "year", jahr: "year", an: "year", hour: "hour", hr: "hour", h: "hour", person: "person", pp: "person" };

function decimalOf(lang: string | undefined): "." | "," | null {
  if (!lang) return null;
  try { return new Intl.NumberFormat(lang).formatToParts(1.5).find((p) => p.type === "decimal")?.value === "," ? "," : "."; } catch { return null; }
}

/**
 * A number as a page writes it ("1,299.00", "1.299,00", "1'299", "12 000"). Null when it could mean two things: "1,234" is one or
 * twelve hundred depending on the country, so without the page's language it is not read. `money`: a price has no three decimals.
 */
export function readNumber(raw: string, lang?: string, money = false): number | null {
  const s = raw.trim().replace(/[\s'’\u00a0\u202f]/g, "");
  if (!/^\d[\d.,]*$/.test(s) || s.length > 20) return null;
  const dots = s.split(".").length - 1, commas = s.split(",").length - 1;
  const as = (dec: "." | "," | ""): number | null => {
    const group = dec === "." ? "," : ".";
    const [whole = "", part, more] = dec ? s.split(dec) : [s];
    if (more !== undefined || part?.includes(group)) return null;
    const bits = whole.split(/[.,]/);
    // Groups of three, or of two as in India (1,29,999).
    if (bits.length > 1 && (!/^\d{1,3}$/.test(bits[0] ?? "") || !bits.slice(1, -1).every((b) => /^\d{2,3}$/.test(b)) || !/^\d{3}$/.test(bits[bits.length - 1] ?? ""))) return null;
    const n = Number(`${bits.join("")}${part ? `.${part}` : ""}`);
    return Number.isFinite(n) ? n : null;
  };
  if (!dots && !commas) return Number(s);
  if (dots && commas) return as(s.lastIndexOf(".") > s.lastIndexOf(",") ? "." : ",");
  const mark = dots ? "." : ",";
  if (dots > 1 || commas > 1) return as("");
  const after = s.length - s.indexOf(mark) - 1;
  if (after !== 3 || s.startsWith("0")) return as(mark);
  if (money) return as("");
  const dec = decimalOf(lang);
  return dec === null ? null : dec === mark ? as(mark) : as("");
}

const NUM = String.raw`\d[\d.,'’\s\u00a0\u202f]*`;
const CUR = String.raw`(?:[A-Za-z]{1,2})?\$|[€£¥₹₩₺₽₪฿₫₴₦]|[A-Z]{3}|kr\.?|zł|Kč|Ft|lei`;
const PRICE = new RegExp(String.raw`^(?:(${CUR})\s?(${NUM})|(${NUM})(${CUR}))(?:[.,]?[-–—]+)?\s*(?:(?:\/|per|a|an|pro)\s?([a-z]{1,8})|(pcm|p\.?m\.?|pw|pp))?\.?$`, "u");

/** The currency a sign or code stands for. A sign many countries share stays the site's own ("$ shop.example") unless the page says which. */
export function currencyOf(sign: string, page: PageWords): string | null {
  const s = sign.toLowerCase().replace(/\.$/, "");
  if (SIGNS[s]) return SIGNS[s];
  if (DOLLARS[s]) return DOLLARS[s];
  const many = SHARED[s];
  // A dollar is not any dollar: without the page saying which, it is only like the same site's own.
  if (many) return page.currency && many.includes(page.currency) ? page.currency : `${s} ${page.site ?? ""}`;
  return /^[A-Z]{3}$/.test(sign) && isCurrency(sign) ? sign : null;
}
export const isCurrency = (code: string): boolean => {
  const known = (Intl as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf;
  try { return known ? known("currency").includes(code) : new Intl.NumberFormat("en", { style: "currency", currency: code }) !== null; } catch { return false; }
};

/** Money, or null: "€1,199.00", "1.049,00 €", "US$130 per night". */
export function readMoney(text: string, page: PageWords): { n: number; u: string } | null {
  const m = PRICE.exec(text.trim().replace(/^(?:from|only|now|ab|nur|jetzt)\s+/i, ""));
  if (!m || text.length > 60) return null;
  const cur = currencyOf(m[1] ?? m[4] ?? "", page), n = readNumber((m[2] ?? m[3] ?? "").replace(/[.,]\s*$/, ""), page.lang, true);
  if (!cur || n === null) return null;
  const said = (m[5] ?? m[6] ?? "").toLowerCase().replace(/\./g, ""), per = said ? PER[said] ?? said : "";
  return { n, u: per ? `${cur}/${per}` : cur };
}

/** Units by the ways pages write them. Within the metric system and for time a value is turned into one unit, which is exact. */
const UNITS: Record<string, { u: string; by?: number }> = {};
const unit = (u: string, by: number, ...names: string[]) => { for (const n of names) UNITS[n] = { u, by }; };
unit("kg", 1, "kg", "kilogram", "kilograms", "kilo", "kilos"); unit("kg", 0.001, "g", "gram", "grams", "gramm"); unit("lb", 1, "lb", "lbs", "pound", "pounds"); unit("oz", 1, "oz", "ounce", "ounces");
unit("cm", 1, "cm", "centimetre", "centimetres", "centimeters"); unit("cm", 0.1, "mm", "millimetre", "millimetres"); unit("cm", 100, "m", "metre", "metres", "meters"); unit("km", 1, "km");
unit("in", 1, "in", "inch", "inches", "zoll", '"', "”", "″", "''"); unit("ft", 1, "ft", "feet", "foot"); unit("mi", 1, "mi", "mile", "miles");
unit("m²", 1, "m²", "m2", "sqm", "sq m", "qm"); unit("sq ft", 1, "sq ft", "sqft", "ft²", "ft2", "square feet");
unit("GB", 1, "gb", "gigabyte", "gigabytes"); unit("TB", 1, "tb", "terabyte", "terabytes"); unit("MB", 1, "mb"); unit("min", 1, "min", "mins", "minute", "minutes", "minuten"); unit("min", 60, "h", "hr", "hrs", "hour", "hours", "stunden", "std");
unit("day", 1, "day", "days", "tage"); unit("month", 1, "month", "months", "monate"); unit("month", 12, "year", "years", "yr", "yrs", "jahre", "jahr");
unit("W", 1, "w", "watt", "watts"); unit("W", 1000, "kw"); unit("Wh", 1, "wh"); unit("kWh", 1, "kwh"); unit("mAh", 1, "mah"); unit("Hz", 1, "hz"); unit("GHz", 1, "ghz"); unit("MP", 1, "mp", "megapixels"); unit("nits", 1, "nits", "nit", "cd/m²"); unit("L", 1, "l", "litre", "litres", "liter", "liters");
unit("%", 1, "%", "percent"); unit("dB", 1, "db"); unit("kcal", 1, "kcal", "calories", "cal"); unit("page", 1, "pages", "page"); unit("star", 1, "star", "stars", "★"); unit("person", 1, "people", "persons", "person", "servings", "serving");

const COUNTED = new RegExp(String.raw`^(?:approx\.?|ca\.?|about|up to|bis zu)?\s*(${NUM})\s*(\D{0,12})$`, "iu");
const RATED = new RegExp(String.raw`^(${NUM})\s*(?:\/|out of|of|von|sur|de)\s*(\d{1,3})(?:\s*(?:stars?|sterne))?$`, "iu");

/** What a value on a page is. */
export function measure(raw: string, page: PageWords = {}): Measured {
  const text = raw.trim();
  if (!text || text.length > 80) return { type: "text" };
  const money = readMoney(text, page);
  if (money) return { type: "price", ...money };
  if (/^(?:yes|true|ja|oui|sí|si|✓|✔|✔️|included|inklusive)$/i.test(text)) return { type: "yesno", n: 1 };
  if (/^(?:no|false|nein|non|✗|✘|✕|×|not included)$/i.test(text)) return { type: "yesno", n: 0 };
  const rated = RATED.exec(text);
  if (rated) {
    const n = readNumber(rated[1] ?? "", page.lang), of = Number(rated[2]);
    if (n !== null && of > 0 && n <= of) return { type: "rating", n, u: `/${of}` };
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(text);
  if (iso) { const at = Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])); return Number.isFinite(at) ? { type: "date", n: at } : { type: "date" }; }
  const c = COUNTED.exec(text);
  if (c) {
    // "approx.", "about" and "up to" are not a plain number: shown, not ranked.
    const exact = /^\d/.test(text), n = readNumber(c[1] ?? "", page.lang), name = (c[2] ?? "").trim().toLowerCase().replace(/\.$/, "");
    const known = name ? UNITS[name] : { u: "" };
    if (known && exact && n !== null) return { type: "number", n: Math.round(n * (known.by ?? 1) * 1e6) / 1e6, u: known.u };
  }
  return { type: "text" };
}

const loose = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/[\s\-–—_.,;:()'’"/]+/g, "");
/**
 * Whether two pages say the same thing: the same number of the same thing, or the same words. Two amounts in what may be two
 * currencies are never called the same, whatever their signs look like.
 */
export function sameValue(a: { text: string } & Measured, b: { text: string } & Measured): boolean {
  if (a.n !== undefined && b.n !== undefined) return a.type === b.type && (a.u ?? "") === (b.u ?? "") && a.n === b.n;
  return a.text === b.text || (loose(a.text) !== "" && loose(a.text) === loose(b.text));
}

/** An amount in words, as this computer writes money. The page's own code is kept when it is not one the computer knows. */
export function moneyText(n: number, currency: string): string {
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency, minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }).format(n); } catch { return `${n} ${currency}`.trim(); }
}
/** A day, as this computer writes one; the page's words when it is not a date. */
export function dayText(raw: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!m) return raw;
  try { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))); } catch { return m[0]; }
}
/** "PT1H30M" as "1 h 30 min"; null for anything else. */
export function spanText(raw: string): { text: string; min: number } | null {
  const m = /^P(?:(\d{1,3})D)?(?:T(?:(\d{1,4})H)?(?:(\d{1,5})M)?(?:\d+(?:\.\d+)?S)?)?$/.exec(raw);
  if (!m) return null;
  const min = Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0), h = Math.floor(min / 60), rest = min % 60;
  return min ? { min, text: [h ? `${h} h` : "", rest ? `${rest} min` : ""].filter(Boolean).join(" ") } : null;
}
