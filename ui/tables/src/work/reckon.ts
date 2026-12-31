// Working a column out, row by row. A cell that is empty, or holds no number where one is needed, gives nothing: never 0 and never
// NaN. A result is rounded once, to the digits the work names, so what is read, what is added up later, what a CSV file keeps and what
// Excel works out from the same formula (formula.ts) are one figure. Pure.
import { weekdayOf } from "../ask/show";
import type { Column, Look, Term, Test, Work } from "../types";
import { fixed } from "../file/formats";
import { isCol, plainNumber, usesOf } from "./terms";

const DAY = 86_400_000;
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** The cells it is worked out from. Rows and columns by any numbers, as long as `Work` uses the same. */
export interface Cells { column(col: number): Column | undefined; key(row: number, col: number): number | null; text(row: number, col: number): string }

/** `n` to `d` digits, halves away from zero as Excel's ROUND does: 1.005 is 1.01 there, though a computer keeps a hair less. */
export function round(n: number, d: number): number {
  const scale = 10 ** d, big = Math.abs(n) * scale;
  if (!(big < 1e15)) return n;
  const near = Math.abs(big - Math.floor(big) - 0.5) < 1e-3 || big > 1e11, whole = Math.round(near ? Number(big.toPrecision(15)) : big);
  return whole ? (n < 0 ? -whole : whole) / scale : 0;
}

// ---------------------------------------------------------------------------------------------- what the results look like

const CURRENCY = /\p{Sc}|\b[A-Z]{3}\b|^\s?(kr|zł|Rs\.?|lei|Ft|Kč)\s?$/u;
interface Unit { prefix: string; suffix: string; percent: boolean; money: boolean; decimals: number; usual: number; whole: boolean }
const BARE: Unit = { prefix: "", suffix: "", percent: false, money: false, decimals: 0, usual: 0, whole: true };
const unitOf = (t: Term, from: Cells): Unit => {
  if (!isCol(t)) return { ...BARE, percent: !!t.percent, whole: Number.isInteger(t.n) && !t.percent, decimals: String(t.n).split(".")[1]?.length ?? 0 };
  const l = from.column(t.col)?.look;
  return l ? { prefix: l.percent ? "" : l.prefix, suffix: l.percent ? "" : l.suffix, percent: l.percent, money: !l.percent && (!!l.prefix.trim() || CURRENCY.test(l.suffix)), decimals: l.decimals, usual: l.usual ?? 0, whole: !l.decimals && !l.percent } : BARE;
};
const bare = (u: Unit): boolean => !u.prefix && !u.suffix && !u.percent;
const alike = (a: Unit, b: Unit): boolean => a.prefix.trim() === b.prefix.trim() && a.suffix.trim() === b.suffix.trim() && a.percent === b.percent;

/** The unit a result has: price times pieces is money, money divided by money is a plain number. */
function resultUnit(op: Extract<Work, { do: "math" }>["op"], a: Unit, b: Unit): Unit {
  const plain = { ...a, prefix: "", suffix: "", percent: false, money: false };
  if (op === "plus" || op === "minus") {
    if (a.percent !== b.percent) return a.percent ? (op === "plus" ? b : bare(b) ? plain : b) : a;
    return alike(a, b) || bare(b) ? a : bare(a) ? b : plain;
  }
  if (op === "by") return b.percent && !a.percent ? a : a.percent && !b.percent ? a : alike(a, b) ? plain : a.money || bare(b) ? a : plain;
  if (a.percent && b.percent) return a;
  if (a.percent) return b;
  if (b.percent) return a;
  return a.money && b.money ? plain : a.money ? a : b.money ? b : bare(b) ? a : bare(a) ? b : plain;
}

/** How the results of a work are written. */
export interface Shape {
  kind: Column["kind"];
  adds: boolean;
  look: Look;
  /** The number format that writes them so in a workbook. */
  code: string;
}
const TEXT: Shape = { kind: "text", adds: false, look: { prefix: "", suffix: "", decimals: 0, percent: false }, code: "General" };
/** Every number with exactly so many digits after the point, or, without `least`, with those it has. */
const digitsCode = (whole: string, least: number, most = least): string => `${whole}${most ? `.${"0".repeat(least)}${"#".repeat(most - least)}` : ""}`;
const quoted = (s: string): string => (s ? `"${s.replaceAll('"', "")}"` : "");
const numbers = (more: Partial<Look>, adds: boolean, code: string, least = 0): Shape => ({ kind: "number", adds, look: { ...TEXT.look, ...more, ...(least ? { usual: least } : {}) }, code });
const percents = (d: number): Shape => numbers({ suffix: "%", percent: true, decimals: d }, false, `${digitsCode("0", d)}%`, d);

/** `grouped`: the column that leads writes its thousands apart. */
export function shapeOf(w: Work, from: Cells, grouped = false): Shape {
  switch (w.do) {
    case "days": return numbers({}, true, "General");
    case "share": return percents(w.digits);
    case "part": return w.part === "year" ? numbers({}, false, "General") : TEXT;
    case "when": {
      const both = [w.say, w.other].filter((s) => s.trim());
      if (both.length && both.every((s) => plainNumber(s) !== null)) return numbers({ decimals: Math.max(...both.map((s) => s.split(".")[1]?.trim().length ?? 0)) }, true, "General");
      return both.length && both.every((s) => /^(?:yes|no)$/i.test(s.trim())) ? { ...TEXT, kind: "yesno" } : TEXT;
    }
    case "math": break;
    default: return TEXT;
  }
  const a = unitOf(w.a, from), b = unitOf(w.b, from), u = resultUnit(w.op, a, b), all = [a, b];
  if (u.percent) return percents(w.digits);
  // Whole figures put together stay whole, so money without cents gets none; anything else may have some.
  const whole = w.op !== "by" && all.every((x) => x.whole), lakh = [w.a, w.b].some((t) => isCol(t) && from.column(t.col)?.look.lakh);
  const sides = { prefix: u.prefix, suffix: u.suffix, ...(lakh ? { lakh } as const : {}) };
  if (u.money || (grouped && whole)) {
    const d = whole ? 0 : Math.min(w.digits, Math.max(2, ...all.filter((x) => x.money).map((x) => x.decimals)));
    return numbers({ ...sides, decimals: d }, true, `${quoted(u.prefix)}${digitsCode(grouped ? "#,##0" : "0", d)}${quoted(u.suffix)}`, d);
  }
  // Others are written with the digits they have, and with as many as their columns mostly have.
  const least = Math.min(w.digits, w.op === "by" ? 0 : Math.max(...all.map((x) => x.usual))), most = whole ? 0 : w.digits;
  return numbers({ ...sides, decimals: Math.max(least, most) }, true, `${quoted(u.prefix)}${least ? digitsCode("0", least, Math.max(least, most)) : "General"}${quoted(u.suffix)}`, least);
}

/** Thousands apart as this column writes them, by its first big numbers. */
export type Groups = "" | "three" | "lakh";
export const groupsIn = (cell: string): Groups => (/\d[.,]\d{2}[.,]\d{3}(?!\d)/.test(cell) ? "lakh" : /\d[.,\u00a0\u202f '’]\d{3}(?!\d)/.test(cell) ? "three" : "");

/** A result as a CSV file writes it: the way its columns are written, with a comma for the point where they have one. */
export function written(value: number, s: Shape, groups: Groups, comma: boolean): string {
  const { prefix, suffix, decimals, usual = 0 } = s.look;
  let [whole, part = ""] = fixed(Math.abs(value), decimals).split(".");
  while (part.length > usual && part.endsWith("0")) part = part.slice(0, -1);
  if (groups && s.code.includes(",")) whole = whole.replace(groups === "lakh" ? /\B(?=(?:\d{2})*\d{3}$)/g : /\B(?=(?:\d{3})+$)/g, comma ? "." : ",");
  const text = `${whole}${part ? (comma ? "," : ".") + part : ""}`;
  return `${value < 0 && /[1-9]/.test(text) ? "-" : ""}${prefix}${text}${suffix}`;
}

// ---------------------------------------------------------------------------------------------- the results

/** Spaces of every kind as one, and none outside: how a name is cut into its words. */
const words = (s: string): string[] => s.split(/\s+/).filter(Boolean);
const fold = (s: string): string => s.trim().toLowerCase();

/** Whether a test holds for a cell; null where the cell has nothing to go by. */
export function tester(test: Test, kind: Column["kind"]): (key: number | null, text: string) => boolean | null {
  switch (test.is) {
    case "empty": return (_, text) => !text.trim();
    case "filled": return (_, text) => !!text.trim();
    case "has": { const what = fold(test.text); return (_, text) => (text.trim() ? fold(text).includes(what) : null); }
    case "weekday": return (key) => (key === null ? null : test.days.includes(weekdayOf(key)));
    case "any": case "none": {
      const want = test.is === "any", list = new Set(test.values.map(fold)), some = new Set(test.values.map(Number));
      if (kind === "number") return (key) => (key === null ? null : some.has(key) === want);
      return (key, text) => {
        if (!text.trim()) return list.has("") ? want : null;
        return kind === "yesno" ? (key === null ? null : list.has(key ? "yes" : "no") === want) : list.has(fold(text)) === want;
      };
    }
    default: {
      const { from = Number.NEGATIVE_INFINITY, to = Number.POSITIVE_INFINITY, over, under } = test, want = test.is === "between";
      return (key) => (key === null ? null : ((over ? key > from : key >= from) && (under ? key < to : key <= to)) === want);
    }
  }
}

/**
 * The result for each row: a number (a percentage as 0.12), words, or null. `rows` are all there are, for a share of the whole;
 * they are only gone through when one is asked for.
 */
export function reckon(w: Work, from: Cells, rows: () => Iterable<number>): (row: number) => number | string | null {
  const num = (t: Term): ((row: number) => number | null) => {
    if (!isCol(t)) { const n = t.percent ? t.n / 100 : t.n; return () => n; }
    const { col } = t;
    if (from.column(col)?.kind !== "number") return () => null;
    return from.column(col)?.look.percent ? (r) => { const k = from.key(r, col); return k === null ? null : Number((k / 100).toPrecision(15)); } : (r) => from.key(r, col);
  };
  const day = (col: number): ((row: number) => number | null) => (from.column(col)?.kind === "date" ? (r) => { const k = from.key(r, col); return k === null ? null : Math.floor(k / DAY); } : () => null);
  switch (w.do) {
    case "math": {
      const a = num(w.a), b = num(w.b), digits = w.digits + (shapeOf(w, from).look.percent ? 2 : 0), how = sumOf(w, from);
      return (r) => {
        const x = a(r), y = b(r);
        if (x === null || y === null) return null;
        const n = how(x, y);
        return Number.isFinite(n) ? round(n, digits) : null;
      };
    }
    case "share": {
      const n = num({ col: w.col });
      let total: number | undefined;
      return (r) => {
        const x = n(r);
        if (x === null) return null;
        if (total === undefined) { total = 0; for (const row of rows()) total += n(row) ?? 0; total = round(total, 10); }
        return total ? round(x / total, w.digits + 2) : null;
      };
    }
    case "days": { const a = day(w.from), b = day(w.to); return (r) => { const x = a(r), y = b(r); return x === null || y === null ? null : y - x; }; }
    case "part": {
      const d = day(w.col);
      return (r) => {
        const n = d(r);
        if (n === null) return null;
        if (w.part === "weekday") return DAYS[weekdayOf(n * DAY)];
        const at = new Date(n * DAY), month = MONTHS[at.getUTCMonth()], year = at.getUTCFullYear();
        return w.part === "year" ? year : w.part === "month" ? month : `${month} ${year}`;
      };
    }
    case "join": return (r) => { const a = from.text(r, w.a).trim(), b = from.text(r, w.b).trim(); return a && b ? `${a}${w.between}${b}` : a || b || null; };
    case "word": return (r) => { const all = words(from.text(r, w.col)); return (w.which === "first" ? all[0] : all.at(-1)) ?? null; };
    case "when": {
      const kind = from.column(w.col)?.kind ?? "text", number = shapeOf(w, from).kind === "number", give = (s: string): number | string | null => (!s.trim() ? null : number ? Number(s) : s.trim()), then = give(w.say), other = give(w.other), holds = tester(w.test, kind);
      return (r) => { const yes = holds(from.key(r, w.col), from.text(r, w.col)); return yes === null ? null : yes ? then : other; };
    }
  }
}

/** Whether a percentage is put on or taken off, and of which side. */
export function onto(w: Extract<Work, { do: "math" }>, from: Cells): "a" | "b" | null {
  if (w.op !== "plus" && w.op !== "minus") return null;
  const a = unitOf(w.a, from).percent, b = unitOf(w.b, from).percent;
  return b && !a ? "a" : a && !b && w.op === "plus" ? "b" : null;
}
function sumOf(w: Extract<Work, { do: "math" }>, from: Cells): (x: number, y: number) => number {
  const on = onto(w, from);
  if (on === "b") return (x, y) => y * (1 + x);
  if (on === "a") return w.op === "plus" ? (x, y) => x * (1 + y) : (x, y) => x * (1 - y);
  switch (w.op) {
    case "plus": return (x, y) => x + y;
    case "minus": return (x, y) => x - y;
    case "by": return (x, y) => (y === 0 ? Number.NaN : x / y);
    default: return (x, y) => x * y;
  }
}

/** How many digits after the point to round to: cents for money, and enough of any other number that nothing is lost by it. */
export function digitsFor(w: Extract<Work, { do: "math" }>, from: Cells, rows: () => Iterable<number>): number {
  const a = unitOf(w.a, from), b = unitOf(w.b, from), u = resultUnit(w.op, a, b), both = a.decimals + b.decimals + (a.percent || b.percent ? 2 : 0);
  if (u.percent) return Math.min(2, w.op === "plus" || w.op === "minus" ? Math.max(a.decimals, b.decimals) : 1);
  if (u.money) return Math.min(6, Math.max(2, ...[a, b].filter((x) => x.money).map((x) => x.decimals)));
  if (w.op !== "by") return Math.min(6, Math.max(4, both));
  // Two figures say enough of 3.33, and nothing of 0.0005.
  const at = reckon({ ...w, digits: 9 }, from, rows);
  let most = 0, n = 0;
  for (const r of rows()) { const v = at(r); if (typeof v === "number") most = Math.max(most, Math.abs(v)); if (++n > 20_000) break; }
  return !most || most >= 1 ? 2 : most >= 0.01 ? 4 : 6;
}
/** Whether rounding takes something off a result, or always would sooner or later: then how much is worth saying. */
export function cutShort(w: Work, from: Cells, rows: number): boolean {
  if (w.do !== "math" || w.op === "by") return w.do === "math";
  const at = reckon(w, from, () => []), all = reckon({ ...w, digits: 9 }, from, () => []);
  for (let r = 0; r < rows && r < 500; r++) { const a = at(r), b = all(r); if (typeof a === "number" && typeof b === "number" && Math.abs(a - b) > 1e-9 * Math.max(1, Math.abs(b))) return true; }
  return false;
}
/** "Rate plus 5", where Rate is 12%, is 17% and not 512%: a bare number that is put on a percentage or taken off it is one too. */
function asRate(w: Extract<Work, { do: "math" }>, from: Cells): typeof w {
  const rate = (t: Term): boolean => isCol(t) && !!from.column(t.col)?.look.percent, on = (t: Term, other: Term): Term => (!isCol(t) && !t.percent && rate(other) ? { ...t, percent: true } : t);
  return w.op === "plus" || w.op === "minus" ? { ...w, a: on(w.a, w.b), b: on(w.b, w.a) } : w;
}
/** The digits filled in where the work leaves them open. */
export function withDigits(w: Work, from: Cells, rows: () => Iterable<number>): Work {
  if (w.do !== "math" || w.digits >= 0) return w;
  const said = asRate(w, from);
  return { ...said, digits: digitsFor(said, from, rows) };
}
/** The column whose look and place in the file the results take after. */
export function leadOf(w: Work, from: Cells): number {
  if (w.do !== "math") return usesOf(w)[0];
  const cols = usesOf(w);
  return cols.find((c) => unitOf({ col: c }, from).money) ?? cols[0] ?? -1;
}
