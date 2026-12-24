// Settle conflicts: where the conflicts of a text are, which of them are the same on
// both sides, what a choice leaves, and what each side did to the original. Pure, and only line by line, so it works the same
// for Windows line ends (the Editor's text has none of them) and for very long files.
import { changedParts, type DiffRow, diffLines } from "../diff";

/** How long git makes its marks, unless a file's attributes say otherwise. */
export const MARK = 7;

/** One conflict, by the numbers (from 1) of its marked lines. `base` is there in the style that also keeps the original. */
export interface Conflict {
  start: number;
  base: number | null;
  mid: number;
  end: number;
  /** What follows the marks: a branch, a commit, or nothing. */
  first: string;
  original: string;
  second: string;
  /** More than one line of equals signs, and nothing to tell which of them parts the sides: no choice is offered. */
  unsure?: true;
}
export interface Found {
  conflicts: Conflict[];
  /** Lines that look like marks and belong to no conflict: one was half taken out, or the text is about them. */
  stray: number[];
}

type Kind = "<" | "|" | "=" | ">";
/** A marked line: the sign `size` times, then the end or a space. `=` stands alone. */
function markOf(line: string, size: number): Kind | null {
  const c = line[0];
  if (c !== "<" && c !== "|" && c !== "=" && c !== ">") return null;
  for (let i = 1; i < size; i++) if (line[i] !== c) return null;
  if (line[size] === c) return null;
  return c === "=" ? (line.length === size ? c : null) : line.length === size || line[size] === " " ? c : null;
}
const label = (line: string, size: number): string => line.slice(size).trim();

export interface Knows {
  /** Whether `lines` stand together in the whole version of the first or the second side. */
  first(lines: readonly string[]): boolean;
  second(lines: readonly string[]): boolean;
}

/**
 * Every conflict of a text. A line in one of the sides may look like a mark itself (a heading underlined with seven equals
 * signs): then `knows`, the two whole versions, says which line is the real one, and without it that is not known (`unsure`).
 */
export function findConflicts(lines: Iterable<string>, size = MARK, knows?: Knows): Found {
  const marks: { n: number; kind: Kind; text: string }[] = [], all: string[] | null = knows ? [] : null;
  let n = 0;
  for (const text of lines) { n++; all?.push(text); const kind = markOf(text, size); if (kind) marks.push({ n, kind, text }); }
  const conflicts: Conflict[] = [], used = new Set<number>();
  for (let i = 0; i < marks.length; i++) {
    const s = marks[i];
    if (s?.kind !== "<") continue;
    // Up to the next one that begins. A mark left over from before is followed by a whole conflict of its own.
    let stop = marks.length;
    for (let k = i + 1; k < marks.length; k++) if (marks[k]?.kind === "<") { stop = k; break; }
    let part = marks.slice(i + 1, stop);
    if (!part.some((m) => m.kind === ">") && knows && stop < marks.length) part = marks.slice(i + 1); // the next "beginning" may be words of this one
    const picked = pick(s.n, part, all, knows);
    if (!picked) continue;
    const { base, mid, end } = picked;
    conflicts.push({ start: s.n, base: base?.n ?? null, mid: mid.n, end: end.n, first: label(s.text, size), original: base ? label(base.text, size) : "", second: label(end.text, size), ...(picked.unsure ? { unsure: true as const } : {}) });
    i = marks.indexOf(end);
  }
  for (const c of conflicts) for (const m of marks) if (m.n >= c.start && m.n <= c.end) used.add(m.n);
  // Equals signs alone are how a heading is underlined.
  return { conflicts, stray: marks.filter((m) => m.kind !== "=" && !used.has(m.n)).map((m) => m.n) };
}

type Mark = { n: number; kind: Kind; text: string };
const MOST_TRIES = 200;
interface Picked { base: Mark | null; mid: Mark; end: Mark; unsure?: true }
function pick(start: number, part: readonly Mark[], all: readonly string[] | null, knows?: Knows): Picked | null {
  const bases = part.filter((m) => m.kind === "|"), mids = part.filter((m) => m.kind === "="), ends = part.filter((m) => m.kind === ">");
  let plain: Picked | null = null, tries = 0;
  for (const end of ends) for (const mid of mids) {
    if (mid.n > end.n) break;
    const base = bases.find((b) => b.n < mid.n) ?? null, one: Picked = { base, mid, end };
    plain ??= mids.some((m) => m !== mid && m.n < end.n) ? { ...one, unsure: true } : one;
    if (!knows || !all || ++tries > MOST_TRIES) return plain;
    if (knows.first(all.slice(start, (base ?? mid).n - 1)) && knows.second(all.slice(mid.n, end.n - 1))) return one;
  }
  return plain;
}

/** How long the marks of a file are, from the first line the host says is one. */
export function markSize(line: string | undefined): number {
  const n = /^(?:<+|>+|\|+)(?= |$)/.exec(line ?? "")?.[0].length ?? 0;
  return n > 0 ? n : MARK;
}

// ------------------------------------------------------------------ the sides

export interface Sides { first: string[]; second: string[]; /** The original, where the marks keep it. */ base: string[] | null }
/** `line`: the text of line `n` (from 1). */
export function sidesOf(c: Conflict, line: (n: number) => string): Sides {
  const some = (from: number, to: number) => { const out: string[] = []; for (let n = from; n < to; n++) out.push(line(n)); return out; };
  return { first: some(c.start + 1, c.base ?? c.mid), base: c.base === null ? null : some(c.base + 1, c.mid), second: some(c.mid + 1, c.end) };
}

/** Both sides read the same, or would without their spaces and empty lines. */
export function sameSides(s: Sides): boolean {
  const bare = (x: readonly string[]) => x.join("").replace(/\s+/g, "");
  return bare(s.first) === bare(s.second);
}

export type Choice = "first" | "second" | "both";
export const kept = (s: Sides, choice: Choice): string[] => (choice === "first" ? s.first : choice === "second" ? s.second : [...s.first, ...s.second]);

/** What one side did to the original, in words, and the lines and words of it that are new. */
export interface Did {
  words: string;
  /** From 0, by line of the side: the whole line is new, or the part of it from-to. */
  lines: ReadonlyMap<number, readonly [number, number] | null>;
}
const count = (n: number): string => (n === 1 ? "1 line" : `${n.toLocaleString("en-US")} lines`);
export function whatItDid(base: readonly string[] | undefined, side: readonly string[]): Did {
  const lines = new Map<number, readonly [number, number] | null>();
  if (!base) return { words: side.length ? "" : "nothing here", lines };
  if (!side.length) return { words: base.length ? `took out ${count(base.length)}` : "nothing here", lines };
  if (!base.length) { side.forEach((_, i) => { lines.set(i, null); }); return { words: `added ${count(side.length)}`, lines }; }
  const rows: DiffRow[] = diffLines(base.join("\n"), side.join("\n")), parts = changedParts(rows);
  let added = 0, gone = 0;
  rows.forEach((r, i) => {
    if (r.kind === "del") gone++;
    if (r.kind !== "add") return;
    added++;
    lines.set((r.b ?? 1) - 1, parts.get(i) ?? null);
  });
  const words = !added && !gone ? "left as it was" : !gone ? `added ${count(added)}` : !added ? `took out ${count(gone)}` : `changed ${count(Math.max(added, gone))}`;
  return { words, lines };
}

// ------------------------------------------------------------------ the original, where the marks do not keep it

/** The whole versions of a file in conflict, as lines. */
export interface Versions { base: readonly string[]; first: readonly string[]; second: readonly string[] }
export const linesOf = (text: string): string[] => text.split(/\r\n?|\n/);
/** Longer texts than this are not searched: the conflicts show without what each side did. */
export const MOST_LINES = 600_000;
const NEAR = 6;

/** Where `part` stands in `whole` at or after `from`: the place whose neighbours read most like `before` and `after`. */
function place(part: readonly string[], whole: readonly string[], from: number, before: readonly string[], after: readonly string[]): number {
  let best = -1, most = -1;
  const all = 2 * (Math.min(NEAR, before.length) + Math.min(NEAR, after.length));
  for (let p = from; p + part.length <= whole.length; p++) {
    if (part.length && whole[p] !== part[0]) continue;
    let ok = true;
    for (let k = 1; k < part.length; k++) if (whole[p + k] !== part[k]) { ok = false; break; }
    if (!ok) continue;
    let near = 0;
    for (let k = 1; k <= NEAR && k <= before.length && p - k >= 0 && whole[p - k] === before[before.length - k]; k++) near += 2;
    for (let k = 0; k < NEAR && k < after.length && whole[p + part.length + k] === after[k]; k++) near += 2;
    if (p === 0 && !before.length) near++;
    if (near > most) { best = p; most = near; }
    if (all && near >= all) break;
  }
  return best;
}
/** Longer stretches with nothing in common are not lined up: which line became which would be a guess. */
const MOST_CELLS = 1_000_000;
/** Lines that stand once in both texts, in the same order in both: what a long text is lined up by. */
function anchors(base: readonly string[], whole: readonly string[], a0: number, a1: number, b0: number, b1: number): [number, number][] {
  const seen = new Map<string, [number, number, number, number]>(); // how often in the original and where, how often in the other and where
  for (let i = a0; i < a1; i++) { const s = seen.get(base[i] ?? ""); if (s) s[0]++; else seen.set(base[i] ?? "", [1, i, 0, -1]); }
  for (let i = b0; i < b1; i++) { const s = seen.get(whole[i] ?? ""); if (s) { s[2]++; s[3] = i; } }
  const pairs = [...seen.values()].filter((s) => s[0] === 1 && s[2] === 1).map((s): [number, number] => [s[1], s[3]]);
  // The longest run that keeps the order (they come in the order of the original).
  const ends: number[] = [], before = new Int32Array(pairs.length);
  pairs.forEach(([, b], i) => {
    let lo = 0, hi = ends.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if ((pairs[ends[mid] as number] as [number, number])[1] < b) lo = mid + 1; else hi = mid; }
    before[i] = lo ? ends[lo - 1] as number : -1;
    ends[lo] = i;
  });
  const out: [number, number][] = [];
  for (let i = ends.length ? ends[ends.length - 1] as number : -1; i >= 0; i = before[i] as number) out.push(pairs[i] as [number, number]);
  return out.reverse();
}

/** For each line of `whole` (and its end), where it stands in `base`; -1 where that can't be told. */
function atBase(base: readonly string[], whole: readonly string[]): { start: Int32Array; end: Int32Array } {
  // A boundary with lines taken out at it is a stretch of the original: `start` its beginning, `end` its end.
  const start = new Int32Array(whole.length + 1).fill(-1), end = new Int32Array(whole.length + 1).fill(-1);
  let a = 0, b = 0;
  start[0] = 0;
  const same = () => { end[b] = a; a++; b++; start[b] = a; };
  const gap = (a1: number, b1: number, split: boolean): void => {
    while (a < a1 && b < b1 && base[a] === whole[b]) same();
    let tail = 0;
    while (tail < a1 - a && tail < b1 - b && base[a1 - 1 - tail] === whole[b1 - 1 - tail]) tail++;
    const toA = a1 - tail, toB = b1 - tail;
    if (split && (toA - a) * (toB - b) > MOST_CELLS / 100) for (const [x, y] of anchors(base, whole, a, toA, b, toB)) { gap(x, y, false); same(); }
    if ((toA - a) * (toB - b) > MOST_CELLS) { a = toA; b = toB; start[b] = -1; } // whatever is in between stays unknown
    else {
      const from = a;
      for (const r of a === toA && b === toB ? [] : diffLines(base.slice(a, toA).join("\n"), whole.slice(b, toB).join("\n"))) {
        // Nothing at all is one empty line to the line diff.
        if (r.kind === "del") { if (toA > from) a++; } else if (r.kind === "ctx") { if (a < toA && b < toB) same(); else if (a < toA) a++; else if (b < toB) { end[b] = a; b++; start[b] = a; } }
        else if (b < toB) { end[b] = a; b++; start[b] = a; }
      }
    }
    while (a < a1 && b < b1) same();
  };
  gap(base.length, whole.length, true);
  end[b] = base.length;
  return { start, end };
}

const linedOf = new WeakMap<Versions, { one: ReturnType<typeof atBase>; two: ReturnType<typeof atBase> }>();
const lined = (v: Versions) => { let l = linedOf.get(v); if (!l) { l = { one: atBase(v.base, v.first), two: atBase(v.base, v.second) }; linedOf.set(v, l); } return l; };

/** The original of each conflict, from the three whole versions; undefined where it can't be told (the text was edited since). */
export function basesOf(found: readonly Conflict[], total: number, line: (n: number) => string, v: Versions): (string[] | undefined)[] {
  if (!found.length || v.base.length + v.first.length + v.second.length > MOST_LINES) return found.map(() => undefined);
  const { one, two } = lined(v);
  let fromFirst = 0, fromSecond = 0;
  return found.map((c, i) => {
    const s = sidesOf(c, line);
    if (s.base) return s.base;
    const before: string[] = [], after: string[] = [];
    for (let n = c.start - 1; n > (found[i - 1]?.end ?? 0) && before.length < NEAR; n--) before.unshift(line(n));
    for (let n = c.end + 1; n < (found[i + 1]?.start ?? total + 1) && after.length < NEAR; n++) after.push(line(n));
    const p = place(s.first, v.first, fromFirst, before, after), q = place(s.second, v.second, fromSecond, before, after);
    if (p < 0 || q < 0) return undefined;
    fromFirst = p + s.first.length; fromSecond = q + s.second.length;
    const from = Math.min(one.start[p] ?? -1, two.start[q] ?? -1), to = Math.max(one.end[fromFirst] ?? -1, two.end[fromSecond] ?? -1);
    return from >= 0 && to >= from && (one.end[fromFirst] ?? -1) >= 0 && (two.end[fromSecond] ?? -1) >= 0 ? v.base.slice(from, to) : undefined;
  });
}
/** Whether `part` stands together somewhere in `whole`. */
export const holds = (whole: readonly string[]) => (part: readonly string[]): boolean => place(part, whole, 0, [], []) >= 0;
