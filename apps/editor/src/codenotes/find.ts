// Code kept in a note (Labs, `labsCodeNotes`): where the kept lines are in the file as it reads now. Lines in, a place out: no
// view, nothing read or stored, so the worker and the tests share it.
//
// In this order: the very lines where they were; the very lines somewhere else; and, when they have changed, the stretch that
// still holds the most of them, near the old place or in the part of the same name. The ends of that stretch are the kept first
// and last lines where these still stand, else the lines that took their place. When too little is left, the code is gone: a
// note that shows the wrong lines is worse than one that says it can't find them.
//
// A line is compared without the space at its end and without characters that can't be seen: a note keeps neither.
import { telling } from "../comments/anchor";
import { defsIn } from "../names/scan";

export interface Kept { /** From 1, as the note says. */ line: number; to: number; text: string }
export type Found =
  | { state: "same" }
  | { state: "moved"; line: number; to: number }
  /** `text` is cut after MAX_TEXT_LINES lines; `line` and `to` always say the whole stretch. */
  | { state: "changed"; line: number; to: number; text: string }
  | { state: "gone" };

export const MAX_TEXT_LINES = 400;
/** How far up and down from the old place a stretch that changed is looked for with little left of it. */
const NEAR = 400;
/** How much of the kept lines must still be there: near the old place, and anywhere else in the file. */
const ENOUGH = 0.34, ENOUGH_FAR = 0.6;
/** What a part of the same name is worth beside that. */
const NAMED = 0.3;
/** Two lines that share this much of their words are one line that was changed; at an end, with the same indent, less will do. */
const ALIKE = 0.5, ALIKE_AT_END = 0.3;
/** A file longer than this is not read for its names, only for its lines. */
const MAX_NAMED = 512 * 1024;
/** A lone changed line is looked for this near. */
const BESIDE = 30;

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is being looked for
const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f\u2028\u2029]/g;
const plain = (line: string): string => line.replace(UNSEEN, "").trimEnd();

/** A file ready to be looked in, once for all the code kept from it. */
export interface FileLines {
  path: string; text: string;
  /** The lines as they are compared. */
  lines: readonly string[];
  /** Where each line stands, by how it reads, and by how it reads without its indent. */
  exact: ReadonlyMap<string, readonly number[]>; loose: ReadonlyMap<string, readonly number[]>;
  /** The lines each named part starts on, by its name. */
  parts(): ReadonlyMap<string, readonly number[]>;
}

export const linesOf = (text: string): string[] => text.replace(/^\ufeff/, "").split(/\r\n?|\n/).map(plain);

function placesOf(lines: readonly string[], key: (line: string) => string): Map<string, number[]> {
  const out = new Map<string, number[]>();
  lines.forEach((l, i) => { const k = key(l), had = out.get(k); if (had) had.push(i); else out.set(k, [i]); });
  return out;
}

/** The names defined in `text`, with the line (from 0) each is on. */
export function named(path: string, text: string): { name: string; at: number; local?: boolean }[] {
  const out: { name: string; at: number; local?: boolean }[] = [];
  let at = 0, p = 0;
  for (const d of [...defsIn(path, text)].sort((a, b) => a.from - b.from)) {
    for (let nl = text.indexOf("\n", p); nl >= 0 && nl < d.from; nl = text.indexOf("\n", p)) { at++; p = nl + 1; }
    out.push({ name: d.name, at, ...(d.local ? { local: true } : {}) });
  }
  return out;
}

export function fileLines(path: string, raw: string): FileLines {
  const lines = linesOf(raw), text = lines.join("\n");
  let parts: Map<string, number[]> | null = null;
  return {
    path, text, lines, exact: placesOf(lines, (l) => l), loose: placesOf(lines, (l) => l.trim()),
    parts() {
      if (parts) return parts;
      parts = new Map();
      for (const { name, at } of text.length > MAX_NAMED ? [] : named(path, text)) { const had = parts.get(name); if (had) had.push(at); else parts.set(name, [at]); }
      return parts;
    },
  };
}

const COMMENT = /^\s*(\/\/|\/\*|\*|#(?!\[)|--|<!--|"""|''')/;
const LEADING = /^\s*(?:(?:export|default|public|private|protected|internal|static|final|abstract|override|readonly|async|function|const|let|var|def|fn|func|pub|get|set)\s+)*(#?[\p{L}_$][\p{L}\p{N}_$]*)\s*[(<=:]/u;

/** The first line of code among `lines`, past what is written over it, from 0; -1 for none. */
export const firstCode = (lines: readonly string[]): number => lines.findIndex((l) => telling(l) && !COMMENT.test(l));

/** The part the kept lines are, by the name on their first line of code, and which of the lines that is. */
function partOf(path: string, kept: readonly string[]): { name: string; at: number } | null {
  const at = firstCode(kept);
  if (at < 0) return null;
  // A method taken out of its class reads as no definition by itself: then the word it starts with.
  const name = named(path, kept.join("\n")).find((d) => d.at === at)?.name ?? LEADING.exec(kept[at] ?? "")?.[1];
  return name ? { name, at } : null;
}

const indentOf = (line: string): string => /^\s*/.exec(line)?.[0] ?? "";
const wordsOf = (line: string): Set<string> => new Set(line.match(/[\p{L}\p{N}_$]+/gu) ?? []);
/** How many of their words two lines share, from 0 to 1. */
function alike(a: string, b: string): number {
  const x = wordsOf(a), y = wordsOf(b);
  if (!x.size || !y.size) return a.trim() === b.trim() ? 1 : 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return (2 * both) / (x.size + y.size);
}

/** A kept line (`i`) that stands at a line of the file (`j`), both from 0. */
interface Pair { i: number; j: number }

/** The longest run of pairs that go down both texts together. */
function inOrder(pairs: readonly Pair[]): Pair[] {
  const ends: number[] = [], before: number[] = [];
  pairs.forEach((p, n) => {
    let lo = 0, hi = ends.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if ((pairs[ends[mid] ?? 0]?.j ?? 0) < p.j) lo = mid + 1; else hi = mid; }
    before[n] = lo ? ends[lo - 1] ?? -1 : -1;
    ends[lo] = n;
  });
  const out: Pair[] = [];
  for (let n = ends.at(-1) ?? -1; n >= 0; n = before[n] ?? -1) { const p = pairs[n]; if (p) out.push(p); }
  return out.reverse();
}

/** The stretch of the file between lines `from` and `to` (from 0) that holds the most of the kept lines, and how much that is. */
function densest(file: FileLines, kept: readonly string[], start: number, from: number, to: number): { pairs: Pair[]; share: number } | null {
  const need = new Map<string, number[]>();
  kept.forEach((l, i) => { if (telling(l)) { const k = l.trim(), had = need.get(k); if (had) had.push(i); else need.set(k, [i]); } });
  // A long line says more than a short one, and one that stands all over the file says little about where this is.
  const weigh = (k: string) => Math.min(1, k.length / 16) / Math.max(1, file.loose.get(k)?.length ?? 0);
  let total = 0;
  const hits: { j: number; k: string }[] = [];
  for (const [k, at] of need) {
    total += weigh(k) * at.length;
    for (const j of file.loose.get(k) ?? []) if (j >= from && j < to) hits.push({ j, k });
  }
  if (!hits.length) return null;
  hits.sort((a, b) => a.j - b.j);
  const height = Math.ceil(kept.length * 1.5) + 20, have = new Map<string, number>();
  let sum = 0, right = 0, best = { sum: 0, off: Infinity, a: 0, b: 0 };
  hits.forEach((h, left) => {
    for (let r = hits[right]; r && r.j < h.j + height; r = hits[++right]) {
      const n = (have.get(r.k) ?? 0) + 1;
      have.set(r.k, n);
      if (n <= (need.get(r.k)?.length ?? 0)) sum += weigh(r.k);
    }
    const off = Math.abs(h.j - (need.get(h.k)?.[0] ?? 0) - start);
    if (sum > best.sum + 1e-9 || (sum > best.sum - 1e-9 && off < best.off)) best = { sum, off, a: left, b: right };
    const n = (have.get(h.k) ?? 1) - 1;
    have.set(h.k, n);
    if (n < (need.get(h.k)?.length ?? 0)) sum -= weigh(h.k);
  });
  const here = hits.slice(best.a, best.b), times = new Map<string, number>();
  for (const h of here) times.set(h.k, (times.get(h.k) ?? 0) + 1);
  let pairs = inOrder(here.flatMap(({ j, k }) => { const at = need.get(k) ?? []; return at.length === 1 && times.get(k) === 1 ? [{ i: at[0] ?? 0, j }] : []; }).sort((a, b) => a.i - b.i));
  if (!pairs.length) {
    // Every line of it stands more than once: taken in turn.
    let after = -1;
    for (const h of here) { const i = (need.get(h.k) ?? []).find((n) => n > after); if (i !== undefined) { pairs.push({ i, j: h.j }); after = i; } }
    if (!pairs.length) pairs = here.slice(0, 1).map((h) => ({ i: need.get(h.k)?.[0] ?? 0, j: h.j }));
  }
  return { pairs, share: total ? best.sum / total : 0 };
}

/** From the lines that still stand, the whole stretch (from 0, both ends included). */
function ends(file: FileLines, kept: readonly string[], pairs: readonly Pair[], start: number): { from: number; to: number } {
  const first = pairs[0] ?? { i: 0, j: 0 }, last = pairs.at(-1) ?? first, { lines } = file, end = kept.length - 1;
  /** Whether line `j` is indented as kept line `i` was, seen from a line that stands. */
  const level = (i: number, j: number, by: Pair): boolean => indentOf(lines[j] ?? "").length - indentOf(kept[i] ?? "").length === indentOf(lines[by.j] ?? "").length - indentOf(kept[by.i] ?? "").length;
  const changed = (i: number, j: number, by: Pair): boolean => !!lines[j]?.trim() && alike(kept[i] ?? "", lines[j] ?? "") >= (level(i, j, by) ? ALIKE_AT_END : ALIKE);
  /** The kept end line `i` as it still stands, looking away from a line that stands, until the block it is in is left. */
  const standing = (i: number, by: Pair, dir: 1 | -1, reach: number): number | null => {
    const want = kept[i]?.trim();
    for (let j = by.j + dir, n = 0; n < reach && j >= 0 && j < lines.length; j += dir, n++) {
      const l = lines[j] ?? "";
      if (!l.trim()) continue;
      if (l.trim() === want && level(i, j, by)) return j;
      if (indentOf(l).length < indentOf(kept[i] ?? "").length + indentOf(lines[by.j] ?? "").length - indentOf(kept[by.i] ?? "").length) return null;
    }
    return null;
  };

  let from = first.j;
  if (first.i > 0) {
    // Nothing above it moved, so what was changed was changed in place.
    if (first.j - first.i === start) from = start;
    else {
      const still = standing(0, first, -1, first.i + 10);
      if (still !== null) from = still;
      else for (let j = Math.max(0, first.j - first.i - 3); j < first.j; j++) if (Array.from({ length: first.i }, (_, i) => i).some((i) => changed(i, j, first))) { from = j; break; }
    }
  }
  let to = last.j;
  if (last.i < end) {
    const still = standing(end, last, 1, end - last.i + MAX_TEXT_LINES);
    if (still !== null) to = still;
    else for (let j = Math.min(lines.length - 1, last.j + end - last.i + 3); j > last.j; j--) if (Array.from({ length: end - last.i }, (_, n) => last.i + 1 + n).some((i) => changed(i, j, last))) { to = j; break; }
  }
  return { from: Math.min(from, to), to };
}

/** The changed lines, or null when too little of them is left to be sure. `near`: look no further than around the old place. */
function changedPlace(file: FileLines, kept: readonly string[], start: number, near?: number): { from: number; to: number; share: number } | null {
  const { lines } = file, best: { score: number; from: number; to: number; share: number }[] = [];
  const add = (pairs: readonly Pair[], share: number, more = 0) => { best.push({ score: share + more, share, ...ends(file, kept, pairs, start) }); };
  const around = (at: number, reach: number) => densest(file, kept, at, Math.max(0, at - reach), Math.min(lines.length, at + kept.length + reach));
  const close = around(start, near ?? NEAR);
  if (close && close.share >= ENOUGH) add(close.pairs, close.share);
  if (near !== undefined) return best[0] ?? null;

  const part = partOf(file.path, kept);
  for (const j of [...(part ? file.parts().get(part.name) ?? [] : [])].sort((a, b) => Math.abs(a - start) - Math.abs(b - start)).slice(0, 4)) {
    if (!part) break;
    // Its name is on the line it was on: that pair holds whatever else is left.
    const at = { i: part.at, j }, rest = densest(file, kept, j - part.at, Math.max(0, j - part.at - 10), Math.min(lines.length, j + kept.length * 2 + 20));
    const pairs = [...(rest?.pairs.filter((p) => p.i < at.i && p.j < at.j) ?? []), at, ...(rest?.pairs.filter((p) => p.i > at.i && p.j > at.j) ?? [])];
    add(pairs, rest?.share ?? 0, NAMED);
  }
  if (!best.length) {
    const far = densest(file, kept, start, 0, lines.length);
    if (far && far.share >= ENOUGH_FAR) add(far.pairs, far.share);
  }
  if (!best.length) {
    // A line or two, all of it changed: the line beside the old place that reads most like the first of them.
    const i = kept.findIndex(telling);
    let most = 0.6, at = -1;
    for (let d = 0; i >= 0 && d <= BESIDE; d++) for (const j of d ? [start + i - d, start + i + d] : [start + i]) {
      const has = j >= 0 && j < lines.length ? alike(kept[i] ?? "", lines[j] ?? "") : 0;
      if (has > most || (has === most && at < 0)) { most = has; at = j; }
    }
    if (at >= 0 && kept.filter(telling).length <= 3) add([{ i, j: at }], most);
  }
  // The first of equals: what is nearest was added first.
  return best.reduce<(typeof best)[number] | null>((top, b) => (top && top.score >= b.score ? top : b), null);
}

/** Where `kept` is in `file` now, and what it says there when that is not what the note says. */
export function findCode(file: FileLines, kept: Kept): Found {
  const all = linesOf(kept.text), a = all.findIndex((l) => l.trim());
  if (a < 0) return { state: "gone" };
  let b = all.length;
  while (!all[b - 1]?.trim()) b--;
  const want = all.slice(a, b), start = kept.line - 1 + a, { lines } = file;
  const stands = (i: number): boolean => i >= 0 && want.every((l, n) => lines[i + n] === l);
  const moved = (i: number): Found => (i === kept.line - 1 && i + want.length === kept.to ? { state: "same" } : { state: "moved", line: i + 1, to: i + want.length });
  if (stands(start)) return moved(start);
  const copies = (file.exact.get(want[0] ?? "") ?? []).filter(stands);
  if (copies.length === 1) return moved(copies[0] ?? 0);
  if (copies.length) {
    // The same lines stand in several places, and none of them is the old one: this one was changed where it was, or moved.
    const here = changedPlace(file, want, start, want.length + 10);
    if (!here || here.share < ENOUGH_FAR || stands(here.from)) return moved(copies.reduce((x, y) => (Math.abs(y - start) < Math.abs(x - start) ? y : x)));
    return changed(file, here);
  }
  const now = changedPlace(file, want, start);
  return now ? changed(file, now) : { state: "gone" };
}

function changed({ lines }: FileLines, { from, to }: { from: number; to: number }): Found {
  while (from < to && !lines[from]?.trim()) from++;
  while (to > from && !lines[to]?.trim()) to--;
  return { state: "changed", line: from + 1, to: to + 1, text: lines.slice(from, Math.min(to + 1, from + MAX_TEXT_LINES)).join("\n") };
}
