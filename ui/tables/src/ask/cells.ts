// What the question engine reads of a sheet once and keeps while the sheet lives: a column's numbers, its different words and
// their order. Pressing a word of the sentence asks again and again of the same cells, so the second answer costs very little.
import type { Sheet } from "../types";

/** Two cells read the same whatever the case and the space around them. */
export const fold = (s: string): string => s.trim().toLowerCase();

export const NUMBER = 0, EMPTY = 1, OTHER = 2;
export interface Keys {
  /** NaN where there is no number to reckon with. */
  key: Float64Array;
  /** NUMBER, EMPTY, or OTHER: something is written that does not fit the column. */
  state: Uint8Array;
  /** Digits after the point that write every number of the column exactly, or null when no small count does (1/3). */
  digits: number | null;
}
export interface Words {
  /** Which entry of `folds` each row reads as. Entry 0 is the empty cell. */
  code: Int32Array;
  folds: string[];
  /** Each entry as it is most often written. */
  labels: string[];
  counts: number[];
}
interface Kept { keys: Map<number, Keys>; words: Map<number, Words>; ranks: Map<number, Int32Array>; hay?: string[]; more: Map<string, unknown> }

const kept = new WeakMap<Sheet, Kept>();
const of = (sheet: Sheet): Kept => {
  let k = kept.get(sheet);
  if (!k) kept.set(sheet, k = { keys: new Map(), words: new Map(), ranks: new Map(), more: new Map() });
  return k;
};
/** Anything else worth working out only once for a sheet. */
export function once<T>(sheet: Sheet, name: string, make: () => T): T {
  const { more } = of(sheet);
  if (!more.has(name)) more.set(name, make());
  return more.get(name) as T;
}

const MOST_DIGITS = 9;
export function keysOf(sheet: Sheet, col: number): Keys {
  const { keys } = of(sheet), had = keys.get(col);
  if (had) return had;
  const n = sheet.rows, key = new Float64Array(n), state = new Uint8Array(n);
  let digits: number | null = 0, scale = 1;
  for (let r = 0; r < n; r++) {
    const v = sheet.key(r, col);
    if (v === null || !Number.isFinite(v)) { key[r] = Number.NaN; state[r] = sheet.text(r, col).trim() ? OTHER : EMPTY; continue; }
    key[r] = v;
    while (digits !== null && Math.round(v * scale) / scale !== v) {
      digits = digits < MOST_DIGITS && Math.abs(v * scale) < Number.MAX_SAFE_INTEGER ? digits + 1 : null;
      scale = digits === null ? 1 : 10 ** digits;
    }
  }
  // Every number has to stay a whole one that a double can hold, at the scale the last of them asked for.
  if (digits) for (let r = 0; r < n; r++) if (state[r] === NUMBER && Math.abs(key[r] * scale) > Number.MAX_SAFE_INTEGER) { digits = null; break; }
  const made = { key, state, digits };
  keys.set(col, made);
  return made;
}

export function wordsOf(sheet: Sheet, col: number): Words {
  const { words } = of(sheet), had = words.get(col);
  if (had) return had;
  const n = sheet.rows, code = new Int32Array(n);
  const written = new Map<string, number>(), rawCode: number[] = [], rawCount: number[] = [], raws: string[] = [];
  const known = new Map<string, number>([["", 0]]), folds = [""], counts = [0];
  for (let r = 0; r < n; r++) {
    const raw = sheet.text(r, col);
    let w = written.get(raw);
    if (w === undefined) {
      const f = fold(raw);
      let c = known.get(f);
      if (c === undefined) { c = folds.length; known.set(f, c); folds.push(f); counts.push(0); }
      w = raws.length; written.set(raw, w); raws.push(raw); rawCode.push(c); rawCount.push(0);
    }
    rawCount[w]++;
    counts[rawCode[w]]++;
    code[r] = rawCode[w];
  }
  const labels = folds.slice(), best = new Array<number>(folds.length).fill(0);
  for (let w = 0; w < raws.length; w++) { const c = rawCode[w]; if (c && rawCount[w] > best[c]) { best[c] = rawCount[w]; labels[c] = raws[w].trim(); } }
  const made = { code, folds, labels, counts };
  words.set(col, made);
  return made;
}

/** Where a value (in any case, with any space around it) is among a column's words, or -1. */
export const codeOf = (sheet: Sheet, col: number, value: string): number => {
  const at = once(sheet, `codes:${col}`, () => new Map(wordsOf(sheet, col).folds.map((f, i) => [f, i])));
  return at.get(fold(value)) ?? -1;
};

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
/** Words in the order of the alphabet, with "item 2" before "item 10". */
export const compareWords = (a: string, b: string): number => collator.compare(a, b);

// The same order for plain letters, as text that compares with `<`: asking the collator about 200,000 different names takes a
// second. The marks stand in the order the collator gives them; a run of digits goes behind its own length.
const MARKS = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";
const PLACE = Array.from({ length: 128 }, (_, i) => { const m = MARKS.indexOf(String.fromCharCode(i)); return m >= 0 ? String.fromCharCode(1 + m) : String.fromCharCode(i); });
const sortKey = (s: string): string | null => {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 32 || c > 126) return null;
    if (c < 48 || c > 57) { out += PLACE[c]; continue; }
    let from = i;
    while (from < s.length - 1 && s.charCodeAt(from) === 48 && isDigit(s.charCodeAt(from + 1))) from++;
    let to = from;
    while (to < s.length && isDigit(s.charCodeAt(to))) to++;
    if (to - from > 40) return null;
    out += `0${String.fromCharCode(48 + to - from)}${s.slice(from, to)}`;
    i = to - 1;
  }
  return out;
};
const isDigit = (c: number): boolean => c >= 48 && c <= 57;

/** For each word of a column, its place in the alphabet. Words the alphabet holds equal share one. */
export function ranksOf(sheet: Sheet, col: number): Int32Array {
  const { ranks } = of(sheet), had = ranks.get(col);
  if (had) return had;
  const { folds } = wordsOf(sheet, col), rank = new Int32Array(folds.length);
  const quick: string[] = [];
  for (const f of folds) { const k = sortKey(f); if (k === null) break; quick.push(k); }
  const plain = quick.length === folds.length, by = Array.from(folds, (_, i) => i);
  const compare = plain ? (a: number, b: number) => (quick[a] < quick[b] ? -1 : quick[a] > quick[b] ? 1 : 0) : (a: number, b: number) => collator.compare(folds[a], folds[b]);
  by.sort(compare);
  for (let i = 1; i < by.length; i++) rank[by[i]] = rank[by[i - 1]] + (compare(by[i - 1], by[i]) ? 1 : 0);
  ranks.set(col, rank);
  return rank;
}

/** Each row as one piece of lower-case text, cells apart, so that a word is never found across two of them. */
export function hayOf(sheet: Sheet): string[] {
  const k = of(sheet);
  if (k.hay) return k.hay;
  const width = sheet.columns.length, hay = new Array<string>(sheet.rows);
  for (let r = 0; r < sheet.rows; r++) {
    let line = "";
    for (let c = 0; c < width; c++) line += c ? `\n${sheet.text(r, c)}` : sheet.text(r, c);
    hay[r] = line.toLowerCase();
  }
  k.hay = hay;
  return hay;
}
