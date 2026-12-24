// The change from one text to another, word by word, as a person would mark it. Pure. Links, tags and code are one word each.
import { diffHunks } from "../baton";
import type { Change } from "../format/lines";
import { spansIn } from "./plan";

interface Word { from: number; to: number; text: string }

// Scripts without spaces between words are cut where the platform's dictionary does, or into signs.
const UNSPACED = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}";
const WORD = new RegExp(`[${UNSPACED}\\u30FC]+|\\p{N}+(?:[.,:'’]\\p{N}+)*%?|(?:(?![${UNSPACED}])[\\p{L}\\p{M}\\p{N}])+(?:[-'’\\u200C](?:(?![${UNSPACED}])[\\p{L}\\p{M}\\p{N}])+)*|\\*+|_+|~+|\\S`, "gu");
const RUN = new RegExp(`^[${UNSPACED}]{2,}`, "u");
let cutter: Intl.Segmenter | null | undefined;
const pieces = (run: string): string[] => {
  if (cutter === undefined) cutter = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "word" }) : null;
  return cutter ? [...cutter.segment(run)].map((s) => s.segment) : [...run];
};

export function wordsIn(text: string): Word[] {
  const out: Word[] = [];
  const add = (from: number, to: number) => {
    for (const m of text.slice(from, to).matchAll(WORD)) {
      let at = from + m.index;
      for (const p of RUN.test(m[0]) ? pieces(m[0]) : [m[0]]) { out.push({ from: at, to: at + p.length, text: p }); at += p.length; }
    }
  };
  for (let ls = 0; ls <= text.length;) {
    const nl = text.indexOf("\n", ls), le = nl < 0 ? text.length : nl;
    let at = ls;
    for (const s of spansIn(text, ls, le)) { add(at, s.from); out.push({ from: s.from, to: s.to, text: s.src }); at = s.to; }
    add(at, le);
    ls = le + 1;
  }
  return out;
}

const space = /\s/;
/** `a`..`b` of one text for `c`..`d` of the other, without the space both have around it. */
function tight(was: string, now: string, a: number, b: number, c: number, d: number): Change | null {
  while (a < b && c < d && was[a] === now[c] && space.test(was.charAt(a))) { a++; c++; }
  while (b > a && d > c && was[b - 1] === now[d - 1] && space.test(was.charAt(b - 1))) { b--; d--; }
  return a === b && c === d ? null : { from: a, to: b, insert: now.slice(c, d) };
}

/** Words so near that one is the other spelled right. */
export function near(a: string, b: string): boolean {
  const x = a.toLowerCase(), y = b.toLowerCase(), more = Math.max(x.length, y.length), less = Math.min(x.length, y.length);
  if (x === y) return true;
  let i = 0, j = 0;
  while (i < less && x[i] === y[i]) i++;
  while (j < less - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j++;
  // Two letters changed places: the same letters, starting alike.
  return i + j >= more * 0.5 || (i > 0 && [...x].sort().join("") === [...y].sort().join(""));
}

const count = (s: string): number => wordsIn(s).filter((w) => /[\p{L}\p{N}]/u.test(w.text)).length;

/**
 * What turns `was` into `now`, in order. `each`: corrections, every one on its own. Otherwise changes that stand close together
 * become one, and a line that is nearly all new is one change, so that it can be read.
 */
export function changesOf(was: string, now: string, each: boolean): Change[] {
  if (was === now) return [];
  const a = wordsIn(was), b = wordsIn(now), out: Change[] = [];
  let i = 0, j = 0;
  /** The gap up to word `s` of the one and `t` of the other, words between them or none. */
  const gap = (s: number, t: number) => {
    const from = a[i - 1]?.to ?? 0, to = a[s]?.from ?? was.length, c = b[j - 1]?.to ?? 0, d = b[t]?.from ?? now.length;
    if (each && s - i > 1 && s - i === t - j && a.slice(i, s).every((w, k) => near(w.text, b[j + k]?.text ?? ""))) {
      for (let k = 0; k <= s - i; k++) {
        const x = a[i + k], y = b[j + k], px = a[i + k - 1], py = b[j + k - 1];
        const between = tight(was, now, px?.to ?? 0, x?.from ?? was.length, py?.to ?? 0, y?.from ?? now.length);
        if (between) out.push(between);
        if (k < s - i && x && y && x.text !== y.text) out.push({ from: x.from, to: x.to, insert: y.text });
      }
      return;
    }
    const one = tight(was, now, from, to, c, d);
    if (one) out.push(one);
  };
  for (const h of diffHunks(a.map((w) => w.text), b.map((w) => w.text))) {
    for (; i < h.start; i++, j++) gap(i, j);
    gap(h.end, j + h.lines.length);
    i = h.end; j += h.lines.length;
    // The word after the change is even again, and its gap was just written.
    if (i < a.length) { i++; j++; } else return each ? out : readable(was, out);
  }
  for (; i < a.length; i++, j++) gap(i, j);
  gap(a.length, b.length);
  return each ? out : readable(was, out);
}

function readable(was: string, changes: readonly Change[]): Change[] {
  const out: Change[] = [];
  const size = (c: Change) => c.to - c.from + c.insert.length;
  const join = (list: readonly Change[]): Change[] => {
    const first = list[0], last = list[list.length - 1];
    if (!first || !last) return [];
    let insert = "", at = first.from;
    for (const c of list) { insert += was.slice(at, c.from) + c.insert; at = c.to; }
    return [{ from: first.from, to: last.to, insert }];
  };
  for (const c of changes) {
    const p = out[out.length - 1], kept = p ? was.slice(p.to, c.from) : "";
    if (p && !kept.includes("\n") && count(kept) <= 2 && kept.length < Math.min(size(p), size(c)) + 4) out.splice(-1, 1, ...join([p, c]));
    else out.push(c);
  }
  // A line with only scraps of the old one left in it.
  const lines: Change[][] = [];
  for (const c of out) { const l = lines[lines.length - 1], p = l?.[l.length - 1]; if (l && p && !was.slice(p.to, c.from).includes("\n")) l.push(c); else lines.push([c]); }
  return lines.flatMap((l) => {
    const first = l[0], last = l[l.length - 1];
    if (!first || !last || l.length < 3) return l;
    const all = last.to - first.from, gone = l.reduce((n, c) => n + c.to - c.from, 0);
    return all - gone < all * 0.4 ? join(l) : l;
  });
}

/** `text` with the changes made. */
export function made(text: string, changes: readonly Change[], from = 0, to = text.length): string {
  let out = "", at = from;
  for (const c of changes) { out += text.slice(at, c.from) + c.insert; at = c.to; }
  return out + text.slice(at, to);
}
export const wordCount = count;
