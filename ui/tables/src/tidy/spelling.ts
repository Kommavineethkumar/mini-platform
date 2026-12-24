// The same thing written in different ways in a column: "Travel", "travel ", "TRAVEL". What differs in capitals and spaces only is
// the same for certain; what differs by a slip of the finger, an accent or a dot is only suggested. Codes, numbers, sizes and
// names of steps ("Phase I", "Phase II") are left alone, and letters are compared only in scripts where one letter is no word. Pure.
import { namesThings } from "../file/column";
import { alike, type CleanHow } from "./clean";

/** The different cells of a column, with how many rows have each. */
export interface Words { list: readonly string[]; counts: ArrayLike<number> }
export interface Way { text: string; rows: number }
export interface Slip { /** Which of the words given. */ word: number; to: string; sure: boolean }
export interface Spelling { to: string; ways: Way[]; slips: Slip[]; sure: boolean }

/** More different values than these are no "few values", and longer cells are sentences. */
const MOST = 5_000, MOST_NEAR = 400, LONGEST = 60;
const LETTERS = /\p{L}/gu, SLIPS = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{M}'’-]+$/u;

/** A word of letters and digits, or an address: its capitals may tell it from another. */
const coded = (s: string): boolean => /:\/\/|[\\@_]/.test(s) || s.split(/\s+/).some((w) => /\d/.test(w) && /\p{L}/u.test(w));
/** Whether a column holds codes rather than words. */
export function holdsCodes(name: string, words: Words): boolean {
  if (namesThings(name)) return true;
  let codes = 0, filled = 0;
  for (const w of words.list.slice(0, 2_000)) { const s = w.trim(); if (!s) continue; filled++; if (/\d/.test(s) && !/\s/.test(s)) codes++; }
  return filled > 0 && codes * 2 >= filled;
}

/** Without what a hurried hand leaves out: accents of letters that have them, dots and dashes, "&" for "and". */
function loose(s: string): string {
  return s.normalize("NFD").replace(/([\p{Script=Latin}\p{Script=Greek}])\p{M}+/gu, "$1").normalize("NFC")
    .replace(/[\u0622\u0623\u0625]/g, "\u0627").replace(/\u0649/g, "\u064a").replace(/\u0629/g, "\u0647").replace(/[\u0640\u064b-\u0652]/g, "")
    .replace(/ё/g, "е").replace(/&/g, " and ").replace(/['’`´.,-]/g, "").replace(/\s+/g, " ").trim();
}

/** One letter left out, put in, changed or swapped with the next, inside a word of five or more. The ends of a word carry its meaning ("Invoice", "Invoices"), so they must be the same, or a letter typed twice. */
export function slipOf(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  const x = a.split(" "), y = b.split(" ");
  if (x.length !== y.length) return false;
  const at = x.findIndex((w, i) => w !== y[i]);
  if (at < 0 || x.some((w, i) => i !== at && w !== y[i])) return false;
  const [p, q] = [[...(x[at] ?? "")], [...(y[at] ?? "")]].sort((m, n) => m.length - n.length) as [string[], string[]];
  if (p.length < 5 || !SLIPS.test(p.join("")) || !SLIPS.test(q.join("")) || p[0] !== q[0]) return false;
  let from = 0, end = 0;
  while (from < p.length && p[from] === q[from]) from++;
  while (end < p.length - from && p[p.length - 1 - end] === q[q.length - 1 - end]) end++;
  const left = p.length - from - end, right = q.length - from - end;
  if (p.length < q.length) return left === 0 && right === 1 && (end > 0 || q[from] === q[from - 1]);
  if (left === 1) return end > 0;
  return left === 2 && end > 0 && p[from] === q[from + 1] && p[from + 1] === q[from];
}

interface Group { key: string; ways: Map<string, number>; words: number[]; rows: number }
const shouts = (s: string): boolean => s.length > 3 && s === s.toUpperCase() && s !== s.toLowerCase();
/** The way most rows have it; among equals the one that looks written with care. */
function best(ways: ReadonlyMap<string, number>): Way[] {
  const care = (s: string): number => (shouts(s) ? 0 : s.charAt(0) !== s.charAt(0).toLowerCase() ? 2 : 1);
  return [...ways].map(([text, rows]) => ({ text, rows })).sort((a, b) => b.rows - a.rows || care(b.text) - care(a.text));
}

/** Everything in a column that is written in more than one way, the most rows first. */
export function spellings(name: string, words: Words, how: CleanHow = {}): Spelling[] {
  const { list, counts } = words;
  // So many different texts are names and notes, whatever a few of them share.
  if (list.length > MOST * 4) return [];
  const code = holdsCodes(name, words), groups = new Map<string, Group>();
  let filled = 0;
  for (let i = 0; i < list.length; i++) {
    const text = alike(list[i] ?? "", { ...how, code });
    if (!text) continue;
    const n = counts[i] ?? 0, same = text.normalize("NFC"), key = code || coded(text) ? same : same.toLowerCase();
    filled += n;
    if (text.length > LONGEST || text.includes("\n")) continue;
    let g = groups.get(key);
    if (!g) { if (groups.size >= MOST) return []; g = { key, ways: new Map(), words: [], rows: 0 }; groups.set(key, g); }
    g.ways.set(text, (g.ways.get(text) ?? 0) + n); g.words.push(i); g.rows += n;
  }
  if (groups.size > filled * 0.8) return [];
  const out = new Map<Group, Spelling>(), all = [...groups.values()];
  const made = (g: Group): Spelling => {
    let s = out.get(g);
    if (s) return s;
    const ways = best(g.ways), to = ways[0]?.text ?? "";
    // "mg" and "Mg", "m" and "M" are different things in some columns.
    const sure = (to.match(LETTERS)?.length ?? 0) > 2;
    s = { to, ways, sure, slips: g.words.filter((i) => list[i] !== to).map((i) => ({ word: i, to, sure: sure || alike(list[i] ?? "", { ...how, code }) === to })) };
    out.set(g, s);
    return s;
  };
  for (const g of all) if (g.ways.size > 1) made(g);
  if (!code && all.length <= MOST_NEAR && all.length <= Math.max(3, filled * 0.5)) {
    const plain = all.filter((g) => !/\d/.test(g.key)), looseKeys = plain.map((g) => loose(g.key));
    for (const [i, b] of plain.entries()) {
      // One that is itself written in several ways is put right first.
      if (b.ways.size > 1) continue;
      let to: Group | undefined;
      for (const [k, a] of plain.entries()) {
        if (k === i || a.rows < b.rows || (a.rows === b.rows && k > i) || (to && a.rows <= to.rows)) continue;
        if (((looseKeys[i]?.length ?? 0) > 3 && looseKeys[i] === looseKeys[k]) || (a.rows >= Math.max(3, b.rows * 3) && a.key.charCodeAt(0) === b.key.charCodeAt(0) && slipOf(a.key, b.key))) to = a;
      }
      if (!to || out.has(b)) continue;
      const s = made(to), [way] = best(b.ways);
      if (way) s.ways.push(way);
      s.slips.push(...b.words.map((w) => ({ word: w, to: s.to, sure: false })));
    }
  }
  const rowsOf = (s: Spelling): number => s.ways.reduce((n, w) => n + w.rows, 0);
  return [...out.values()].map((s) => ({ ...s, sure: s.slips.some((x) => x.sure) })).sort((a, b) => Number(b.sure) - Number(a.sure) || rowsOf(b) - rowsOf(a));
}
