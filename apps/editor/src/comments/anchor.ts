// Comments on a line (Labs, `labsComments`): what a comment remembers of the lines it is about, and finding them again in a text
// that is not the same one: a teammate's copy, or this one after more work. Lines in, places out: no view, nothing stored.
//
// The rule behind every choice here: a comment on the wrong line is worse than one on no line. So the words of the line must be
// there, and where the same words stand more than once, or say little by themselves (a lone bracket), the lines around them decide.
// When they do not, the answer is null, and the comment is listed with its quoted line instead.

export interface Anchor {
  /** Where the lines stood when the comment was written, from 1: only says which of two equal places is nearer. */
  line: number;
  to: number;
  /** The lines themselves, joined by line breaks, at most MAX_QUOTE long. */
  quote: string;
  /** The quote stops before the lines do. */
  cut?: true;
  /** The nearest lines with words in them before and after, nearest first, without their indent and at most MAX_NEAR long. */
  above: string[];
  below: string[];
  /** The quoted lines stood in the file only once. */
  alone: boolean;
}
export interface Place { line: number; to: number }

export const MAX_QUOTE = 400;
export const NEAR_LINES = 3;
export const MAX_NEAR = 80;
/** Lines looked through on each side for lines with words in them. */
const REACH = 12;
/** Nearest lines with words that are compared with the remembered ones, so a new line in between does no harm. */
const WINDOW = NEAR_LINES + 2;
/** How much of what was around the line must still be around it, where the words alone do not decide. */
const ENOUGH = 0.34;
/** Places looked at closely, over all comments of a file together, and for one of them. */
const MAX_LOOKS = 200_000, MAX_PLACES = 2_000;
/** A quote that was cut in its first line is matched by its beginning, which has to be this long to mean anything. */
const MIN_PREFIX = 40;

const bare = (line: string): string => (line.endsWith("\r") ? line.slice(0, -1) : line);
/** Never half of an emoji. */
const clip = (s: string, n: number): string => { const t = s.slice(0, n); return s.length > n && /[\uD800-\uDBFF]$/.test(t) ? t.slice(0, -1) : t; };
export const near = (line: string): string => clip(line.trim(), MAX_NEAR);
/** Whether a line says something by itself: three letters or figures, not a bracket or a comma. */
export const telling = (line: string): boolean => (line.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 3;

/** The nearest lines with words before (`dir` -1) or after line index `i`. */
function around(lines: readonly string[], i: number, dir: 1 | -1, want: number, skip?: (line: string) => boolean): string[] {
  const out: string[] = [];
  for (let k = 1; k <= REACH && out.length < want; k++) {
    const l = lines[i + dir * k];
    if (l === undefined) break;
    const n = near(bare(l));
    if (n && !skip?.(l)) out.push(n);
  }
  return out;
}

/**
 * What to remember of lines `from` to `to` (from 1). Empty lines at the ends are left off; null when nothing else is there.
 * `skip` leaves a line around them out of what is remembered (one that may hold a password).
 */
export function capture(lines: readonly string[], from: number, to: number, skip?: (line: string) => boolean): Anchor | null {
  let a = Math.max(1, Math.min(from, to)), b = Math.min(lines.length, Math.max(from, to));
  while (a <= b && !(lines[a - 1] ?? "").trim()) a++;
  while (b >= a && !(lines[b - 1] ?? "").trim()) b--;
  if (a > b) return null;
  let whole = "";
  for (let i = a; i <= b && whole.length <= MAX_QUOTE; i++) whole += (i > a ? "\n" : "") + bare(lines[i - 1] ?? "");
  let quote = clip(whole, MAX_QUOTE);
  // A cut just before a line begins says nothing about that line.
  if (quote !== whole) quote = quote.replace(/\n\s*$/, "");
  const cut = quote !== whole;
  const anchor: Anchor = { line: a, to: b, quote, ...(cut ? { cut: true as const } : {}), above: around(lines, a - 1, -1, NEAR_LINES, skip), below: around(lines, b - 1, 1, NEAR_LINES, skip), alone: true };
  let same = 0;
  const key = keyOf(anchor, false);
  for (let i = 0; i < lines.length && same < 2; i++) if (fits(lines, i, key)) same++;
  return { ...anchor, alone: same < 2 };
}

interface Key { first: string; /** The first line is itself only a beginning. */ prefix: boolean; rest: string[]; cut: boolean; loose: boolean }
function keyOf(a: Pick<Anchor, "quote" | "cut">, loose: boolean): Key {
  const all = a.quote.split("\n").map(bare), shape = loose ? all.map((l, i) => (a.cut && i === all.length - 1 ? l.trimStart() : l.trim())) : all;
  return { first: shape[0] ?? "", prefix: !!a.cut && shape.length === 1, rest: shape.slice(1), cut: !!a.cut, loose };
}
const shaped = (line: string, loose: boolean): string => (loose ? line.trim() : bare(line));

/** Whether the quoted lines stand from line index `i` on. */
function fits(lines: readonly string[], i: number, k: Key): boolean {
  const l = lines[i];
  if (l === undefined || (k.prefix ? !shaped(l, k.loose).startsWith(k.first) : shaped(l, k.loose) !== k.first)) return false;
  return k.rest.every((want, n) => {
    const line = lines[i + 1 + n];
    if (line === undefined) return false;
    const has = shaped(line, k.loose);
    return k.cut && n === k.rest.length - 1 ? has.startsWith(want) : has === want;
  });
}

const weightOf = (line: string, k: number): number => (NEAR_LINES - k) * (telling(line) ? 1 : 0.25);

/** Where one side of a place agrees with what was remembered of it: how much, and whether a line that says something does. */
function agrees(want: readonly string[], has: readonly string[]): { sum: number; said: boolean } {
  let sum = 0, said = false;
  for (const [k, l] of want.entries()) if (has.includes(l)) { sum += weightOf(l, k); said ||= telling(l); }
  return { sum, said };
}

/** The place among `at` that these lines are, or null when that is not sure. `height`: how many lines the comment is about. */
function choose(lines: readonly string[], at: readonly number[], a: Anchor, height: number, sides: Map<number, string[]>): number | null {
  if (!at.length) return null;
  const says = telling(a.quote);
  // Its words stood here once and stand here once: that is the line, wherever it went.
  if (at.length === 1 && a.alone && says) return at[0] ?? null;
  const total = [...a.above.entries(), ...a.below.entries()].reduce((n, [k, l]) => n + weightOf(l, k), 0);
  if (!total) return at.includes(a.line - 1) ? a.line - 1 : null;
  const needsWords = [...a.above, ...a.below].some(telling);
  const side = (i: number, dir: 1 | -1): string[] => {
    const key = dir * (i + 1), had = sides.get(key);
    if (had) return had;
    const got = around(lines, i, dir, WINDOW);
    sides.set(key, got);
    return got;
  };
  let best: number | null = null, score = 0;
  for (const i of at) {
    const up = agrees(a.above, side(i, -1)), down = agrees(a.below, side(i + height - 1, 1)), part = (up.sum + down.sum) / total;
    if (part < ENOUGH || (needsWords && !up.said && !down.said)) continue;
    const nearer = best !== null && Math.abs(i + 1 - a.line) < Math.abs(best + 1 - a.line);
    if (best === null || part > score + 1e-9 || (part > score - 1e-9 && nearer)) { best = i; score = part; }
  }
  return best;
}

/** At most `max` of the places in `at` (in order), those nearest to `line`. */
function nearest(at: readonly number[], line: number, max: number): readonly number[] {
  if (at.length <= max) return at;
  let lo = 0, hi = at.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if ((at[mid] ?? 0) < line - 1) lo = mid + 1; else hi = mid; }
  const from = Math.max(0, Math.min(at.length - max, lo - (max >> 1)));
  return at.slice(from, from + max);
}

/**
 * Where each anchor's lines stand in `lines`, or null where they do not. The file is read through once for all of them (twice
 * when some are not there as they were: then the same words with another indent count too).
 */
export function locateAll(lines: readonly string[], anchors: readonly Anchor[]): (Place | null)[] {
  const out: (Place | null)[] = anchors.map(() => null), max = Math.min(MAX_PLACES, Math.max(20, Math.floor(MAX_LOOKS / Math.max(1, anchors.length))));
  const sides = new Map<number, string[]>();
  let left = [...anchors.keys()];
  for (const loose of [false, true]) {
    const keys = new Map<number, Key>(), whole = new Map<string, number[]>(), parts = new Map<number, Set<string>>(), found = new Map<string, number[]>();
    for (const n of left) {
      const a = anchors[n];
      if (!a?.quote.trim() || (loose && !telling(a.quote))) continue;
      const k = keyOf(a, loose);
      if (k.prefix && k.first.length < MIN_PREFIX) continue;
      keys.set(n, k);
      if (k.prefix) parts.set(k.first.length, (parts.get(k.first.length) ?? new Set()).add(k.first));
      else whole.set(k.first, []);
    }
    if (!keys.size) break;
    for (let i = 0; i < lines.length; i++) {
      const l = shaped(lines[i] ?? "", loose);
      whole.get(l)?.push(i);
      for (const [size, set] of parts) if (l.length >= size) { const p = l.slice(0, size); if (set.has(p)) { const had = found.get(p); if (had) had.push(i); else found.set(p, [i]); } }
    }
    for (const [n, k] of keys) {
      const a = anchors[n];
      if (!a) continue;
      const first = (k.prefix ? found.get(k.first) : whole.get(k.first)) ?? [];
      const at = nearest(first, a.line, max).filter((i) => fits(lines, i, k)), i = choose(lines, at, a, Math.max(1, a.to - a.line + 1), sides);
      if (i !== null) out[n] = { line: i + 1, to: i + 1 + k.rest.length };
    }
    left = left.filter((n) => out[n] === null);
    if (!left.length) break;
  }
  return out;
}

export const locate = (lines: readonly string[], anchor: Anchor): Place | null => locateAll(lines, [anchor])[0] ?? null;

/** Whether the text now at a place still begins as the comment quoted it, its indent aside. */
export const stillSays = (text: string, a: Pick<Anchor, "quote" | "cut">): boolean => {
  const k = keyOf(a, true), now = text.split("\n")[0]?.trim() ?? "";
  return k.prefix ? now.startsWith(k.first) : now === k.first;
};
