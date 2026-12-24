// Code help (Labs, `labsCode`): places in a text, and the one edit between two versions of it. Pure.
import type { Pos, Range, TextChange } from "./types";

/** The offsets where lines start. Lines end with \n here: the Editor's text always does. */
export function lineStarts(text: string): number[] {
  const out = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) out.push(i + 1);
  return out;
}
export function posAt(starts: readonly number[], offset: number): Pos {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if ((starts[mid] ?? 0) <= offset) lo = mid; else hi = mid - 1; }
  return { line: lo, col: offset - (starts[lo] ?? 0) };
}
/** Clamped to the text, as the protocol asks: a column past the end of a line is the end of that line. */
export function offsetAt(text: string, starts: readonly number[], pos: Pos): number {
  if (pos.line >= starts.length) return text.length;
  const from = starts[Math.max(0, pos.line)] ?? 0, next = starts[pos.line + 1];
  return Math.min(from + Math.max(0, pos.col), next === undefined ? text.length : next - 1);
}
export const comparePos = (a: Pos, b: Pos): number => a.line - b.line || a.col - b.col;

const LOW = (c: number) => c >= 0xdc00 && c <= 0xdfff;
/** The smallest single replacement that turns `a` into `b`, never cutting a character of two units in half; null when they are the same. */
export function spliceOf(a: string, b: string): { from: number; to: number; insert: string } | null {
  if (a === b) return null;
  const max = Math.min(a.length, b.length);
  let head = 0;
  while (head < max && a.charCodeAt(head) === b.charCodeAt(head)) head++;
  if (head && (LOW(a.charCodeAt(head)) || LOW(b.charCodeAt(head)))) head--;
  let tail = 0;
  while (tail < max - head && a.charCodeAt(a.length - 1 - tail) === b.charCodeAt(b.length - 1 - tail)) tail++;
  if (tail && LOW(a.charCodeAt(a.length - tail))) tail--;
  return { from: head, to: a.length - tail, insert: b.slice(head, b.length - tail) };
}

/** A replaced range, before and after: enough to move other places along with it. */
export interface Moved { from: Pos; to: Pos; end: Pos }
export function movePos(p: Pos, m: Moved, after: boolean): Pos {
  if (comparePos(p, m.from) < 0 || (!after && comparePos(p, m.from) === 0)) return p;
  if (comparePos(p, m.to) < 0) return after ? m.end : m.from; // inside what was replaced
  return p.line === m.to.line ? { line: m.end.line, col: m.end.col + p.col - m.to.col } : { line: p.line + m.end.line - m.to.line, col: p.col };
}
export const moveRange = (r: Range, m: Moved): Range => {
  const from = movePos(r.from, m, true), to = movePos(r.to, m, false);
  return comparePos(from, to) > 0 ? { from: to, to } : { from, to };
};

/** `text` with `changes` made: all of them are places in `text` itself, as the protocol gives them. */
export function applyChanges(text: string, changes: readonly TextChange[]): string {
  const starts = lineStarts(text);
  const edits = changes.map((c, i) => ({ from: offsetAt(text, starts, c.range.from), to: offsetAt(text, starts, c.range.to), text: c.text, i })).sort((a, b) => a.from - b.from || a.i - b.i);
  let out = "", at = 0;
  for (const e of edits) {
    if (e.from < at) throw new Error("The changes overlap.");
    out += text.slice(at, e.from) + e.text;
    at = Math.max(e.from, e.to);
  }
  return out + text.slice(at);
}

/** Places in a text that has since had one stretch replaced. An edit that touches that stretch is left out. */
export function carry<T extends { from: number; to: number }>(edits: readonly T[], before: string, now: string): T[] {
  const s = spliceOf(before, now);
  if (!s) return [...edits];
  const by = s.insert.length - (s.to - s.from);
  return edits.flatMap((e) => (e.to < s.from || (e.to === s.from && e.from < e.to) ? [e] : e.from >= s.to && e.from > s.from ? [{ ...e, from: e.from + by, to: e.to + by }] : []));
}

/** Where the "(" of the call around `at` is, looking back at most `far` characters; null when there is none. Texts in quotes on one line are skipped. */
export function callAt(text: string, at: number, far = 4000): number | null {
  let depth = 0;
  for (let i = at - 1; i >= Math.max(0, at - far); i--) {
    const c = text[i] ?? "";
    if (c === '"' || c === "'" || c === "`") {
      let j = i - 1;
      while (j >= 0 && text[j] !== "\n" && (text[j] !== c || text[j - 1] === "\\")) j--;
      if (text[j] === c) i = j; // an apostrophe on its own is only a sign
    } else if (c === ")" || c === "]" || c === "}") depth++;
    else if (c === "(" || c === "[" || c === "{") { if (depth) depth--; else if (c === "(") return i; }
  }
  return null;
}
