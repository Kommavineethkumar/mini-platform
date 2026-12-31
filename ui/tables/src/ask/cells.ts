// What the question engine reads of a sheet once and keeps while the sheet lives: a column's numbers, its different words and
// their order. Pressing a word of the sentence asks again and again of the same cells, so the second answer costs very little.
import type { Sheet } from "../types";

// A file from a Mac may hold "á" as an "a" with a mark behind it. It looks the same and is the same.
const APART = /[\u0300-\u036f\u3099\u309a\u1161-\u11ff]/, composed = (s: string): string => (APART.test(s) ? s.normalize("NFC") : s);
/** Two cells read the same whatever the case and the space around them. */
export const fold = (s: string): string => composed(s.trim()).toLowerCase();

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
  if (!k) { k = { keys: new Map(), words: new Map(), ranks: new Map(), more: new Map() }; kept.set(sheet, k); }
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
  const n = sheet.rows, code = new Int32Array(n), known = new Map<string, number>([["", 0]]), folds = [""], labels = [""], counts = [0];
  // Few words are written in more than one way, so only those that are have their ways counted.
  const ways = new Map<number, Map<string, number>>();
  for (let r = 0; r < n; r++) {
    const raw = composed(sheet.text(r, col).trim()), f = raw.toLowerCase();
    let c = known.get(f);
    if (c === undefined) { c = folds.length; known.set(f, c); folds.push(f); labels.push(raw); counts.push(0); }
    else if (labels[c] !== raw) {
      let w = ways.get(c);
      if (!w) { w = new Map(); ways.set(c, w); }
      w.set(raw, (w.get(raw) ?? 0) + 1);
    }
    counts[c]++;
    code[r] = c;
  }
  for (const [c, w] of ways) {
    let best = counts[c];
    for (const times of w.values()) best -= times;
    for (const [raw, times] of w) if (times > best) { best = times; labels[c] = raw; }
  }
  const made = { code, folds, labels, counts };
  words.set(col, made);
  codes(sheet).set(col, known);
  return made;
}
const codes = (sheet: Sheet): Map<number, Map<string, number>> => once(sheet, "codes", () => new Map());

/** Where a value (in any case, with any space around it) is among a column's words, or -1. */
export const codeOf = (sheet: Sheet, col: number, value: string): number => { wordsOf(sheet, col); return codes(sheet).get(col)?.get(fold(value)) ?? -1; };

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
/** Words in the order of the alphabet, with "item 2" before "item 10". */
export const compareWords = (a: string, b: string): number => collator.compare(a, b);

// The same order as bytes, for sorting many: asking the collator about 200,000 different names takes well over a second. The
// marks stand in the order the collator gives them, and a run of digits goes behind its own length.
const MARKS = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";
const PLACE = Uint8Array.from({ length: 128 }, (_, i) => { const m = MARKS.indexOf(String.fromCharCode(i)); return m >= 0 ? 1 + m : i < 32 || i === 127 ? 1 : i; });
const LONGEST_KEY = 240, MANY = 20_000;
const bytes = new Uint8Array(LONGEST_KEY + 260);
const isDigit = (c: number): boolean => c >= 48 && c <= 57;
/** The key of a word with its own number behind it (below 2 million), or null when it has letters only the collator can place. */
function sortKey(s: string, index: number): string | null {
  let n = 0;
  for (let i = 0; i < s.length && n < LONGEST_KEY; i++) {
    const c = s.charCodeAt(i);
    if (c > 127) return null;
    if (!isDigit(c)) { bytes[n++] = PLACE[c]; continue; }
    let from = i;
    while (s.charCodeAt(from) === 48 && isDigit(s.charCodeAt(from + 1))) from++;
    let to = from;
    while (isDigit(s.charCodeAt(to))) to++;
    if (to - from > 200) return null;
    bytes[n++] = 48;
    bytes[n++] = 48 + to - from;
    for (i = from; i < to; i++) bytes[n++] = s.charCodeAt(i);
    i = to - 1;
  }
  bytes[n++] = 0;
  bytes[n++] = index >> 14;
  bytes[n++] = (index >> 7) & 127;
  bytes[n++] = index & 127;
  return String.fromCharCode.apply(null, bytes.subarray(0, n) as unknown as number[]);
}
/** "é" beside "e", a long dash beside a short one: where the collator of nearly every language puts them. */
const simpler = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014\u2212]/g, "-").replace(/\u00a0/g, " ").replace(/\u2026/g, ".").replace(/\p{Sc}/gu, "$");

/** The place of each word in the alphabet. Words it holds equal share one. */
function rankWords(list: readonly string[]): Int32Array {
  const n = list.length, rank = new Int32Array(n), keys: string[] = new Array<string>(n);
  let quick = n < 2 ** 21;
  for (let i = 0; i < n && quick; i++) {
    const key = sortKey(list[i], i) ?? (n > MANY ? sortKey(simpler(list[i]), i) : null);
    if (key === null) quick = false; else keys[i] = key;
  }
  if (!quick) {
    const by = Array.from(list, (_, i) => i).sort((a, b) => collator.compare(list[a], list[b]));
    for (let i = 1; i < n; i++) rank[by[i]] = rank[by[i - 1]] + (collator.compare(list[by[i - 1]], list[by[i]]) ? 1 : 0);
    return rank;
  }
  keys.sort();
  let place = 0;
  for (let i = 0; i < n; i++) {
    const k = keys[i], end = k.length, before = i ? keys[i - 1] : k;
    if (before.length !== end || (i > 0 && !before.startsWith(k.slice(0, end - 3)))) place++;
    rank[(k.charCodeAt(end - 3) << 14) | (k.charCodeAt(end - 2) << 7) | k.charCodeAt(end - 1)] = place;
  }
  return rank;
}
/** For each word of a column, its place in the alphabet. */
export function ranksOf(sheet: Sheet, col: number): Int32Array {
  const { ranks } = of(sheet), had = ranks.get(col);
  if (had) return had;
  const rank = rankWords(wordsOf(sheet, col).folds);
  ranks.set(col, rank);
  return rank;
}

/** For each row, the place of its cell in the alphabet; -1 for an empty one. */
export const rowRanks = (sheet: Sheet, col: number): Int32Array => once(sheet, `rows:${col}`, () => {
  const n = sheet.rows, out = new Int32Array(n);
  // Where nearly every cell is different, looking for equal ones first costs more than it saves.
  const some = new Set<string>(), look = Math.min(n, 2_000);
  for (let i = 0; i < look; i++) some.add(sheet.text(Math.floor((i * n) / look), col));
  if (n > MANY && some.size > look * 0.7 && !of(sheet).words.has(col)) {
    const folds = Array.from({ length: n }, (_, r) => fold(sheet.text(r, col))), rank = rankWords(folds);
    for (let r = 0; r < n; r++) out[r] = folds[r] ? rank[r] : -1;
    return out;
  }
  const { code } = wordsOf(sheet, col), rank = ranksOf(sheet, col);
  for (let r = 0; r < n; r++) out[r] = code[r] ? rank[code[r]] : -1;
  return out;
});

/** Each row as one piece of lower-case text, cells apart, so that a word is never found across two of them. */
export function hayOf(sheet: Sheet): string[] {
  const k = of(sheet);
  if (k.hay) return k.hay;
  const width = sheet.columns.length, hay = new Array<string>(sheet.rows);
  for (let r = 0; r < sheet.rows; r++) {
    let line = "";
    for (let c = 0; c < width; c++) line += c ? `\n${sheet.text(r, c)}` : sheet.text(r, c);
    hay[r] = composed(line).toLowerCase();
  }
  k.hay = hay;
  return hay;
}
