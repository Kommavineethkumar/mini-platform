// Inline calculator and unit converter for the palette (P3). Pure: no DOM, no eval.
// Math: + - * / x × ÷ ^ ** mod, "12 plus 5", money ("20% of $150"), parentheses, percentages ("15%", "20% of 150", "1420 + 18%"), a few functions and
// constants. Units: "5 km to mi", "10kg in lb", "72 f to c", "512 mb to gib", "90 min to h", "5 ft 10 in", "2h 45m in minutes"; a bare "5 km" converts
// to the usual counterpart. Number bases: "0xff", "0b101010", "255 in hex", "0xff to dec". Time zones (Intl only):
// "3pm pst in ist", "14:30 utc to tokyo", "now in london". Dates: "today + 45d", "days until dec 25",
// "days between 1 June and 15 August", "3 weeks from today", "what day is 25 December", "days until Friday",
// "what day is next Friday".
// Shares: "18% tip on 64", "64 split 3 ways", "20% off 80", "what percent is 12 of 80".
// Lengths of time: "2h 45m + 1h 30m", "from 9:40 to 17:15", "9:40 + 1h 30m".
import { canonicalZone, type Zone } from "@mini/types/zones";
import { placeZone } from "./placeZones";
import { dateOrder } from "./quickAdd";

export interface CalcResult {
  kind: "math" | "unit" | "base" | "tz" | "date" | "share" | "span";
  value: number;
  /** What the palette shows ("= 558.53", "3.107 mi"). */
  display: string;
  /** What Enter copies (no grouping separators, unit included for conversions). */
  copy: string;
  /** Second line: the expression as Mini read it. */
  detail: string;
  /** For a time somewhere: where that is, and where it was said for. */
  to?: Zone;
  from?: Zone;
  /** For a conversion: what was converted, in its unit, and the unit it is in now. */
  unit?: { n: number; from: string; to: string };
  /** For a day, or a count of days: the first and the last (UTC midnights; the same twice for one day). */
  days?: [number, number];
  /** For a tip, a split or a discount: the same question with the numbers people try next. */
  near?: string[];
}

// ---------------------------------------------------------------- math

type Tok = { t: "num"; v: number } | { t: "op"; v: string } | { t: "id"; v: string } | { t: "(" } | { t: ")" };

const FUNCS: Record<string, (x: number) => number> = {
  sqrt: Math.sqrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil,
  ln: Math.log, log: Math.log10, sin: Math.sin, cos: Math.cos, tan: Math.tan,
};
const CONSTS: Record<string, number> = { pi: Math.PI, "π": Math.PI, e: Math.E };

function tokenize(src: string): Tok[] | null {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    // 0xff, 0b1010, 0o17
    const lit = /^0(?:x[0-9a-f]+|b[01]+|o[0-7]+)(?![\w.])/i.exec(src.slice(i))?.[0];
    if (lit) { out.push({ t: "num", v: Number(lit.toLowerCase()) }); i += lit.length; continue; }
    // 1,420.5 (thousands groups of three) or 1420.5 or .5 or 1e3
    const num = /^(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:e[+-]?\d+)?/i.exec(src.slice(i))?.[0] ?? "";
    if (num && /\d/.test(num) && !/^e/i.test(num)) { out.push({ t: "num", v: Number(num.replace(/,/g, "")) }); i += num.length; continue; }
    if (src.startsWith("**", i)) { out.push({ t: "op", v: "^" }); i += 2; continue; }
    if ("+-*/^%×÷−".includes(c)) { out.push({ t: "op", v: c === "×" ? "*" : c === "÷" ? "/" : c === "−" ? "-" : c }); i++; continue; }
    if (c === "(") { out.push({ t: "(" }); i++; continue; }
    if (c === ")") { out.push({ t: ")" }); i++; continue; }
    const id = /^[a-zπ]+/i.exec(src.slice(i))?.[0];
    if (id) { out.push({ t: "id", v: id.toLowerCase() }); i += id.length; continue; }
    return null;
  }
  return out;
}

interface Val { v: number; pct: boolean }

class Parser {
  i = 0;
  constructor(private toks: Tok[]) {}
  peek() { return this.toks[this.i]; }
  isOp(v: string) { const t = this.peek(); return !!t && t.t === "op" && t.v === v; }
  isId(v: string) { const t = this.peek(); return !!t && t.t === "id" && t.v === v; }
  done() { return this.i >= this.toks.length; }

  expr(): Val {
    let a = this.term();
    while (this.isOp("+") || this.isOp("-")) {
      const op = (this.toks[this.i++] as { v: string }).v;
      const b = this.term();
      // "1420 + 18%" adds 18 % of 1420.
      const rhs = b.pct ? a.v * b.v : b.v;
      a = { v: op === "+" ? a.v + rhs : a.v - rhs, pct: false };
    }
    return a;
  }
  term(): Val {
    let a = this.unary();
    for (;;) {
      if (this.isOp("*") || this.isId("of") || this.isId("x")) { this.i++; a = { v: a.v * this.unary().v, pct: false }; }
      else if (this.isOp("/")) { this.i++; a = { v: a.v / this.unary().v, pct: false }; }
      else if (this.isId("mod")) { this.i++; a = { v: a.v % this.unary().v, pct: false }; }
      else return a;
    }
  }
  unary(): Val {
    if (this.isOp("-")) { this.i++; const x = this.unary(); return { v: -x.v, pct: x.pct }; }
    if (this.isOp("+")) { this.i++; return this.unary(); }
    return this.power();
  }
  power(): Val {
    const base = this.postfix();
    if (this.isOp("^")) { this.i++; return { v: Math.pow(base.v, this.unary().v), pct: false }; }
    return base;
  }
  postfix(): Val {
    const p = this.primary();
    if (this.isOp("%")) { this.i++; return { v: p.v / 100, pct: true }; }
    return p;
  }
  primary(): Val {
    const t = this.toks[this.i++];
    if (!t) throw new Error("end");
    if (t.t === "num") return { v: t.v, pct: false };
    if (t.t === "(") { const v = this.expr(); this.expect(")"); return { v: v.v, pct: false }; }
    if (t.t === "id") {
      if (t.v in CONSTS) return { v: CONSTS[t.v], pct: false };
      const f = FUNCS[t.v];
      if (f) {
        if (this.peek()?.t === "(") { this.i++; const v = this.expr(); this.expect(")"); return { v: f(v.v), pct: false }; }
        return { v: f(this.unary().v), pct: false };
      }
    }
    throw new Error("unexpected");
  }
  expect(k: ")") { const t = this.toks[this.i++]; if (!t || t.t !== k) throw new Error(`expected ${k}`); }
}

/** Evaluate an arithmetic expression; null when it is not one (or not finite). */
export function evaluate(src: string): number | null {
  const toks = tokenize(src.trim());
  if (!toks?.length) return null;
  try {
    const p = new Parser(toks);
    const v = p.expr();
    if (!p.done()) return null;
    return Number.isFinite(v.v) ? v.v : null;
  } catch { return null; }
}

/** True when `q` is worth showing as a calculation: a number and an operator or function, not just "42". */
export function looksLikeMath(q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!/\d|pi|π/.test(s)) return false;
  return /[+\-*/^%×÷−()]/.test(s.replace(/^-/, "")) || /\b(sqrt|abs|round|floor|ceil|ln|log|sin|cos|tan|of|mod)\b/.test(s);
}

/** A number for people: 10 significant digits, grouped, exponent for the very large or small. */
export function formatNumber(v: number, group = true): string {
  if (Object.is(v, -0)) v = 0;
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e15 || a < 1e-9)) return v.toExponential(6).replace(/\.?0+e/, "e");
  // Ten digits trim float noise; a longer whole part keeps all its digits (12345678901 is not 12345678900).
  const r = Number(v.toPrecision(Math.max(10, Math.floor(Math.log10(a || 1)) + 1)));
  if (!group) return String(r);
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 10 }).format(r);
}

// ---------------------------------------------------------------- units

type Dim = "length" | "mass" | "data" | "time" | "temp" | "volume" | "speed" | "area" | "energy";
interface Unit { dim: Dim; f: number; label: string }

const U: Record<string, Unit> = {};
const def = (dim: Dim, f: number, label: string, ...names: string[]) => { for (const n of [label, ...names]) U[n.toLowerCase()] = { dim, f, label }; };
def("length", 0.001, "mm", "millimeter", "millimeters", "millimetre", "millimetres");
def("length", 0.01, "cm", "centimeter", "centimeters", "centimetre", "centimetres");
def("length", 1, "m", "meter", "meters", "metre", "metres");
def("length", 1000, "km", "kilometer", "kilometers", "kilometre", "kilometres", "kms");
def("length", 0.0254, "in", "inch", "inches");
def("length", 0.3048, "ft", "foot", "feet");
def("length", 0.9144, "yd", "yard", "yards");
def("length", 1609.344, "mi", "mile", "miles");
def("length", 1852, "nmi", "nautical mile", "nautical miles");
def("mass", 0.001, "mg", "milligram", "milligrams");
def("mass", 1, "g", "gram", "grams");
def("mass", 1000, "kg", "kilo", "kilos", "kilogram", "kilograms", "kgs");
def("mass", 28.349523125, "oz", "ounce", "ounces");
def("mass", 453.59237, "lb", "lbs", "pound", "pounds");
def("mass", 6350.29318, "st", "stone", "stones");
def("mass", 1e6, "t", "tonne", "tonnes", "metric ton");
def("data", 1, "B", "byte", "bytes");
def("data", 1e3, "KB", "kilobyte", "kilobytes");
def("data", 1e6, "MB", "megabyte", "megabytes");
def("data", 1e9, "GB", "gigabyte", "gigabytes");
def("data", 1e12, "TB", "terabyte", "terabytes");
def("data", 1024, "KiB", "kibibyte", "kibibytes");
def("data", 1024 ** 2, "MiB", "mebibyte", "mebibytes");
def("data", 1024 ** 3, "GiB", "gibibyte", "gibibytes");
def("data", 1024 ** 4, "TiB", "tebibyte", "tebibytes");
def("time", 0.001, "ms", "millisecond", "milliseconds", "msec");
def("time", 1, "s", "sec", "secs", "second", "seconds");
def("time", 60, "min", "mins", "minute", "minutes");
def("time", 3600, "h", "hr", "hrs", "hour", "hours");
def("time", 86400, "d", "day", "days");
def("time", 604800, "wk", "week", "weeks");
def("volume", 0.001, "ml", "millilitre", "millilitres", "milliliter", "milliliters");
def("volume", 1, "L", "l", "litre", "litres", "liter", "liters");
def("volume", 0.00492892159375, "tsp", "teaspoon", "teaspoons");
def("volume", 0.01478676478125, "tbsp", "tablespoon", "tablespoons");
def("volume", 0.0295735295625, "fl oz", "floz");
def("volume", 0.2365882365, "cup", "cups");
def("volume", 0.473176473, "pint", "pints");
def("volume", 0.946352946, "qt", "quart", "quarts");
def("volume", 3.785411784, "gal", "gallon", "gallons");
def("speed", 1 / 3.6, "km/h", "kmh", "kph", "kmph");
def("speed", 0.44704, "mph");
def("speed", 1, "m/s", "mps");
def("speed", 1852 / 3600, "knots", "knot");
def("area", 1, "m²", "sqm", "m2");
def("area", 0.09290304, "ft²", "sqft", "ft2");
def("area", 10000, "ha", "hectare", "hectares");
def("area", 4046.8564224, "acre", "acres");
def("area", 1e6, "km²", "sqkm", "km2");
def("area", 2589988.110336, "mi²", "sqmi", "mi2");
def("energy", 1000, "kJ", "kilojoule", "kilojoules");
def("energy", 4184, "kcal", "calorie", "calories");
def("energy", 3.6e6, "kWh");
def("temp", 0, "°C", "c", "celsius", "°c", "degc");
def("temp", 0, "°F", "f", "fahrenheit", "°f", "degf");
def("temp", 0, "K", "k", "kelvin");

/** The usual counterpart when no target is typed ("5 km"). */
const DEFAULT_TO: Record<string, string> = { km: "mi", mi: "km", m: "ft", ft: "m", cm: "in", in: "cm", kg: "lb", lb: "kg", g: "oz", oz: "g", "°C": "°F", "°F": "°C", K: "°C", cup: "ml", tbsp: "ml", tsp: "ml", gal: "L", pint: "ml", qt: "L", st: "kg", t: "lb", nmi: "km", mph: "km/h", "km/h": "mph", acre: "ha", "ft²": "m²", "m²": "ft²", kcal: "kJ", MB: "MiB", GB: "GiB", GiB: "GB", MiB: "MB", ms: "s", s: "ms", min: "h", h: "min" };

export const unitOf = (name: string): Unit | undefined => U[name.toLowerCase()];
/** The other units of what `label` measures, in the order they are written above. */
export const unitsLike = (label: string): string[] => { const u = unitOf(label); return u ? [...new Set(Object.values(U).filter((x) => x.dim === u.dim && x.label !== u.label).map((x) => x.label))] : []; };
export const isMetric = (label: string): boolean => /^(?:mm|cm|m|km|mg|g|kg|t|ml|L|km\/h|m\/s|m²|km²|ha|kJ|kWh|°C|K)$/.test(label);

function toCelsius(v: number, u: string) { return u === "°F" ? (v - 32) * 5 / 9 : u === "K" ? v - 273.15 : v; }
function fromCelsius(c: number, u: string) { return u === "°F" ? c * 9 / 5 + 32 : u === "K" ? c + 273.15 : c; }

/** Convert `v` from one unit to another of the same dimension; null when they do not match. */
export function convert(v: number, from: string, to: string): number | null {
  const a = unitOf(from), b = unitOf(to);
  if (!a || !b || a.dim !== b.dim) return null;
  if (a.dim === "temp") return fromCelsius(toCelsius(v, a.label), b.label);
  return (v * a.f) / b.f;
}

const UNIT_WORD = "(?:sq(?:uare)?\\s+(?:m|ft|km|mi|met(?:re|er)s?|feet|foot|miles?|kilomet(?:re|er)s?)|fl\\s+oz|nautical\\s+miles?|km\\/h|m\\/s|(?:m|ft|km|mi)[2²]|[a-zµ°]+)";
const UNIT_RE = new RegExp(`^(.*?)\\s*(${UNIT_WORD})(?:\\s+(?:to|in|as|into|->|=)\\s+(${UNIT_WORD}))?\\s*$`, "i");
/** "square feet", "sq m" and "fl oz" by the one word each is known by. */
const oneUnit = (t: string): string => t.toLowerCase().replace(/^sq(?:uare)?\s+/, "sq").replace(/^sq(?:f(?:ee|oo)t)$/, "sqft").replace(/^sqkilomet(?:re|er)s?$/, "sqkm").replace(/^sqmet(?:re|er)s?$/, "sqm").replace(/^sqmiles?$/, "sqmi").replace(/^fl\s+oz$/, "fl oz").replace(/^nautical\s+/, "nautical ");

const N = "(\\d{1,6}(?:\\.\\d+)?)", FT = "(?:ft|foot|feet|['’′])", IN = "(?:in|inch|inches|[\"”″]|'')", AS = "(?:\\s+(?:to|in|as|into|->|=)\\s+([a-z]+))";
/** A size said in two units: "5 ft 10 in", "5'10\"", "11 lb 4 oz", "2h 45m in minutes". Hours are read only with a unit to say them in. */
const PAIRS: { re: RegExp; big: string; small: string; per: number; to: string | null }[] = [
  { re: new RegExp(`^${N}\\s*${FT}\\s*(?:and\\s+)?${N}\\s*${IN}?${AS}?$`, "i"), big: "ft", small: "in", per: 12, to: "cm" },
  { re: new RegExp(`^${N}\\s*(?:lbs?|pounds?)\\s*(?:and\\s+)?${N}\\s*(?:oz|ounces?)${AS}?$`, "i"), big: "lb", small: "oz", per: 16, to: "kg" },
  { re: new RegExp(`^${N}\\s*(?:st|stones?)\\s*(?:and\\s+)?${N}\\s*(?:lbs?|pounds?)?${AS}?$`, "i"), big: "st", small: "lb", per: 14, to: "kg" },
  { re: new RegExp(`^${N}\\s*(?:h|hrs?|hours?)\\s*(?:and\\s+)?${N}\\s*(?:m|mins?|minutes?)?${AS}?$`, "i"), big: "h", small: "min", per: 60, to: null },
];
const sp = (l: string) => (l.startsWith("°") ? l : ` ${l}`);

function parsePair(q: string): CalcResult | null {
  for (const { re, big, small, per, to } of PAIRS) {
    const m = re.exec(q);
    if (!m) continue;
    const toLabel = m[3] ? unitOf(m[3])?.label : to, a = Number(m[1]), b = Number(m[2]);
    // "5 ft 14 in" is not how a size is said, and "5 ft 10" with a point in the first number is a slip.
    if (!toLabel || b >= per || !Number.isInteger(a)) return null;
    const n = a + b / per, out = convert(n, big, toLabel);
    if (out === null) return null;
    return { kind: "unit", value: out, display: `${formatNumber(out)}${sp(toLabel)}`, copy: `${formatNumber(out, false)}${sp(toLabel)}`, detail: `${formatNumber(a)} ${big} ${formatNumber(b)} ${small} in ${toLabel}`, unit: { n, from: big, to: toLabel } };
  }
  return null;
}
/** Feet and hours as people say them, beside the decimal: "5 ft 10 in" for 5.8399 ft. Empty when the decimal is whole. */
function inTwo(v: number, label: string): string {
  const [per, small] = label === "ft" ? [12, "in"] : label === "h" ? [60, "min"] : [0, ""], a = Math.abs(v);
  if (!per || a >= 10_000 || a < 1 || Number.isInteger(Number(a.toFixed(6)))) return "";
  const parts = Math.round(a * per), big = Math.floor(parts / per), rest = parts % per;
  const about = Math.abs(parts / per - a) > 1e-6 ? "about " : "";
  return ` · ${about}${v < 0 ? "-" : ""}${formatNumber(big)} ${label}${rest ? ` ${rest} ${small}` : ""}`;
}

function parseConversion(q: string): CalcResult | null {
  const pair = parsePair(q.trim());
  if (pair) return pair;
  const m = UNIT_RE.exec(q.trim());
  if (!m) return null;
  const [, numPart = "", fromRaw = "", toRaw] = m;
  if (!numPart.trim()) return null;
  const from = unitOf(oneUnit(fromRaw));
  if (!from) return null;
  // "1st" is a place in a row and "5 t" a slip as often as a weight, so these two need the unit to go to.
  if (!toRaw && /^s?t$/i.test(fromRaw)) return null;
  const toLabel = toRaw ? unitOf(oneUnit(toRaw))?.label : DEFAULT_TO[from.label];
  if (!toLabel) return null;
  const n = evaluate(numPart);
  if (n === null) return null;
  const out = convert(n, from.label, toLabel);
  if (out === null) return null;
  return {
    kind: "unit", value: out,
    display: `${formatNumber(out)}${sp(toLabel)}`,
    copy: `${formatNumber(out, false)}${sp(toLabel)}`,
    detail: `${formatNumber(n)}${sp(from.label)} in ${toLabel}${inTwo(out, toLabel)}`,
    unit: { n, from: from.label, to: toLabel },
  };
}

// ---------------------------------------------------------------- number bases

const RADIX: Record<string, 2 | 8 | 10 | 16> = { hex: 16, hexadecimal: 16, bin: 2, binary: 2, oct: 8, octal: 8, dec: 10, decimal: 10 };
const RADIX_NAME: Record<number, string> = { 16: "hex", 2: "binary", 8: "octal", 10: "decimal" };
const RADIX_PREFIX: Record<number, string> = { 16: "0x", 2: "0b", 8: "0o", 10: "" };
const LITERAL_RE = /(?:^|[^\w.])0(?:x[0-9a-f]+|b[01]+|o[0-7]+)(?![\w.])/i;

/** An integer written in a base, with its prefix: `toRadix(255, 16)` is "0xFF". */
export function toRadix(n: number, radix: 2 | 8 | 10 | 16): string {
  const digits = Math.abs(n).toString(radix);
  return `${n < 0 ? "-" : ""}${RADIX_PREFIX[radix]}${radix === 16 ? digits.toUpperCase() : digits}`;
}

function parseBase(s: string): CalcResult | null {
  const m = /^(.+?)\s+(?:to|in|as|into)\s+(hex|hexadecimal|bin|binary|oct|octal|dec|decimal)$/i.exec(s);
  if (m) {
    const expr = m[1].trim();
    const radix = RADIX[m[2].toLowerCase()];
    const n = evaluate(expr);
    if (n === null || !Number.isSafeInteger(n)) return null;
    // "12 in decimal" says nothing new; "0xff in decimal" does.
    if (radix === 10 && !LITERAL_RE.test(expr)) return null;
    const out = toRadix(n, radix);
    return { kind: "base", value: n, display: radix === 10 ? formatNumber(n) : out, copy: out, detail: `${expr} in ${RADIX_NAME[radix]}` };
  }
  if (!LITERAL_RE.test(s)) return null;
  const n = evaluate(s);
  if (n === null) return null;
  const bare = /^-?0[xbo][0-9a-f]+$/i.test(s);
  const detail = !Number.isSafeInteger(n) ? `${s} =` : bare ? ([16, 8, 2] as const).map((r) => toRadix(n, r)).join(" · ") : `${s} = ${toRadix(n, 16)}`;
  return { kind: "base", value: n, display: formatNumber(n), copy: formatNumber(n, false), detail };
}

// ---------------------------------------------------------------- time zones (Intl only, no tables of offsets)

export interface Wall { y: number; mo: number; d: number; h: number; mi: number; s: number }
export function wallIn(date: Date, zone: string): Wall {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(date);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { y: n("year"), mo: n("month"), d: n("day"), h: n("hour") % 24, mi: n("minute"), s: n("second") };
}
const offsetMs = (zone: string, date: Date) => { const w = wallIn(date, zone); return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - Math.floor(date.getTime() / 1000) * 1000; };
export const clock = (w: Pick<Wall, "h" | "mi">) => `${w.h % 12 || 12}:${String(w.mi).padStart(2, "0")} ${w.h < 12 ? "AM" : "PM"}`;
export const localZone = () => { try { return new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };

const TZ_RE = /^(now|noon|midnight|\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(.*?)\s+(?:to|in|into|->)\s+(.+)$/i;

function parseTz(s: string, now: Date, local: string): CalcResult | null {
  const m = TZ_RE.exec(s);
  if (!m) return null;
  const when = m[1].toLowerCase().replace(/\s+/g, ""), fromRaw = m[2].trim();
  const to = placeZone(m[3]);
  if (!to) return null;
  const from: Zone | null = fromRaw ? placeZone(fromRaw) : { zone: local, label: "local" };
  if (!from) return null;
  let utc: number;
  if (when === "now") utc = now.getTime();
  else {
    const t = /^(\d{1,2})(?::(\d{2}))?(am|pm)?$/.exec(when === "noon" ? "12:00" : when === "midnight" ? "0:00" : when);
    if (!t) return null;
    // A bare "5" is a time only next to a zone ("5 pst in ist"); "5 in tokyo" is not read as one.
    if (!t[2] && !t[3] && !fromRaw) return null;
    let h = Number(t[1]);
    const mi = Number(t[2] ?? 0);
    if (t[3]) { if (h < 1 || h > 12) return null; h = (h % 12) + (t[3] === "pm" ? 12 : 0); }
    if (h > 23 || mi > 59) return null;
    const day = wallIn(now, from.zone);
    const guess = Date.UTC(day.y, day.mo - 1, day.d, h, mi);
    utc = guess - offsetMs(from.zone, new Date(guess));
    utc = guess - offsetMs(from.zone, new Date(utc)); // settle across a daylight-saving change
  }
  const at = new Date(utc);
  const a = wallIn(at, from.zone), b = wallIn(at, to.zone);
  const days = Math.round((Date.UTC(b.y, b.mo - 1, b.d) - Date.UTC(a.y, a.mo - 1, a.d)) / 86_400_000);
  const display = `${clock(b)} ${to.label}${days > 0 ? ", next day" : days < 0 ? ", previous day" : ""}`;
  return { kind: "tz", value: utc, display, copy: display, detail: `${clock(a)} ${from.label} in ${to.label}`, to, from };
}

// ---------------------------------------------------------------- dates

const DAY_MS = 86_400_000;
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const NAMED_DAYS: Record<string, [number, number]> = { christmas: [11, 25], "christmas day": [11, 25], "new year": [0, 1], "new years": [0, 1], "new year's": [0, 1], "new year's day": [0, 1], halloween: [9, 31] };
const DATE_UNITS: Record<string, "d" | "w" | "mo" | "y"> = { d: "d", day: "d", days: "d", w: "w", wk: "w", wks: "w", week: "w", weeks: "w", mo: "mo", mos: "mo", month: "mo", months: "mo", y: "y", yr: "y", yrs: "y", year: "y", years: "y" };

/** A calendar day as a UTC-midnight Date, or null when it does not exist (30 February). */
function day(y: number, m: number, d: number): Date | null {
  const t = new Date(Date.UTC(y, m, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m && t.getUTCDate() === d ? t : null;
}
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
/** A day in the person's own date format, always with its month in words and its year, so what was read can be checked. */
export const formatDay = (d: Date, locale?: string, long = false) => d.toLocaleDateString(locale, { timeZone: "UTC", weekday: long ? "long" : "short", day: "numeric", month: long ? "long" : "short", year: "numeric" });
const plural = (n: number, w: string) => `${formatNumber(Math.abs(n))} ${w}${Math.abs(n) === 1 ? "" : "s"}`;
const relative = (n: number) => (n === 0 ? "today" : n > 0 ? `in ${plural(n, "day")}` : `${plural(n, "day")} ago`);

function addMonths(d: Date, n: number): Date {
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d.getUTCDate(), last)));
}

function monthIndex(word: string): number {
  const w = word.toLowerCase().replace(/\.$/, "");
  return w.length < 3 ? -1 : MONTHS.findIndex((m) => m === w || (w.length <= 4 && m.startsWith(w)));
}

/** "3/4", "03/04/2026" or "3.4.2026": the numbers in the order the person's locale writes them, or the one order that makes a day. */
function numericDay(t: string, locale?: string): { mo: number; d: number; y?: number } | null {
  const m = /^(\d{1,2})([/.-])(\d{1,2})(?:\2(\d{4}))?$/.exec(t);
  // "3.4" and "3-4" are a number and a sum; only a slash makes a day of two numbers.
  if (!m || (!m[4] && m[2] !== "/")) return null;
  const a = Number(m[1]), b = Number(m[3]), dayFirst = a > 12 || (b <= 12 && dateOrder(locale) === "dmy");
  const [d, mo] = dayFirst ? [a, b] : [b, a];
  return mo < 1 || mo > 12 ? null : { mo: mo - 1, d, y: m[4] ? Number(m[4]) : undefined };
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
/** "friday", "next fri", "last monday". "sun" and "sat" are words of their own (an exam, for one), so those two are read only in full. */
const WEEKDAY_RE = /^(?:(this|next|coming|last|past)\s+)?(mon|tues?|wed|thu(?:rs?)?|fri|(?:sun|mon|tues|wednes|thurs|fri|satur)day)$/;

/** The day a weekday's name means, as the rest of the bar reads it (kit quickAdd): "friday" may be today, "next friday" is the first after today, "last friday" the one before. */
function weekday(t: string, today: Date, back: boolean): Date | null {
  const m = WEEKDAY_RE.exec(t);
  if (!m) return null;
  const last = m[1] === "last" || m[1] === "past", from = m[1] === "next" ? 1 : last ? -1 : 0;
  const start = today.getUTCDay() + from, want = WEEKDAYS.findIndex((d) => d.startsWith(m[2].slice(0, 3)));
  const ahead = (want - start + 7) % 7, by = last || (back && !from) ? (ahead ? ahead - 7 : 0) : ahead;
  return new Date(today.getTime() + (from + by) * DAY_MS);
}

/** A day a person names: "2027-01-01", "dec 25", "25 december 2027", "25/12", "christmas", "next friday". Without a year: the next one (or the last, looking back). */
function parseDay(text: string, today: Date, back: boolean, locale?: string): Date | null {
  const t = text.trim().toLowerCase().replace(/^the\s+/, "");
  if (t === "today") return today;
  if (t === "tomorrow") return new Date(today.getTime() + DAY_MS);
  if (t === "yesterday") return new Date(today.getTime() - DAY_MS);
  const week = weekday(t, today, back);
  if (week) return week;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (iso) return day(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  let mo = -1, d = 0, y: number | undefined;
  const named = NAMED_DAYS[t], digits = numericDay(t, locale);
  const a = /^([a-z]+\.?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/.exec(t);
  const b = /^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]+\.?)(?:,?\s+(\d{4}))?$/.exec(t);
  if (named) [mo, d] = named;
  else if (digits) ({ mo, d, y } = digits);
  else if (a) { mo = monthIndex(a[1]); d = Number(a[2]); y = a[3] ? Number(a[3]) : undefined; }
  else if (b) { mo = monthIndex(b[2]); d = Number(b[1]); y = b[3] ? Number(b[3]) : undefined; }
  if (mo < 0) return null;
  if (y !== undefined) return day(y, mo, d);
  // No year: step from this year until the day exists (29 February) and lies on the asked side of today.
  for (let i = 0, yy = today.getUTCFullYear(); i < 9; i++, yy += back ? -1 : 1) {
    const c = day(yy, mo, d);
    if (c && (back ? c.getTime() <= today.getTime() : c.getTime() >= today.getTime())) return c;
  }
  return null;
}

const FEW: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const COUNT = `(\\d{1,5}|${Object.keys(FEW).join("|")})\\s*([a-z]+)`;
/** "3 weeks from today", "10 days before 3 March", "a month after 1 June". */
const AWAY_RE = new RegExp(`^${COUNT}\\s+(from|after|before)\\s+(.+)$`, "i");
/** "in 3 weeks" and "3 weeks ago" are a day only inside a question: on their own they are words of a search. */
const FROM_NOW_RE = new RegExp(`^(?:in\\s+${COUNT}|${COUNT}\\s+(ago|from\\s+now))$`, "i");
const WHAT_DAY_RE = /^(?:what|which)\s+(?:day|date|weekday|day\s+of\s+the\s+week)\s+(?:(is|was|will)(?:\s+it)?(?:\s+be)?\s+(?:on\s+)?(.+?)|(?:does|will)\s+(.+?)\s+(?:fall|land)(?:\s+on)?)$/i;
const BETWEEN_RE = /^(?:how\s+many\s+|number\s+of\s+)?(day|week)s?\s+(?:are\s+(?:there\s+)?)?(?:between\s+(.+?)\s+and|from\s+(.+?)\s+(?:to|until|till))\s+(.+)$/i;
const SPAN_RE = /^(?:(?:how\s+many\s+)?(day|week)s?\s+(?:left\s+|is\s+it\s+|(?:are\s+)?(?:there\s+)?)?|how\s+long\s+(?:is\s+it\s+)?)(until|till|til|to|before|since|after|from)\s+(.+)$/i;

/** `d` moved by `count` units ("3", "a") of `word` ("weeks"), or null when either says nothing. */
function moved(d: Date, count: string, word: string, sign: 1 | -1): Date | null {
  const unit = DATE_UNITS[word.toLowerCase()], n = sign * (FEW[count.toLowerCase()] ?? Number(count));
  if (!unit) return null;
  const to = unit === "d" || unit === "w" ? new Date(d.getTime() + n * (unit === "w" ? 7 : 1) * DAY_MS) : addMonths(d, unit === "mo" ? n : n * 12);
  return Number.isNaN(to.getTime()) ? null : to;
}

function awayDay(s: string, today: Date, locale?: string): Date | null {
  const m = AWAY_RE.exec(s);
  if (!m) return null;
  const before = m[3].toLowerCase() === "before", from = parseDay(m[4], today, false, locale);
  return from && moved(from, m[1], m[2], before ? -1 : 1);
}

/** The two days of "between A and B". A year said for one of them places the other; with none, A is in this year and B comes after it. */
function twoDays(a: string, b: string, today: Date, locale?: string): [Date, Date] | null {
  // "Between Monday and Friday" is the Monday ahead and the Friday after it. Beside a date, which Friday is meant is a guess.
  const [wa, wb] = [a, b].map((t) => weekday(t.trim().toLowerCase(), today, false));
  if (wa || wb) {
    const from = wa ?? (/^(?:today|tomorrow|yesterday)$/i.test(a.trim()) ? parseDay(a, today, false) : null);
    const to = from && wb && !/^(?:last|past)\s/i.test(b.trim()) ? parseDay(b, from, false) : null;
    return from && to ? [from, to] : null;
  }
  // A day that reads the same looking ahead and back is one day, whatever today is.
  const sure = (t: string): Date | null => { const x = parseDay(t, today, false, locale); return x && x.getTime() === parseDay(t, today, true, locale)?.getTime() ? x : null; };
  const sa = sure(a), sb = sure(b);
  const from = sa ?? (sb ? parseDay(a, sb, true, locale) : parseDay(a, new Date(Date.UTC(today.getUTCFullYear(), 0, 1)), false, locale));
  const to = sb ?? (from && parseDay(b, from, false, locale));
  return from && to ? [from, to] : null;
}

/** "75 days", or "10 weeks, 5 days" when weeks were asked for. */
function daysSaid(n: number, unit: string | undefined): string {
  const w = Math.floor(Math.abs(n) / 7), d = Math.abs(n) % 7;
  return unit?.toLowerCase() !== "week" || !w ? plural(n, "day") : d ? `${plural(w, "week")}, ${plural(d, "day")}` : plural(w, "week");
}

function parseDate(s: string, today: Date, locale?: string): CalcResult | null {
  const apart = (d: Date) => Math.round((d.getTime() - today.getTime()) / DAY_MS);
  const dayRow = (d: Date): CalcResult => ({ kind: "date", value: d.getTime(), display: formatDay(d, locale), copy: isoDay(d), detail: `${isoDay(d)} · ${relative(apart(d))}`, days: [d.getTime(), d.getTime()] });
  const math = /^(today|tomorrow|yesterday)\s*((?:[+\-−]\s*\d{1,6}\s*[a-z]+\s*)+)$/i.exec(s);
  if (math) {
    let d: Date | null = parseDay(math[1], today, false);
    for (const term of math[2].matchAll(/([+\-−])\s*(\d{1,6})\s*([a-z]+)/gi)) d = d && moved(d, term[2], term[3], term[1] === "+" ? 1 : -1);
    return d && dayRow(d);
  }
  const what = WHAT_DAY_RE.exec(s);
  if (what) {
    const said = (what[2] ?? what[3]).trim(), now = FROM_NOW_RE.exec(said);
    const d = now ? moved(today, now[1] ?? now[3], now[2] ?? now[4], now[5]?.toLowerCase() === "ago" ? -1 : 1)
      : awayDay(said, today, locale) ?? parseDay(said, today, what[1]?.toLowerCase() === "was", locale);
    if (!d) return null;
    const long = formatDay(d, locale, true);
    return { kind: "date", value: d.getTime(), display: long, copy: long, detail: relative(apart(d)), days: [d.getTime(), d.getTime()] };
  }
  const away = awayDay(s, today, locale);
  if (away) return dayRow(away);
  const between = BETWEEN_RE.exec(s);
  if (between) {
    const two = twoDays(between[2] ?? between[3], between[4], today, locale);
    if (!two) return null;
    const n = Math.abs(Math.round((two[1].getTime() - two[0].getTime()) / DAY_MS)), display = daysSaid(n, between[1]);
    return { kind: "date", value: n, display, copy: display.includes("week") ? display : String(n), detail: `${formatDay(two[0], locale)} to ${formatDay(two[1], locale)}`, days: [Math.min(two[0].getTime(), two[1].getTime()), Math.max(two[0].getTime(), two[1].getTime())] };
  }
  const span = SPAN_RE.exec(s);
  if (span) {
    const back = /^(since|after|from)$/i.test(span[2]);
    const target = parseDay(span[3], today, back, locale);
    if (!target) return null;
    const n = back ? -apart(target) : apart(target), said = daysSaid(n, span[1]);
    const display = n >= 0 ? said : back ? `${said} from now` : `${said} ago`;
    return { kind: "date", value: n, display, copy: said.includes("week") ? said : String(n), detail: `${back ? "since" : "until"} ${formatDay(target, locale)}`, days: [Math.min(today.getTime(), target.getTime()), Math.max(today.getTime(), target.getTime())] };
  }
  return null;
}

// ---------------------------------------------------------------- tips, splits, discounts and percentages

const COIN = "[$€£¥₹]?";
/** An amount, with or without a currency sign in front: "64", "$1,240.50". */
const AMOUNT = `(${COIN})\\s*(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d{1,12}(?:\\.\\d+)?)`;
const PERCENT = "(\\d{1,3}(?:\\.\\d+)?)\\s*%";
/** "3 ways" or "by 3": how many share it, never just a second number. */
const WAYS = "(?:(?=\\S+\\s+\\S)|(?:by|between|among|amongst|into)\\s+)(\\d{1,3}|two|three|four|five|six|seven|eight|nine|ten)(?:\\s+(?:ways?|people|persons|friends|of\\s+us))?";
const SPLIT = `(?:,?\\s+(?:and\\s+)?(?:split|divided|shared)\\s+${WAYS})`;
const share = (body: string) => new RegExp(`^${body}$`, "i");
const TIP_RE = share(`(?:a\\s+)?${PERCENT}\\s+tip\\s+(?:on|of|for)\\s+${AMOUNT}${SPLIT}?`);
const TIP_ON_RE = share(`tip\\s+(?:of\\s+)?${PERCENT}\\s+(?:on|for)\\s+${AMOUNT}${SPLIT}?`);
const WITH_TIP_RE = share(`${AMOUNT}\\s+(?:with|plus)\\s+(?:an?\\s+)?${PERCENT}\\s+tip${SPLIT}?`);
const SPLIT_RE = share(`${AMOUNT}${SPLIT}`);
const SPLIT_FIRST_RE = share(`(?:split|divide|share)\\s+${AMOUNT}\\s+${WAYS}`);
const OFF_RE = share(`${PERCENT}\\s+off\\s+(?:of\\s+)?${AMOUNT}`);
const WITH_OFF_RE = share(`${AMOUNT}\\s+(?:with|at|less)\\s+${PERCENT}\\s+(?:off|discount)`);
const PCT = "(?:%|percent(?:age)?)";
const PART_RES = [share(`what\\s*${PCT}\\s+is\\s+${AMOUNT}\\s+(?:out\\s+)?of\\s+${AMOUNT}`), share(`${AMOUNT}\\s+is\\s+what\\s*${PCT}\\s+of\\s+${AMOUNT}`), share(`${AMOUNT}\\s+as\\s+an?\\s*${PCT}\\s+of\\s+${AMOUNT}`)];
const PART_OF_RE = share(`what\\s*${PCT}\\s+of\\s+${AMOUNT}\\s+is\\s+${AMOUNT}`);
/** One word every share has. Without it nothing below is tried. */
const SHARE_WORD = /\b(?:tip|split|divided?|shared?|off|discount|percent|percentage)\b|%\s+(?:is|of)\b/i;

const toNumber = (t: string) => Number(t.replace(/,/g, ""));
const cents = (v: number) => Math.round((v + Number.EPSILON * v) * 100) / 100;
/** An amount as money is written: two decimals beside a currency sign or when it has any, else none. */
function amount(v: number, coin: string, group = true): string {
  const whole = Number.isInteger(cents(v)), two = !whole || (coin !== "" && coin !== "¥");
  const out = new Intl.NumberFormat("en-US", { useGrouping: group, minimumFractionDigits: two ? 2 : 0, maximumFractionDigits: 2 }).format(cents(v));
  return `${group ? coin : ""}${out}`;
}

function parseShare(s: string): CalcResult | null {
  if (!SHARE_WORD.test(s)) return null;
  const row = (v: number, coin: string, detail: string, after = ""): CalcResult | null =>
    (Number.isFinite(v) ? { kind: "share", value: cents(v), display: `${amount(v, coin)}${after}`, copy: amount(v, coin, false), detail } : null);
  /** Each one's part. Parts that do not add up to the whole say so. */
  const each = (total: number, coin: string, ways: string, of: string): CalcResult | null => {
    const n = FEW[ways.toLowerCase()] ?? Number(ways), one = cents(total / n);
    if (n < 2 || one <= 0) return null;
    const sum = cents(one * n);
    return row(one, coin, `${of} split ${n} ways${sum === cents(total) ? "" : `, ${n} times ${amount(one, coin)} is ${amount(sum, coin)}`}`, " each");
  };
  const near = (c: CalcResult | null, ...qs: string[]): CalcResult | null => c && { ...c, near: qs };
  const tip = TIP_RE.exec(s) ?? TIP_ON_RE.exec(s), withTip = tip ? null : WITH_TIP_RE.exec(s);
  if (tip || withTip) {
    const [p, coin, raw, ways] = tip ? [tip[1], tip[2], tip[3], tip[4]] : [withTip![3], withTip![1], withTip![2], withTip![4]];
    const bill = toNumber(raw), extra = cents(bill * Number(p) / 100), total = bill + extra;
    const n = ways ? FEW[ways.toLowerCase()] ?? Number(ways) : 2, whole = `${coin}${raw} with ${p}% tip`;
    if (ways) return near(each(total, coin, ways, `${amount(total, coin)} with the tip,`), ...[n - 1, n + 1, n + 2].filter((w) => w > 1).map((w) => `${whole} split ${w} ways`), whole);
    const others = [10, 15, 18, 20, 25].filter((x) => x !== Number(p));
    return tip ? near(row(extra, coin, `${p}% tip on ${amount(bill, coin)}, ${amount(total, coin)} in all`), whole, ...others.map((x) => `${x}% tip on ${coin}${raw}`), `${whole} split 2 ways`)
      : near(row(total, coin, `${amount(bill, coin)} and a tip of ${amount(extra, coin)}`), ...[2, 3, 4].map((w) => `${whole} split ${w} ways`), ...others.map((x) => `${coin}${raw} with ${x}% tip`));
  }
  const split = SPLIT_RE.exec(s) ?? SPLIT_FIRST_RE.exec(s);
  if (split) {
    const n = FEW[split[3].toLowerCase()] ?? Number(split[3]);
    return near(each(toNumber(split[2]), split[1], split[3], amount(toNumber(split[2]), split[1])), ...[n - 1, n + 1, n + 2, n + 3].filter((w) => w > 1).map((w) => `${split[1]}${split[2]} split ${w} ways`));
  }
  const off = OFF_RE.exec(s), withOff = off ? null : WITH_OFF_RE.exec(s);
  if (off || withOff) {
    const [p, coin, raw] = off ? [off[1], off[2], off[3]] : [withOff![3], withOff![1], withOff![2]];
    const full = toNumber(raw), saved = full * Number(p) / 100;
    return Number(p) > 100 ? null : near(row(full - saved, coin, `${p}% off ${amount(full, coin)} saves ${amount(saved, coin)}`), ...[10, 20, 25, 30, 50].filter((x) => x !== Number(p)).map((x) => `${x}% off ${coin}${raw}`));
  }
  const ofWhole = PART_OF_RE.exec(s), part = ofWhole ? [ofWhole[0], ofWhole[3], ofWhole[4], ofWhole[1], ofWhole[2]] : PART_RES.map((re) => re.exec(s)).find(Boolean);
  if (!part) return null;
  const a = toNumber(part[2]), b = toNumber(part[4]), pct = cents((a / b) * 100);
  if (!Number.isFinite(pct)) return null;
  return { kind: "share", value: pct, display: `${formatNumber(pct)}%`, copy: `${formatNumber(pct, false)}%`, detail: `${part[1]}${formatNumber(a)} of ${part[3]}${formatNumber(b)}` };
}

// ---------------------------------------------------------------- lengths of time

const LONG = "(?:\\d{1,5}(?:\\.\\d{1,3})?\\s*(?:hours?|hrs?|h|minutes?|mins?|min|m|seconds?|secs?|s)(?![a-z])\\s*(?:and\\s+)?)+";
const SUM_RE = new RegExp(`^(${LONG})((?:(?:\\+|-|−|plus|minus)\\s*${LONG})+)$`, "i");
const TIME = "(\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)|\\d{1,2}:\\d{2}|noon|midnight)";
const CLOCK_SUM_RE = new RegExp(`^${TIME}\\s*((?:(?:\\+|-|−|plus|minus)\\s*${LONG})+)$`, "i");
/** Two bare times are read only with a colon in both; "9am to 5pm" needs "from", "between" or "how long" in front. */
const FROM_TO_RE = new RegExp(`^(?:(?:how\\s+long\\s+(?:is\\s+it\\s+)?|how\\s+many\\s+hours\\s+(?:is\\s+it\\s+|are\\s+(?:there\\s+)?)?|hours\\s+|time\\s+)?(from|between)\\s+)?${TIME}\\s*(?:to|until|till|and|-|–|—)\\s*${TIME}$`, "i");
/** What every one of them has: a clock time, or a number with a unit of time. */
const SPAN_HINT = /\d\s*(?::\d\d|[ap]m\b|h|m|s)|\bnoon\b/i;
const DAY_S = 86_400;

/** "2h 45m" in seconds. */
function secondsIn(text: string): number {
  let out = 0;
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*([hms])/gi)) out += Number(m[1]) * (m[2].toLowerCase() === "h" ? 3600 : m[2].toLowerCase() === "m" ? 60 : 1);
  return Math.round(out * 1000) / 1000; // 1.1 hours is 3,960 seconds, without the float's noise
}
const sumOf = (terms: string): number => [...terms.matchAll(new RegExp(`(\\+|-|−|plus|minus)\\s*(${LONG})`, "gi"))].reduce((n, m) => n + (/^(?:\+|plus)$/i.test(m[1]) ? 1 : -1) * secondsIn(m[2]), 0);
/** "4h 15m", "45m", "1h 0m 20s" without the empty parts. */
export function longSaid(seconds: number): string {
  const t = Math.abs(Math.round(seconds)), parts = [[Math.floor(t / 3600), "h"], [Math.floor(t / 60) % 60, "m"], [t % 60, "s"]].filter(([n]) => n).map(([n, u]) => `${n}${u}`);
  return `${seconds < 0 && t ? "-" : ""}${parts.join(" ") || "0m"}`;
}
const hoursSaid = (seconds: number) => { const h = cents(seconds / 3600); return `${formatNumber(h)} ${Math.abs(h) === 1 ? "hour" : "hours"}`; };

/** A clock time in seconds from midnight. `half`: said with am or pm (or in words); `sure`: only one time of day fits it. */
function clockOf(text: string): { at: number; half: boolean; sure: boolean } | null {
  const t = text.toLowerCase().replace(/\s+/g, "");
  if (t === "noon" || t === "midnight") return { at: t === "noon" ? DAY_S / 2 : 0, half: true, sure: true };
  const m = /^(\d{1,2})(?::(\d{2}))?(am|pm)?$/.exec(t);
  if (!m) return null;
  let h = Number(m[1]);
  const mi = Number(m[2] ?? 0);
  if (mi > 59 || h > 23 || (m[3] && (h < 1 || h > 12))) return null;
  const sure = !!m[3] || h > 12 || /^0/.test(t);
  if (m[3]) h = (h % 12) + (m[3] === "pm" ? 12 : 0);
  return { at: h * 3600 + mi * 60, half: !!m[3], sure };
}

function parseSpan(s: string): CalcResult | null {
  if (!SPAN_HINT.test(s)) return null;
  const row = (seconds: number, detail: string): CalcResult => ({ kind: "span", value: seconds, display: longSaid(seconds), copy: longSaid(seconds), detail });
  const sum = SUM_RE.exec(s);
  // "5 m + 3 m" may be metres: an hour, a second or a "min" has to say that it is time.
  if (sum) { const t = secondsIn(sum[1]) + sumOf(sum[2]); return /\d\s*(?:h|s|min)/i.test(s) ? row(t, `${s} · ${hoursSaid(t)}`) : null; }
  const later = CLOCK_SUM_RE.exec(s);
  if (later) {
    const from = clockOf(later[1]), by = sumOf(later[2]);
    if (!from || by % 60) return null;
    const t = from.at + by, days = Math.floor(t / DAY_S), at = t - days * DAY_S, h = Math.floor(at / 3600), mi = String(Math.floor(at / 60) % 60).padStart(2, "0");
    const display = from.half ? `${h % 12 || 12}:${mi} ${h < 12 ? "AM" : "PM"}` : `${h}:${mi}`;
    const which = days === 0 ? "" : days === 1 ? ", the next day" : days === -1 ? ", the day before" : `, ${plural(days, "day")} ${days > 0 ? "later" : "earlier"}`;
    return { kind: "span", value: t, display: `${display}${which}`, copy: display, detail: s };
  }
  const two = FROM_TO_RE.exec(s);
  if (!two) return null;
  const [word, a, b] = [two[1], two[2], two[3]];
  if (!word && !(a.includes(":") && b.includes(":"))) return null;
  const from = clockOf(a), to = clockOf(b);
  // "9:40 to 5:15" is a morning and an afternoon to some and a night to others, so it gets no answer.
  if (!from || !to || from.at === to.at || (from.half !== to.half && !(from.sure && to.sure)) || (to.at < from.at && !(from.sure || to.sure))) return null;
  const t = to.at - from.at + (to.at < from.at ? DAY_S : 0);
  return row(t, `${a} to ${b}${to.at < from.at && to.at > 0 ? " the next day" : ""} · ${hoursSaid(t)}`);
}

// ---------------------------------------------------------------- the row

export interface CalcOptions {
  /** The moment "now" and "today" mean (tests pin it). */
  now?: Date;
  /** The person's own time zone (IANA); the device's when left out. */
  zone?: string;
  /** The answer before this one, which "ans" and a sum that starts with its sign go on from. */
  before?: number;
  /** Whose date format to read and write (a locale tag); the device's when left out. */
  locale?: string;
}

/** What a question about a day starts with. Anything else is never read as one, so a search costs one test. */
const DATE_START = /^(?:today|tomorrow|yesterday|how many|how long|number of|days?|weeks?|(?:what|which) (?:day|date|weekday)|\d|(?:an?|one|two|three|four|five|six|seven|eight|nine|ten) (?:day|week|month|year)s?)\b/i;

/** The question around what can be worked out: "what's 15% of 240?", "convert 5 km to miles", "what time is it in Tokyo". */
function plainAsk(s: string): string {
  const t = s.replace(/\s*[?=]+$/, "");
  const clock = /^(?:what(?:['’]?s|\s+is)\s+the\s+(?:current\s+)?time|what\s+time\s+is\s+it|(?:the\s+|current\s+)?time)(?:\s+(?:right\s+)?now)?\s+(?:in|at)\s+(.+)$/i.exec(t) ?? /^(.+?)\s+time(?:\s+(?:right\s+)?now)?$/i.exec(t);
  if (clock && placeZone(clock[1])) return `now in ${clock[1]}`;
  // "15 percent of 80" is "15% of 80".
  return t.replace(/(\d)\s*per\s?cent(?=\s+\S)/gi, "$1%").replace(/^(?:what(?:['’]?s|\s+is)|how\s+much\s+is|calculate|convert)\s+/i, "");
}

/** "ans * 2", or "* 2" and "+ 18%" alone, go on from the answer before. "-5" is a number of its own, and "/" is a folder. */
function goesOn(s: string, before: number | undefined): string {
  if (before === undefined || s.length > 120) return s;
  const n = before < 0 ? `(${formatNumber(before, false)})` : formatNumber(before, false);
  if (/^[+*×÷^]\s*[\d(.]/.test(s)) return `${n} ${s}`;
  return /\bans\b/i.test(s) && /[-+*/×÷^%−]|\b(?:in|to|sqrt|of)\b/i.test(s) ? s.replace(/\bans\b/gi, n) : s;
}

const DIGIT_ZERO = [0x0660, 0x06f0, 0x0966, 0x09e6, 0x0c66, 0xff10];
/** The characters of a sum as a keyboard elsewhere writes them: full-width and Arabic or Indian digits, and a comma for the decimal point ("2,5"). */
function plainDigits(q: string): string {
  const s = q.replace(/[٠-٩۰-۹०-९০-৯౦-౯０-９]/g, (c) => { const n = c.charCodeAt(0); return String(n - (DIGIT_ZERO.filter((z) => z <= n).pop() ?? n)); })
    .replace(/[（）＋－＊／＝％．，]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  // "1,420" is a thousand and more, so only a comma that cannot group thousands is a decimal point.
  return s.includes(",") ? s.replace(/(?<![\d.,])(\d{1,3}(?:\.\d{3})+|\d+),(\d{1,2}|\d{4,})(?![\d.,])/g, (_, a: string, b: string) => `${a.replace(/\./g, "")}.${b}`) : s;
}

const SAID: readonly [RegExp, string][] = [
  [/(?<=[\d)%]\s+)plus(?=\s+[\d(.])/gi, "+"], [/(?<=[\d)%]\s+)minus(?=\s+[\d(.])/gi, "-"], [/(?<=[\d)%]\s+)(?:times|multiplied\s+by)(?=\s+[\d(.])/gi, "*"],
  [/(?<=[\d)%]\s+)divided\s+by(?=\s+[\d(.])/gi, "/"], [/(?<=[\d)]\s+)to\s+the\s+power\s+of(?=\s+[\d(.])/gi, "^"], [/(?<=[\d)])\s+squared\b/gi, "^2"], [/(?<=[\d)])\s+cubed\b/gi, "^3"],
  [/^(?:the\s+)?square\s+root\s+of\s+(?=[\d(.])/i, "sqrt "], [/^half\s+of\s+(?=[\d(.])/i, "50% of "], [/^(?:a\s+)?third\s+of\s+(?=[\d(.])/i, "1/3 of "], [/^(?:a\s+)?quarter\s+of\s+(?=[\d(.])/i, "25% of "],
];
const COINS = /[$€£¥₹]/g;
/** A date or a phone number: numbers with dashes or slashes that nobody means as a sum. */
const NOT_A_SUM = /^(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}([/-])\d{1,2}\1\d{4}|\d{4}\/\d{1,2}\/\d{1,2}|\+?(?=(?:\D*\d){10,15}$)\d{1,4}(?:-\d{2,4}){2,3})$/;

/** Arithmetic as people type it: "6 x 7", "12 plus 5", "20% of $150". `s` is what the person reads back beside the answer. */
function parseSum(s: string): CalcResult | null {
  if (!/\d|\bpi\b|π/i.test(s) || NOT_A_SUM.test(s)) return null;
  let sum = s.replace(/(?<=[\d)%]\s*)[–—](?=\s*[\d(.$€£¥₹])/g, "-").replace(/(?<=(?:[1-9]|\d\d|\.\d|[)%]|\d\s)\s*)x(?=\s*[\d(.$€£¥₹])/gi, "*");
  const coins = sum.match(COINS) ?? [];
  let coin = coins[0] ?? "";
  if (coin) {
    // One currency, only in front of numbers. Money by money is how many times ("$1200 / $300"); money times money is nothing.
    if (new Set(coins).size > 1 || /[$€£¥₹](?!\s*[\d.])/.test(sum)) return null;
    if (/^[$€£¥₹]\s*[\d.,]+\s*[/÷]\s*[$€£¥₹]\s*[\d.,]+$/.test(sum)) coin = "";
    else if (/[/÷^]\s*[$€£¥₹]/.test(sum) || sum.split(/[-+−]/).some((term) => (term.match(COINS)?.length ?? 0) > 1)) return null;
    sum = sum.replace(/[$€£¥₹]\s*/g, "");
  }
  for (const [re, by] of SAID) sum = sum.replace(re, by);
  if (!looksLikeMath(sum)) return null;
  const v = evaluate(sum);
  if (v === null) return null;
  return coin ? { kind: "math", value: v, display: amount(v, coin), copy: amount(v, coin, false), detail: s }
    : { kind: "math", value: v, display: formatNumber(v), copy: formatNumber(v, false), detail: s };
}

/** The palette's calculator row for `q`, or null when `q` is not a calculation, a conversion, a time or a date. */
export function calculate(q: string, opts: CalcOptions = {}): CalcResult | null {
  if (q.length > 300) return null;
  const s = plainAsk(goesOn(plainDigits(q.trim()).replace(/^=\s*/, ""), opts.before));
  if (!s || s.length > 200) return null;
  const base = parseBase(s);
  if (base) return base;
  if (DATE_START.test(s) || /^(?:now|noon|midnight|\d)/i.test(s)) {
    const now = opts.now ?? new Date();
    const zone = (opts.zone && canonicalZone(opts.zone)) || localZone();
    const w = wallIn(now, zone);
    const when = parseDate(s, new Date(Date.UTC(w.y, w.mo - 1, w.d)), opts.locale) ?? parseTz(s, now, zone);
    if (when) return when;
  }
  // "12 divided by 5" is a sum; "64 divided by 4 people" shares it out.
  const said = /^[\d\s().,]+divided\s+by[\d\s().,]+$/i.test(s) ? parseSum(s) : null;
  return said ?? parseShare(s) ?? parseSpan(s) ?? parseConversion(s) ?? parseSum(s);
}
