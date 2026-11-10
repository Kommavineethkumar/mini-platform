// Inline calculator and unit converter for the palette (P3). Pure: no DOM, no eval.
// Math: + - * / × ÷ ^ ** mod, parentheses, percentages ("15%", "20% of 150", "1420 + 18%"), a few functions and
// constants. Units: "5 km to mi", "10kg in lb", "72 f to c", "512 mb to gib", "90 min to h"; a bare "5 km" converts
// to the usual counterpart.

export interface CalcResult {
  kind: "math" | "unit";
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
  const r = Number(v.toPrecision(10));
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

/** The palette's calculator row for `q`, or null when `q` is neither a calculation nor a conversion. */
export function calculate(q: string): CalcResult | null {
  const s = q.trim().replace(/^=\s*/, "");
  if (!s || s.length > 200) return null;
  const unit = parseConversion(s);
  if (unit) return unit;
  if (!looksLikeMath(s)) return null;
  const v = evaluate(s);
  if (v === null) return null;
  return { kind: "math", value: v, display: formatNumber(v), copy: formatNumber(v, false), detail: s };
}
