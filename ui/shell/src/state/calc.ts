// Inline calculator and unit converter for the palette (P3). Pure: no DOM, no eval.
// Math: + - * / × ÷ ^ ** mod, parentheses, percentages ("15%", "20% of 150", "1420 + 18%"), a few functions and
// constants. Units: "5 km to mi", "10kg in lb", "72 f to c", "512 mb to gib", "90 min to h"; a bare "5 km" converts
// to the usual counterpart. Number bases: "0xff", "0b101010", "255 in hex", "0xff to dec". Time zones (Intl only):
// "3pm pst in ist", "14:30 utc to tokyo", "now in london". Dates: "today + 45d", "days until dec 25".

export interface CalcResult {
  kind: "math" | "unit" | "base" | "tz" | "date";
  value: number;
  /** What the palette shows ("= 558.53", "3.107 mi"). */
  display: string;
  /** What Enter copies (no grouping separators, unit included for conversions). */
  copy: string;
  /** Second line: the expression as Mini read it. */
  detail: string;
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
    const c = src[i]!;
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
      if (t.v in CONSTS) return { v: CONSTS[t.v]!, pct: false };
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
  if (!toks || !toks.length) return null;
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

type Dim = "length" | "mass" | "data" | "time" | "temp";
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
def("mass", 0.001, "mg", "milligram", "milligrams");
def("mass", 1, "g", "gram", "grams");
def("mass", 1000, "kg", "kilo", "kilos", "kilogram", "kilograms", "kgs");
def("mass", 28.349523125, "oz", "ounce", "ounces");
def("mass", 453.59237, "lb", "lbs", "pound", "pounds");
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
def("temp", 0, "°C", "c", "celsius", "°c", "degc");
def("temp", 0, "°F", "f", "fahrenheit", "°f", "degf");
def("temp", 0, "K", "k", "kelvin");

/** The usual counterpart when no target is typed ("5 km"). */
const DEFAULT_TO: Record<string, string> = { km: "mi", mi: "km", m: "ft", ft: "m", cm: "in", in: "cm", kg: "lb", lb: "kg", g: "oz", oz: "g", "°C": "°F", "°F": "°C", K: "°C", MB: "MiB", GB: "GiB", GiB: "GB", MiB: "MB", ms: "s", s: "ms", min: "h", h: "min" };

export const unitOf = (name: string): Unit | undefined => U[name.toLowerCase()];

function toCelsius(v: number, u: string) { return u === "°F" ? (v - 32) * 5 / 9 : u === "K" ? v - 273.15 : v; }
function fromCelsius(c: number, u: string) { return u === "°F" ? c * 9 / 5 + 32 : u === "K" ? c + 273.15 : c; }

/** Convert `v` from one unit to another of the same dimension; null when they do not match. */
export function convert(v: number, from: string, to: string): number | null {
  const a = unitOf(from), b = unitOf(to);
  if (!a || !b || a.dim !== b.dim) return null;
  if (a.dim === "temp") return fromCelsius(toCelsius(v, a.label), b.label);
  return (v * a.f) / b.f;
}

const UNIT_RE = /^(.*?)\s*([a-zµ°]+)(?:\s+(?:to|in|as|into|->|=)\s+([a-zµ°]+))?\s*$/i;

function parseConversion(q: string): CalcResult | null {
  const m = UNIT_RE.exec(q.trim());
  if (!m) return null;
  const [, numPart = "", fromRaw = "", toRaw] = m;
  if (!numPart.trim()) return null;
  const from = unitOf(fromRaw);
  if (!from) return null;
  const toLabel = toRaw ? unitOf(toRaw)?.label : DEFAULT_TO[from.label];
  if (!toLabel) return null;
  const n = evaluate(numPart);
  if (n === null) return null;
  const out = convert(n, from.label, toLabel);
  if (out === null) return null;
  const sp = (l: string) => (l.startsWith("°") ? l : ` ${l}`);
  return {
    kind: "unit", value: out,
    display: `${formatNumber(out)}${sp(toLabel)}`,
    copy: `${formatNumber(out, false)}${sp(toLabel)}`,
    detail: `${formatNumber(n)}${sp(from.label)} in ${toLabel}`,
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
    const expr = m[1]!.trim();
    const radix = RADIX[m[2]!.toLowerCase()]!;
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

const TZ_ABBR: Record<string, string> = {
  utc: "UTC", gmt: "UTC",
  est: "America/New_York", edt: "America/New_York", et: "America/New_York",
  cst: "America/Chicago", cdt: "America/Chicago", ct: "America/Chicago",
  mst: "America/Denver", mdt: "America/Denver", mt: "America/Denver",
  pst: "America/Los_Angeles", pdt: "America/Los_Angeles", pt: "America/Los_Angeles",
  ist: "Asia/Kolkata", cet: "Europe/Berlin", cest: "Europe/Berlin", bst: "Europe/London",
  jst: "Asia/Tokyo", kst: "Asia/Seoul", hkt: "Asia/Hong_Kong", sgt: "Asia/Singapore",
  aest: "Australia/Sydney", aedt: "Australia/Sydney",
};
const TZ_CITY: Record<string, string> = {
  london: "Europe/London", paris: "Europe/Paris", berlin: "Europe/Berlin", amsterdam: "Europe/Amsterdam", madrid: "Europe/Madrid",
  rome: "Europe/Rome", zurich: "Europe/Zurich", moscow: "Europe/Moscow", dubai: "Asia/Dubai",
  india: "Asia/Kolkata", mumbai: "Asia/Kolkata", delhi: "Asia/Kolkata", "new delhi": "Asia/Kolkata", bangalore: "Asia/Kolkata",
  bengaluru: "Asia/Kolkata", chennai: "Asia/Kolkata", kolkata: "Asia/Kolkata",
  singapore: "Asia/Singapore", "hong kong": "Asia/Hong_Kong", shanghai: "Asia/Shanghai", beijing: "Asia/Shanghai",
  tokyo: "Asia/Tokyo", seoul: "Asia/Seoul", sydney: "Australia/Sydney", melbourne: "Australia/Melbourne", auckland: "Pacific/Auckland",
  "new york": "America/New_York", nyc: "America/New_York", toronto: "America/Toronto", chicago: "America/Chicago", denver: "America/Denver",
  "los angeles": "America/Los_Angeles", la: "America/Los_Angeles", "san francisco": "America/Los_Angeles", sf: "America/Los_Angeles",
  seattle: "America/Los_Angeles", "sao paulo": "America/Sao_Paulo",
};

interface Zone { zone: string; label: string }
const titleCase = (s: string) => s.replace(/(^|[\s_-])([a-z])/g, (_m, a: string, b: string) => `${a}${b.toUpperCase()}`);
const canonicalZone = (z: string): string | null => { try { return new Intl.DateTimeFormat("en-US", { timeZone: z }).resolvedOptions().timeZone; } catch { return null; } };
let ianaByCity: Map<string, string> | undefined;
function cityZone(key: string): string | undefined {
  if (!ianaByCity) {
    ianaByCity = new Map();
    const list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
    for (const z of list) { const city = z.split("/").pop()!.replace(/_/g, " ").toLowerCase(); if (!ianaByCity.has(city)) ianaByCity.set(city, z); }
  }
  return ianaByCity.get(key);
}

/** A zone from what a person types: an abbreviation ("pst"), a city ("tokyo") or an IANA name ("Europe/Paris"). */
export function resolveZone(name: string): Zone | null {
  const key = name.trim().toLowerCase().replace(/\s+/g, " ");
  if (!key || key.length > 40) return null;
  if (TZ_ABBR[key]) return { zone: TZ_ABBR[key]!, label: key.toUpperCase() };
  if (TZ_CITY[key]) return { zone: TZ_CITY[key]!, label: key.length <= 3 ? key.toUpperCase() : titleCase(key) };
  if (key.includes("/")) { const z = canonicalZone(name.trim().replace(/\s+/g, "_")); return z ? { zone: z, label: z.split("/").pop()!.replace(/_/g, " ") } : null; }
  if (!/^[a-z][a-z .'-]+$/.test(key)) return null;
  const z = cityZone(key);
  return z ? { zone: z, label: titleCase(key) } : null;
}

interface Wall { y: number; mo: number; d: number; h: number; mi: number; s: number }
function wallIn(date: Date, zone: string): Wall {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(date);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { y: n("year"), mo: n("month"), d: n("day"), h: n("hour") % 24, mi: n("minute"), s: n("second") };
}
const offsetMs = (zone: string, date: Date) => { const w = wallIn(date, zone); return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - Math.floor(date.getTime() / 1000) * 1000; };
const clock = (w: Wall) => `${w.h % 12 || 12}:${String(w.mi).padStart(2, "0")} ${w.h < 12 ? "AM" : "PM"}`;
const localZone = () => { try { return new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };

const TZ_RE = /^(now|noon|midnight|\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(.*?)\s+(?:to|in|into|->)\s+(.+)$/i;

function parseTz(s: string, now: Date, local: string): CalcResult | null {
  const m = TZ_RE.exec(s);
  if (!m) return null;
  const when = m[1]!.toLowerCase().replace(/\s+/g, ""), fromRaw = m[2]!.trim();
  const to = resolveZone(m[3]!);
  if (!to) return null;
  const from: Zone | null = fromRaw ? resolveZone(fromRaw) : { zone: local, label: "local" };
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
  return { kind: "tz", value: utc, display, copy: display, detail: `${clock(a)} ${from.label} in ${to.label}` };
}

// ---------------------------------------------------------------- dates

const DAY_MS = 86_400_000;
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const NAMED_DAYS: Record<string, [number, number]> = { christmas: [11, 25], "christmas day": [11, 25], "new year": [0, 1], "new years": [0, 1], "new year's": [0, 1], "new year's day": [0, 1], halloween: [9, 31] };
const DATE_UNITS: Record<string, "d" | "w" | "mo" | "y"> = { d: "d", day: "d", days: "d", w: "w", wk: "w", wks: "w", week: "w", weeks: "w", mo: "mo", mos: "mo", month: "mo", months: "mo", y: "y", yr: "y", yrs: "y", year: "y", years: "y" };

/** A calendar day as a UTC-midnight Date, or null when it does not exist (30 February). */
function day(y: number, m: number, d: number): Date | null {
  const t = new Date(Date.UTC(y, m, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m && t.getUTCDate() === d ? t : null;
}
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const formatDay = (d: Date) => `${WEEKDAYS[d.getUTCDay()]}, ${titleCase(MONTHS[d.getUTCMonth()]!.slice(0, 3))} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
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

/** A day a person names: "2027-01-01", "dec 25", "25 december 2027", "christmas". Without a year: the next one (or the last, looking back). */
function parseDay(text: string, today: Date, back: boolean): Date | null {
  const t = text.trim().toLowerCase().replace(/^the\s+/, "");
  if (t === "today") return today;
  if (t === "tomorrow") return new Date(today.getTime() + DAY_MS);
  if (t === "yesterday") return new Date(today.getTime() - DAY_MS);
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (iso) return day(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  let mo = -1, d = 0, y: number | undefined;
  const named = NAMED_DAYS[t];
  const a = /^([a-z]+\.?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/.exec(t);
  const b = /^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]+\.?)(?:,?\s+(\d{4}))?$/.exec(t);
  if (named) [mo, d] = named;
  else if (a) { mo = monthIndex(a[1]!); d = Number(a[2]); y = a[3] ? Number(a[3]) : undefined; }
  else if (b) { mo = monthIndex(b[2]!); d = Number(b[1]); y = b[3] ? Number(b[3]) : undefined; }
  if (mo < 0) return null;
  if (y !== undefined) return day(y, mo, d);
  // No year: step from this year until the day exists (29 February) and lies on the asked side of today.
  for (let i = 0, yy = today.getUTCFullYear(); i < 9; i++, yy += back ? -1 : 1) {
    const c = day(yy, mo, d);
    if (c && (back ? c.getTime() <= today.getTime() : c.getTime() >= today.getTime())) return c;
  }
  return null;
}

function parseDate(s: string, today: Date): CalcResult | null {
  const math = /^(today|tomorrow|yesterday)\s*((?:[+\-−]\s*\d{1,6}\s*[a-z]+\s*)+)$/i.exec(s);
  if (math) {
    let d = parseDay(math[1]!, today, false)!;
    for (const term of math[2]!.matchAll(/([+\-−])\s*(\d{1,6})\s*([a-z]+)/gi)) {
      const unit = DATE_UNITS[term[3]!.toLowerCase()];
      if (!unit) return null;
      const n = Number(term[2]) * (term[1] === "+" ? 1 : -1);
      d = unit === "d" ? new Date(d.getTime() + n * DAY_MS) : unit === "w" ? new Date(d.getTime() + n * 7 * DAY_MS) : addMonths(d, unit === "mo" ? n : n * 12);
    }
    if (Number.isNaN(d.getTime())) return null;
    const diff = Math.round((d.getTime() - today.getTime()) / DAY_MS);
    return { kind: "date", value: d.getTime(), display: formatDay(d), copy: isoDay(d), detail: `${isoDay(d)} · ${relative(diff)}` };
  }
  const span = /^(?:how many\s+)?days?\s+(until|till|til|to|before|since|after|from)\s+(.+)$/i.exec(s);
  if (span) {
    const back = /^(since|after|from)$/i.test(span[1]!);
    const target = parseDay(span[2]!, today, back);
    if (!target) return null;
    const n = Math.round((back ? today.getTime() - target.getTime() : target.getTime() - today.getTime()) / DAY_MS);
    const display = n >= 0 ? plural(n, "day") : back ? `${plural(n, "day")} from now` : `${plural(n, "day")} ago`;
    return { kind: "date", value: n, display, copy: String(n), detail: `${back ? "since" : "until"} ${formatDay(target)}` };
  }
  return null;
}

// ---------------------------------------------------------------- the row

export interface CalcOptions {
  /** The moment "now" and "today" mean (tests pin it). */
  now?: Date;
  /** The person's own time zone (IANA); the device's when left out. */
  zone?: string;
}

/** The question around what can be worked out: "what's 15% of 240?", "convert 5 km to miles", "what time is it in Tokyo". */
function plainAsk(s: string): string {
  const t = s.replace(/\s*[?=]+$/, "");
  const clock = /^(?:what(?:['’]?s|\s+is)\s+the\s+(?:current\s+)?time|what\s+time\s+is\s+it|(?:the\s+|current\s+)?time)(?:\s+(?:right\s+)?now)?\s+(?:in|at)\s+(.+)$/i.exec(t) ?? /^(.+?)\s+time(?:\s+(?:right\s+)?now)?$/i.exec(t);
  if (clock && resolveZone(clock[1]!)) return `now in ${clock[1]}`;
  return t.replace(/^(?:what(?:['’]?s|\s+is)|how\s+much\s+is|calculate|convert)\s+/i, "");
}

/** The palette's calculator row for `q`, or null when `q` is not a calculation, a conversion, a time or a date. */
export function calculate(q: string, opts: CalcOptions = {}): CalcResult | null {
  const s = plainAsk(q.trim().replace(/^=\s*/, ""));
  if (!s || s.length > 200) return null;
  const base = parseBase(s);
  if (base) return base;
  if (/^(today|tomorrow|yesterday|how many|days?)\b/i.test(s) || /^(now|noon|midnight|\d)/i.test(s)) {
    const now = opts.now ?? new Date();
    const zone = (opts.zone && canonicalZone(opts.zone)) || localZone();
    const w = wallIn(now, zone);
    const when = parseDate(s, new Date(Date.UTC(w.y, w.mo - 1, w.d))) ?? parseTz(s, now, zone);
    if (when) return when;
  }
  const unit = parseConversion(s);
  if (unit) return unit;
  if (!looksLikeMath(s)) return null;
  const v = evaluate(s);
  if (v === null) return null;
  return { kind: "math", value: v, display: formatNumber(v), copy: formatNumber(v, false), detail: s };
}
