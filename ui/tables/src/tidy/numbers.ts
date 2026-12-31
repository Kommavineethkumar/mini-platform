// Figures that other apps, or Mini itself, take for words: "₹450/-", "1.200,50" among 1200.50, "٤٥٠". A cell is read only where it can
// be one number: "1,200" in a column that holds both 12.50 and 12,50 is told about and left. Codes with noughts in front, long ids,
// units, percentages, figures in brackets and powers of ten stay as they are. Pure.
import { namesThings } from "../file/column";
import { readNumber, saysNothing } from "../file/values";
import type { Column } from "../types";
import { clean } from "./clean";

export interface Figures { list: readonly string[]; counts: ArrayLike<number>; /** What the sheet reads the cell as today. */ key(word: number): number | null; /** For each word, how many of its cells a workbook keeps as words; left out where a file keeps everything so. */ worded?: ArrayLike<number> }
export interface Mended { word: number; to: string; uncounted: boolean }
export interface Numbers { mended: Mended[]; unclear: number[] }

/** The noughts of other ways of writing digits; the other nine follow each. */
const NOUGHTS = [0x660, 0x6f0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xe50, 0xed0, 0xff10];
const OTHER_DIGITS = /[\u0660-\u0669\u06f0-\u06f9\u0966-\u096f\u09e6-\u09ef\u0a66-\u0a6f\u0ae6-\u0aef\u0b66-\u0b6f\u0be6-\u0bef\u0c66-\u0c6f\u0ce6-\u0cef\u0d66-\u0d6f\u0e50-\u0e59\u0ed0-\u0ed9\uff10-\uff19]/g;
const digit = (ch: string): string => { const c = ch.charCodeAt(0), zero = NOUGHTS.find((n) => c >= n && c < n + 10); return zero === undefined ? ch : String(c - zero); };

interface One { n: number; text: string }
interface Reading { point: One | null; comma: One | null; sign: string; form: string; before: boolean }
/** A cell as a number each way it can be read, or null when it may be something else. */
export function reading(cell: string): Reading | null {
  let s = clean(cell);
  if (!s || s.length > 40 || /[()%]/.test(s) || /\d[eE][-+]?\d/.test(s) || s.startsWith("+")) return null;
  s = s.replace(OTHER_DIGITS, digit).replace(/\u066b/g, ".").replace(/\u066c/g, ",");
  // Excel's mark for text, and the stroke that ends a price: "'1200", "450/-", "1,200.-", "12,–".
  s = s.replace(/^'(?=[-\d])/, "").replace(/(\d)\s?(?:\/|[.,])[-–—]$/, "$1");
  const one = (comma: boolean): One | null => {
    const m = readNumber(s, comma);
    if (!m || m.unit || String(Math.trunc(Math.abs(m.n))).length + m.decimals > 15) return null;
    return { n: m.n, text: m.n.toFixed(m.decimals) };
  };
  const point = one(false), comma = one(true), any = readNumber(s) ?? readNumber(s, true);
  return any && (point || comma) ? { point, comma, sign: any.sign, form: any.form, before: any.before } : null;
}

const MONEY: readonly (readonly [RegExp, string])[] = [[/₹|\bRs\b|\bINR\b|rupee/i, "INR"], [/€|\bEUR\b|euro/i, "EUR"], [/£|\bGBP\b/i, "GBP"], [/¥|\b(?:JPY|CNY|RMB)\b/i, "JPY"], [/\$|\b(?:USD|CAD|AUD|SGD)\b|dollar/i, "USD"]];
const moneyOf = (s: string): string => MONEY.find(([is]) => is.test(s))?.[1] ?? "";
const PLAIN = /^-?(?:0|[1-9]\d{0,14})(?:[.,]\d+)?$/;

/** Most figures of a real file: read without a pattern, and the same either way or by the point alone. */
function quick(s: string): Reading | null {
  let mark = -1;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c === 46 && mark < 0 && i > 0) mark = i; else if (c < 48 || c > 57) return null; }
  const after = mark < 0 ? 0 : s.length - mark - 1;
  if (!s || s.length > 15 || (s.charCodeAt(0) === 48 && s.length > 1 && mark !== 1) || (mark >= 0 && (after === 3 || after < 1 || after > 6))) return null;
  const one = { n: Number(s), text: s };
  return { point: one, comma: mark < 0 ? one : null, sign: "", form: "", before: false };
}

/** `turn` is waited for now and then, so that many different figures do not hold the window. */
export async function numbersIn(column: Column, f: Figures, turn?: () => Promise<void>): Promise<Numbers | null> {
  if (namesThings(column.name) || (column.kind === "number" ? !column.adds : column.kind !== "text")) return null;
  const { list, counts, worded } = f, read: (Reading | null)[] = [], signs = new Set<string>();
  if (column.kind === "text" && !list.slice(0, 200).some((s) => reading(s))) return null;
  let filled = 0, numbers = 0, plain = 0, now = 0, points = 0, commas = 0, groups = 0, any = false;
  for (let i = 0; i < list.length; i++) {
    const s = (list[i] ?? "").trim(), n = counts[i] ?? 0;
    if (turn && (i & 255) === 255) { await turn(); if (column.kind === "text" && numbers < filled * 0.5 && i > 2000) return null; }
    read.push(null);
    if (!s || saysNothing(s)) continue;
    // One code with noughts in front makes codes of them all.
    if (/^0\d/.test(s) && !/^0+[.,]/.test(s)) return null;
    filled += n;
    const words = worded ? worded[i] ?? 0 : n, r = words ? quick(s) ?? reading(s) : null, had = words < n || (column.kind === "text" ? (readNumber(s) ?? readNumber(s, true)) !== null : f.key(i) !== null);
    if (had) now += n;
    if (words < n) { numbers += n - words; plain += n - words; }
    if (!r) continue;
    any = true;
    read[i] = r; numbers += words;
    if (r.sign) signs.add(moneyOf(r.sign) || r.sign);
    if (PLAIN.test(list[i] ?? "")) plain += words;
    if (r.point && !r.comma) points += n; else if (r.comma && !r.point) commas += n; else if (r.point && r.comma && Math.abs(r.point.n) > Math.abs(r.comma.n)) groups += n;
  }
  // Words with a few figures among them are words.
  if (!any || (column.kind === "text" && (numbers < filled * 0.9 || now < filled * 0.5 || filled < 4))) return null;
  // As the sheet reads them (`commaSays`): one "8,40" among many of "1,200" does not make the comma the decimal mark.
  const byPoint = read.some((r, i) => !!r?.point && !!r.comma && r.point.n !== r.comma.n && f.key(i) === r.point.n);
  const both = points > 0 && commas > 0, mostlyPlain = plain >= numbers * 0.6, inCommas = commas > points && !(column.kind === "number" ? byPoint : commas < groups), money = moneyOf(column.name), out: Numbers = { mended: [], unclear: [] };
  for (const [i, r] of read.entries()) {
    if (turn && (i & 255) === 255) await turn();
    if (!r) continue;
    const differ = !!r.point && !!r.comma && r.point.n !== r.comma.n, raw = list[i] ?? "";
    if (differ && both) { out.unclear.push(i); continue; }
    // Written plainly and read as it is: nothing to put right.
    if (!worded && !differ && r.point?.text === raw && commas <= points) continue;
    const key = column.kind === "number" ? f.key(i) : null;
    const asComma = !r.point || (differ && (key === null ? inCommas : key === r.comma?.n)), one = asComma ? r.comma : r.point;
    if (!one) continue;
    const unread = column.kind === "text" ? (readNumber(raw) ?? readNumber(raw, true)) === null : key !== one.n;
    // Nothing in a column of words is counted, whichever of its cells made it one.
    const uncounted = unread || column.kind === "text";
    if (worded) {
      // What a workbook keeps as text becomes a number in it, unless a currency sign would be lost that the other cells show.
      if (!worded[i] || (r.sign && (!mostlyPlain || signs.size > 1 || (money && moneyOf(r.sign) !== money)))) continue;
      out.mended.push({ word: i, to: one.text, uncounted });
      continue;
    }
    if (r.sign && (signs.size > 1 || (money && moneyOf(r.sign) !== money))) continue;
    if (!mostlyPlain && !unread) continue;
    const text = inCommas ? one.text.replace(".", ",") : one.text, to = r.sign && !mostlyPlain ? (r.before ? r.form + text : text + r.form) : text;
    if (to !== raw) out.mended.push({ word: i, to, uncounted });
  }
  return out.mended.length || out.unclear.length ? out : null;
}
