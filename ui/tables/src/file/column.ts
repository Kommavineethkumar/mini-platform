// What a column holds, worked out from a running count of its cells. A count can also be taken back, so one typed cell changes
// what a column is without reading its other 200,000 cells again.

import type { Column, Kind, Look } from "../types";
import { hasDigit, readNumber, readWhen, readYesNo, saysNothing } from "./values";

/** A column is numbers (or dates, or yes and no) when nearly all of its filled cells are. */
const MOSTLY = 0.9;
/** Decimals are told apart up to so many: a price of 0.00000012 is no nought. */
const TOP = 9;
/** More digits than this are what a sum happened to leave, not how anyone writes. */
const MOST_USUAL = 4;

const LAKHS = /\d,\d{2},\d{3}(?!\d)/, THREES = /\d,\d{3},\d{3}(?!\d)/;

/** How a workbook's number is shown, as far as a column cares (formats.ts). */
export interface NumberLook { sign: string; form: string; before: boolean; decimals: number; code: boolean; lakh?: boolean }

export class Tally {
  filled = 0;
  /** Filled with "-" or "n/a": no evidence either way. */
  nothing = 0;
  points = 0; commas = 0; onlyPoint = 0; onlyComma = 0;
  /** Cells that are a whole number of thousands one way and have three decimals the other: "1,200" is the first of them, "1.200" the second. */
  pointGroups = 0; commaGroups = 0;
  yes = 0;
  days = 0; months = 0; onlyDay = 0; onlyMonth = 0; timed = 0;
  codes = 0;
  /** Noughts without a sign, which are as good as any percentage. */
  noughts = 0;
  /** Large numbers with their thousands apart in lakhs (12,34,567), and in threes (1,234,567). */
  lakhs = 0; threes = 0;
  /** How many numbers have so many decimals, read each way. */
  readonly pointDecimals = new Int32Array(TOP + 1);
  readonly commaDecimals = new Int32Array(TOP + 1);
  readonly signs = new Map<string, { n: number; form: string; before: boolean; unit: boolean }>();
  /** Cells by how a workbook stores them, so a new one is stored the same way. Text for every cell of a CSV. */
  asText = 0; asNumber = 0; asYesNo = 0;

  private sign(sign: string, form: string, before: boolean, unit: boolean, way: 1 | -1): void {
    if (!sign) return;
    const had = this.signs.get(sign);
    if (had) { had.n += way; if (form.length > had.form.length) had.form = form; } else this.signs.set(sign, { n: way, form, before, unit });
  }

  /** A cell of written text. `way` -1 takes it back. */
  text(cell: string, way: 1 | -1 = 1): void {
    const s = cell.trim();
    if (!s) return;
    this.filled += way; this.asText += way;
    if (!hasDigit(s)) {
      if (readYesNo(s) !== null) this.yes += way;
      else if (s.length < 16 && saysNothing(s)) this.nothing += way;
      return;
    }
    const plain = plainDigits(s);
    if (plain) {
      this.points += way; this.commas += way;
      this.pointDecimals[0] += way; this.commaDecimals[0] += way;
      if (s === "0") this.noughts += way;
      return;
    }
    if (s.length > 48) return;
    const a = readNumber(s), marked = s.includes(".") || s.includes(","), b = marked ? readNumber(s, true) : a;
    const any = a ?? b;
    if (any) {
      if (a) { this.points += way; this.pointDecimals[Math.min(TOP, a.decimals)] += way; if (!b) this.onlyPoint += way; }
      if (b) { this.commas += way; this.commaDecimals[Math.min(TOP, b.decimals)] += way; if (!a) this.onlyComma += way; }
      if (marked && s.length > 7) { if (LAKHS.test(s)) this.lakhs += way; else if (THREES.test(s)) this.threes += way; }
      if (a && b && a.n !== b.n) { if (a.decimals < b.decimals) this.pointGroups += way; else this.commaGroups += way; }
      this.sign(any.sign, any.form, any.before, any.unit, way);
      if (!any.n && !any.sign) this.noughts += way;
      return;
    }
    const when = readWhen(s);
    if (when) { this.when(when.day !== null, when.month !== null, when.timed, way); return; }
    if (s.length < 16 && saysNothing(s)) this.nothing += way;
  }

  private when(day: boolean, month: boolean, timed: boolean, way: 1 | -1): void {
    if (day) this.days += way;
    if (month) this.months += way;
    if (day && !month) this.onlyDay += way;
    if (month && !day) this.onlyMonth += way;
    if (timed) this.timed += way;
  }

  /** A number of a workbook. */
  number(look: NumberLook, decimals: number, way: 1 | -1 = 1, nought = false): void {
    this.filled += way; this.asNumber += way; this.points += way; this.commas += way;
    const d = Math.min(TOP, decimals);
    this.pointDecimals[d] += way; this.commaDecimals[d] += way;
    if (look.code) this.codes += way;
    if (look.lakh) this.lakhs += way;
    if (nought && !look.sign) this.noughts += way;
    this.sign(look.sign, look.form, look.before, false, way);
  }
  date(timed: boolean, way: 1 | -1 = 1): void { this.filled += way; this.asNumber += way; this.when(true, true, timed, way); }
  yesNo(way: 1 | -1 = 1): void { this.filled += way; this.asYesNo += way; this.yes += way; }
  /** An error, or a time of day, which no kind of column fits: `nothing` leaves the column to its other cells. */
  other(nothing: boolean, way: 1 | -1 = 1): void { this.filled += way; if (nothing) this.nothing += way; else this.asNumber += way; }

  copy(): Tally {
    const t = new Tally();
    for (const k of ["filled", "nothing", "points", "commas", "onlyPoint", "onlyComma", "pointGroups", "commaGroups", "yes", "days", "months", "onlyDay", "onlyMonth", "timed", "codes", "noughts", "lakhs", "threes", "asText", "asNumber", "asYesNo"] as const) t[k] = this[k];
    t.pointDecimals.set(this.pointDecimals); t.commaDecimals.set(this.commaDecimals);
    for (const [k, v] of this.signs) t.signs.set(k, { ...v });
    return t;
  }
}

/** What a column that is not there yet holds. */
export const EMPTY_TALLY = new Tally();

/** 1 to 15 digits that do not start with a 0, or a lone 0: nearly every number of a real file, and read without a pattern. */
export function plainDigits(s: string): boolean {
  const n = s.length;
  if (n > 15 || n === 0 || (s.charCodeAt(0) === 48 && n > 1)) return false;
  for (let i = 0; i < n; i++) { const c = s.charCodeAt(i); if (c < 48 || c > 57) return false; }
  return true;
}

/** How the cells of a column are read into something to reckon with. */
export interface How {
  kind: Kind;
  comma: boolean;
  dayFirst: boolean;
  /** The one unit its numbers may carry. */
  unit: string;
  /** The few percentages among its amounts are none of them. */
  noPercent?: boolean;
}
export const sameHow = (a: How, b: How): boolean => a.kind === b.kind && a.comma === b.comma && a.dayFirst === b.dayFirst && a.unit === b.unit && !a.noPercent === !b.noPercent;

/** What settles "1.234" and "03/04/2026" where a column has no cell that can only be read one way. */
export interface Habits { comma: boolean; dayFirst: boolean }

/**
 * Whether the cells that can only be read one way make the comma the decimal mark (1) or the point (-1). 0: they do not settle it.
 * One "8,40" among many of "1,200" is the odd one, and does not turn all the others into 1.2.
 */
export function commaSays(t: Tally): number {
  const n = t.onlyComma - t.onlyPoint;
  return Math.abs(n) < (n > 0 ? t.pointGroups : t.commaGroups) ? 0 : Math.sign(n);
}

/** Words that end the name of a column whose numbers name things rather than count them. */
const NAMES_THINGS = /^(?:ids?|zip|postcode|pincode|pin|phones?|mobile|tel|telephone|fax|codes?|no|nr|num|number|ref|reference|sku|serial|account|isbn|issn|ean|upc|gstin|key|index|lat|latitude|lng|lon|long|longitude|year)$/i;
const ONLY_NAMED = /^(?:(?:fiscal |financial |birth |start |end )?(?:year|month|week|quarter|weekday)|day of (?:the )?(?:week|month|year)|(?:sl|sr|s)\.? ?no\.?|row|line|age)$/i;
export function namesThings(name: string): boolean {
  const s = name.trim();
  if (!s || /\bper\b|\//i.test(s)) return false;
  if (/#$/.test(s) || ONLY_NAMED.test(s)) return true;
  // "customerId" and "Order_no." end in the same words as "Order no".
  const words = s.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[.:]+$/, "").split(/[\s_\-.]+/);
  return NAMES_THINGS.test(words.at(-1) ?? "");
}

const PLAIN: Look = { prefix: "", suffix: "", decimals: 0, percent: false };

/** What the counted cells make of the column. `runs`: its numbers go up one by one, so they number the rows. */
export function settle(name: string, t: Tally, habits: Habits, runs: boolean): { column: Column; how: How } {
  const says = commaSays(t), comma = says ? says > 0 : habits.comma;
  const dayFirst = t.onlyDay !== t.onlyMonth ? t.onlyDay > t.onlyMonth : habits.dayFirst;
  const made = (kind: Kind, look: Look, adds: boolean, unit = "", timed = false): { column: Column; how: How } =>
    ({ column: { name, kind, adds, look, ...(timed ? { timed } : {}) }, how: { kind, comma: kind === "number" && comma, dayFirst: kind === "date" && dayFirst, unit } });
  const enough = Math.max(1, (t.filled - t.nothing) * MOSTLY);
  // "10%" among a hundred amounts makes no percentages of them, and 10 is not to be added to them either.
  const all = comma ? t.commas : t.points, percents = t.signs.get("%")?.n ?? 0, noPercent = percents > 0 && all - percents - t.noughts >= enough;
  const signs = [...t.signs].filter(([k, v]) => v.n > 0 && !(noPercent && k === "%")), units = signs.filter(([, v]) => v.unit);
  // Grams beside kilograms cannot be put on one scale, so cells in several units are words. One unit is an amount.
  const mixed = units.length > 1 || (units.length === 1 && signs.length > 1);
  const numbers = all - (noPercent ? percents : 0) - (mixed ? units.reduce((n, [, v]) => n + v.n, 0) : 0);
  if (numbers >= enough) {
    const left = mixed ? signs.filter(([, v]) => !v.unit) : signs, one = left.length === 1 ? left[0] : undefined;
    const steps = comma ? t.commaDecimals : t.pointDecimals;
    let decimals = 0;
    for (let i = TOP; i > 0; i--) if (steps[i] > 0) { decimals = i; break; }
    const usual = steps.findIndex((n, i) => i > 0 && i <= MOST_USUAL && n * 2 > numbers);
    const { column, how } = made("number", { prefix: one?.[1].before ? one[1].form : "", suffix: one && !one[1].before ? one[1].form : "", decimals, ...(usual > 0 ? { usual } : {}), ...(t.lakhs > t.threes ? { lakh: true as const } : {}), percent: one?.[0] === "%" },
      left.length < 2 && t.codes * 2 < numbers && !(runs && !one) && !namesThings(name), one?.[1].unit ? one[0] : "");
    return { column, how: noPercent ? { ...how, noPercent } : how };
  }
  if ((dayFirst ? t.days : t.months) >= enough) return made("date", PLAIN, false, "", t.timed > 0);
  if (t.yes >= enough) return made("yesno", PLAIN, false);
  return made("text", PLAIN, false);
}

/** A written cell as its column reckons with it. */
export function keyOf(cell: string, how: How): number | null {
  if (how.kind === "text") return null;
  const s = cell.trim();
  if (!s) return null;
  if (how.kind === "number") {
    if (plainDigits(s)) return Number(s);
    if (!hasDigit(s)) return null;
    const num = readNumber(s, how.comma);
    return num && (!num.unit || num.sign === how.unit) && !(how.noPercent && num.sign === "%") ? num.n : null;
  }
  if (how.kind === "yesno") return readYesNo(s);
  const when = hasDigit(s) ? readWhen(s) : null;
  return when ? (how.dayFirst ? when.day : when.month) : null;
}
