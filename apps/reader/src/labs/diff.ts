// "What changed between two PDFs" (Labs, `labsCompare`): two reading models in, the changes a person would call changes out.
// Passages are lined up first (identical ones wherever they went, then edited ones with the passage they grew from), and only
// then are the words inside an edited pair compared. What the layout did is never a change: line and page breaks, hyphens at
// a line's end, spacing, ligatures, curly quotes, dashes, page numbers, running heads and contents lines' page numbers.
// Bounded: it lets the pane breathe, prunes pairs that cannot match, and says so when it left something out. No DOM, no SDK.
import type { ReadingModel } from "../reading/model";
import { breather, partAt, unitsOf, type Unit, type WorkOptions } from "./units";

export type SegmentKind = "same" | "del" | "ins";
export interface Segment { kind: SegmentKind; text: string }
/** A changed passage on one side: where it starts there, its text, and the changed words as offsets into that text. */
export interface Side { page: number; label: string; blockId: string; text: string; marks: [number, number][] }
export type ChangeKind = "changed" | "added" | "removed";
export interface Change {
  id: string;
  kind: ChangeKind;
  /** The words, for an edited passage; one run for an added or removed one. */
  segments: Segment[];
  older?: Side;
  newer?: Side;
  /** For a passage missing on one side: the passage before the spot on that side, to show where it was or would go. */
  near?: Side;
}
export interface Comparison {
  changes: Change[];
  /** Headings whose number alone changed: counted, not listed. */
  renumbered: number;
  /** Identical passages found at another place: counted, not listed. */
  moved: number;
  /** Set when the work was cut short: `pages`, the last page compared on each side; `changes`, how many more there are. */
  capped?: { olderPages?: number; newerPages?: number; changes?: number };
  /** Pages with no text on each side (a scan, a picture, a blank page): nothing on them was compared. */
  blank?: { older?: number; newer?: number };
}

export const DIFF_LIMITS = {
  /** Passages compared on each side (a dense 300-page contract has about 6,000). */
  units: 20_000,
  /** Changes listed. */
  changes: 600,
  /** Words compared one by one inside one pair (its two lengths multiplied); a longer pair is shown as replaced. */
  cells: 1_500_000,
  /** Pairs tried in one stretch between two passages that match. */
  pairs: 250_000,
};

// ---------------------------------------------------------------- words

export interface Token { key: string; start: number; end: number; word: boolean }

const DASHES = /[\u2012-\u2015\u2212]/g, HYPHENS = /[\u00ad\u2010\u2011]/g;
const SINGLE = /[\u2018\u2019\u201a\u201b\u2032]/g, DOUBLE = /[\u201c\u201d\u201e\u201f\u2033\u00ab\u00bb]/g;
/** A row of dots across the line: however many there are, it is layout. */
const DOTS = /^(?:\.\s?){4,}$/;
/** A number with its sign, separators and unit; a character of a script written without spaces; a word; or one mark. */
const WORD = /(?:\.\s?){4,}|\p{Sc}?\p{N}+(?:[.,:/\-\u2010\u2011]\p{N}+)*(?:%|\p{L}+)?|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{M}\p{N}_]+(?:[-\u00ad\u2010\u2011'\u2019]+[\p{L}\p{M}\p{N}_]+)*|\S/gu;

/** How a word compares: ligatures and full-width forms opened up, quotes and dashes plain, hyphens between letters dropped. */
function keyOf(raw: string): string {
  const k = raw.normalize("NFKC").replace(SINGLE, "'").replace(DOUBLE, '"').replace(DASHES, "-").replace(HYPHENS, "-");
  return k.length > 1 ? k.replace(/(?<=\p{L}\p{M}*)-+(?=\p{L})/gu, "") : k;
}
export function tokensOf(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(WORD)) if (!DOTS.test(m[0])) out.push({ key: keyOf(m[0]), start: m.index, end: m.index + m[0].length, word: /[\p{L}\p{N}]/u.test(m[0]) });
  return out;
}
/** The text with everything layout decides taken out: two passages with the same squash say the same thing. */
const squash = (tokens: readonly Token[]): string => tokens.map((t) => t.key).join("").replace(/-(?=\p{L})/gu, "");

/** A contents line ("Fees ........ 12"): its leader and page number are layout. */
const LEADER = /\s*(?:\.\s?){4,}\s*(\d{1,4}|[ivxlc]{1,7})?\s*$|\s*…+\s*(\d{1,4})\s*$/i;
/** How far past the last page a contents page number may run: the pages before page 1, or a part of a longer document. */
const FRONT = 20;
/** The passages with the page numbers of contents lines taken off. A price list is set with the same dots, so the numbers under
 *  one heading must go up as pages do and stay within the document; any others are figures, and are compared. */
function withoutLeaders(units: Unit[], pages: number): Unit[] {
  const lines = new Map<string, { unit: Unit; n: number }[]>();
  for (const unit of units) {
    const m = LEADER.exec(unit.text), raw = m?.[1] ?? m?.[2];
    if (!raw || !/\d/.test(raw)) continue;
    const at = lines.get(unit.under), one = { unit, n: Number(raw) };
    if (at) at.push(one); else lines.set(unit.under, [one]);
  }
  const figures = new Set<Unit>();
  for (const at of lines.values()) if (at.some((x, i) => x.n > pages + FRONT || (i > 0 && x.n < (at[i - 1] as { n: number }).n))) for (const x of at) figures.add(x.unit);
  return units.map((u) => { const text = figures.has(u) ? u.text : u.text.replace(LEADER, ""); return text === u.text ? u : { ...u, text }; });
}

const PART = "(?:section|clause|article|part|chapter|schedule|appendix|annex)\\s+";
const MARKED = new RegExp(`^\\s*(?:${PART})?(?:\\d{1,3}(?:\\.\\d{1,3})*[.)]|\\(\\d{1,3}\\)|\\(?[a-z]{1,4}\\)|[IVXLC]{1,6}[.)])\\s+(?=\\S)`, "i");
const PLAIN = new RegExp(`^\\s*(${PART})?(\\d{1,3}(?:\\.\\d{1,3})*)\\s+(?=\\S)`, "i");
const COUNTED = /^(?:(?:calendar|business|working)\s+)?(?:minutes?|hours?|days?|weeks?|months?|years?|per\s?cent|percent|thousand|lakhs?|crores?|million|billion)\b/i;
/** A passage without the number it is known by, or null when it has none. "30 days of notice", "1.5 million" and "Section 3 of
 *  the Act" open with a number that says something, and a change to that is never set aside. */
function unnumbered(u: Unit): string | null {
  const marked = MARKED.exec(u.text);
  if (marked) return u.text.slice(marked[0].length);
  const m = PLAIN.exec(u.text), rest = m ? u.text.slice(m[0].length) : "";
  return m && (m[1] || m[2]?.includes(".") || u.type === "heading") && /^["“‘(]?[\p{Lu}\p{Lo}]/u.test(rest) && !COUNTED.test(rest) ? rest : null;
}

interface U { u: Unit; tokens: Token[]; key: string; bag: Map<string, number>; words: number }
function prepare(units: Unit[]): U[] {
  const out: U[] = [];
  for (const u of units) {
    const tokens = tokensOf(u.text), key = squash(tokens);
    if (!key) continue;
    const bag = new Map<string, number>();
    let words = 0;
    for (const t of tokens) if (t.word) { bag.set(t.key, (bag.get(t.key) ?? 0) + 1); words++; }
    out.push({ u, tokens, key, bag, words });
  }
  return out;
}

/** How alike two passages are: the share of their words they have in common (0 to 1). */
function alike(a: U, b: U, floor: number): number {
  const total = a.words + b.words;
  if (!total) return 0;
  // Even with every word of the shorter one shared it could not reach the floor.
  if ((2 * Math.min(a.words, b.words)) / total < floor) return 0;
  const [s, l] = a.bag.size <= b.bag.size ? [a.bag, b.bag] : [b.bag, a.bag];
  let shared = 0;
  for (const [k, n] of s) { const m = l.get(k); if (m) shared += Math.min(n, m); }
  return (2 * shared) / total;
}

// ---------------------------------------------------------------- the words inside a pair

type Op = { kind: SegmentKind; a: [number, number]; b: [number, number] };

/** The longest common run of words, as ops over token indices. Null when the pair is too long to compare word by word. */
function wordOps(a: readonly Token[], b: readonly Token[], cells: number): Op[] {
  let head = 0, ea = a.length, eb = b.length;
  const same = (i: number, j: number) => (a[i] as Token).key === (b[j] as Token).key;
  while (head < ea && head < eb && same(head, head)) head++;
  while (ea > head && eb > head && same(ea - 1, eb - 1)) { ea--; eb--; }
  const ops: Op[] = [];
  const add = (kind: SegmentKind, a0: number, a1: number, b0: number, b1: number) => {
    if (a0 === a1 && b0 === b1) return;
    const last = ops.at(-1);
    if (last && last.kind === kind) { last.a[1] = a1; last.b[1] = b1; } else ops.push({ kind, a: [a0, a1], b: [b0, b1] });
  };
  add("same", 0, head, 0, head);
  const n = ea - head, m = eb - head;
  if (n && m && n * m <= cells) {
    const w = m + 1, lcs = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
      lcs[i * w + j] = same(head + i, head + j) ? (lcs[(i + 1) * w + j + 1] as number) + 1 : Math.max(lcs[(i + 1) * w + j] as number, lcs[i * w + j + 1] as number);
    }
    let i = 0, j = 0;
    while (i < n || j < m) {
      const x = head + i, y = head + j;
      if (i < n && j < m && same(x, y)) { add("same", x, x + 1, y, y + 1); i++; j++; }
      else if (i < n && (j >= m || (lcs[(i + 1) * w + j] as number) >= (lcs[i * w + j + 1] as number))) { add("del", x, x + 1, y, y); i++; }
      else { add("ins", x, x, y, y + 1); j++; }
    }
  } else { add("del", head, ea, head, head); add("ins", ea, ea, head, eb); }
  add("same", ea, a.length, eb, b.length);
  return ops;
}

/** One change per place: the removed words, then the added ones, with a lone short word or a comma between two edits taken in. */
function tidy(ops: Op[], a: readonly Token[]): Op[] {
  type Run = { kind: "same" | "edit"; a: [number, number]; b: [number, number] };
  const runs: Run[] = [];
  for (const o of ops) {
    const kind = o.kind === "same" ? "same" : "edit", last = runs.at(-1);
    if (last && last.kind === kind) { last.a[1] = o.a[1]; last.b[1] = o.b[1]; } else runs.push({ kind, a: [...o.a], b: [...o.b] });
  }
  const full = (r: Run | undefined) => !!r && r.kind === "edit" && r.a[1] > r.a[0] && r.b[1] > r.b[0];
  const weak = (r: Run) => {
    const t = a.slice(r.a[0], r.a[1]), words = t.filter((x) => x.word);
    return t.length <= 2 && words.length <= 1 && words.every((x) => x.key.length <= 3 && !/\p{N}/u.test(x.key));
  };
  const joined: Run[] = [];
  runs.forEach((r, i) => {
    const last = joined.at(-1);
    if (r.kind === "same" && i > 0 && i < runs.length - 1 && weak(r) && full(last) && full(runs[i + 1])) {
      (last as Run).a[1] = r.a[1]; (last as Run).b[1] = r.b[1];
    } else if (last?.kind === "edit" && r.kind === "edit") { last.a[1] = r.a[1]; last.b[1] = r.b[1]; }
    else joined.push({ kind: r.kind, a: [...r.a], b: [...r.b] });
  });
  return joined.flatMap((r): Op[] => (r.kind === "same" ? [{ kind: "same", a: r.a, b: r.b }]
    : [{ kind: "del", a: r.a, b: [r.b[0], r.b[0]] }, { kind: "ins", a: [r.a[1], r.a[1]], b: r.b }]));
}

export interface WordDiff { segments: Segment[]; removed: [number, number][]; added: [number, number][] }
/** The words of `older` and `newer` compared: null when they differ only as the layout may. */
export function diffWords(older: string, newer: string, cells = DIFF_LIMITS.cells): WordDiff | null { return diffTokens(older, tokensOf(older), newer, tokensOf(newer), cells); }
function diffTokens(older: string, a: readonly Token[], newer: string, b: readonly Token[], cells: number): WordDiff | null {
  const segments: Segment[] = [], removed: [number, number][] = [], added: [number, number][] = [];
  const cut = (t: readonly Token[], [from, to]: [number, number]): [number, number] | null =>
    from < to ? [(t[from] as Token).start, (t[to - 1] as Token).end] : null;
  const put = (kind: SegmentKind, text: string) => { const last = segments.at(-1); if (last?.kind === kind) last.text += spaced(last.text, text) ? ` ${text}` : text; else segments.push({ kind, text }); };
  const ops = tidy(wordOps(a, b, cells), a);
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i] as Op;
    if (o.kind === "same") { const r = cut(b, o.b); if (r) put("same", newer.slice(r[0], r[1])); continue; }
    if (o.kind === "ins") continue; // taken with the "del" before it
    const ins = ops[i + 1] as Op;
    const d = cut(a, o.a), n = cut(b, ins.b);
    // "any one" and "anyone": a space the layout put in or left out.
    if (d && n && squash(a.slice(o.a[0], o.a[1])) === squash(b.slice(ins.b[0], ins.b[1]))) { put("same", newer.slice(n[0], n[1])); continue; }
    if (d) { put("del", older.slice(d[0], d[1])); removed.push(d); }
    if (n) { put("ins", newer.slice(n[0], n[1])); added.push(n); }
  }
  return removed.length || added.length ? { segments, removed, added } : null;
}

/** Segments with long unchanged stretches cut down to a few words on each side of an edit. */
export function clipSegments(segments: readonly Segment[], keep = 8): Segment[] {
  return segments.map((s, i) => {
    if (s.kind !== "same") return s;
    const words = s.text.split(/\s+/).filter(Boolean), first = i === 0, last = i === segments.length - 1;
    if (words.length <= (first || last ? keep : keep * 2) + 2) return s;
    const head = first ? "" : words.slice(0, keep).join(" "), tail = last ? "" : words.slice(-keep).join(" ");
    return { kind: "same", text: `${head}${head ? " " : ""}…${tail ? " " : ""}${tail}` };
  });
}

/** Whether a space goes between two neighbouring segments when they are written out. */
export const spaced = (before: string, after: string): boolean => !!before && !/^[,.;:!?)\]}%'"’”]/.test(after) && !/[([{“‘]$/.test(before);

// ---------------------------------------------------------------- lining the passages up

/** The longest increasing run of `ys`, as indices into it. */
function increasing(ys: readonly number[]): number[] {
  const tails: number[] = [], prev = new Int32Array(ys.length).fill(-1);
  ys.forEach((y, i) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if ((ys[tails[mid] as number] as number) < y) lo = mid + 1; else hi = mid; }
    if (lo > 0) prev[i] = tails[lo - 1] as number;
    tails[lo] = i;
  });
  const out: number[] = [];
  for (let i = tails.at(-1) ?? -1; i >= 0; i = prev[i] as number) out.push(i);
  return out.reverse();
}

export async function compareModels(older: ReadingModel, newer: ReadingModel, opts: WorkOptions & { limits?: Partial<typeof DIFF_LIMITS> } = {}): Promise<Comparison> {
  const L = { ...DIFF_LIMITS, ...opts.limits }, breathe = breather(opts);
  const allA = unitsOf(older); await breathe();
  const allB = unitsOf(newer); await breathe();
  const A = prepare(withoutLeaders(allA.slice(0, L.units), older.pages.length)); await breathe();
  const B = prepare(withoutLeaders(allB.slice(0, L.units), newer.pages.length)); await breathe();
  /** For each passage of the older text, its partner in the newer: an index, or -1. And the other way round. */
  const toB = new Int32Array(A.length).fill(-1), toA = new Int32Array(B.length).fill(-1);
  const edited: [number, number][] = [];
  const claim = (i: number, j: number) => { toB[i] = j; toA[j] = i; };
  let moved = 0;

  // 1. The same start and end.
  let lo = 0, ea = A.length, eb = B.length;
  while (lo < ea && lo < eb && (A[lo] as U).key === (B[lo] as U).key) { claim(lo, lo); lo++; }
  while (ea > lo && eb > lo && (A[ea - 1] as U).key === (B[eb - 1] as U).key) { ea--; eb--; claim(ea, eb); }
  await breathe();

  // 2. Passages found once on each side, in the same order: the frame everything else hangs in.
  const count = (list: readonly U[], from: number, to: number) => {
    const m = new Map<string, number>();
    for (let i = from; i < to; i++) { const k = (list[i] as U).key; m.set(k, m.has(k) ? -1 : i); }
    return m;
  };
  const once = count(B, lo, eb), mine = count(A, lo, ea);
  const pairs: [number, number][] = [];
  for (let i = lo; i < ea; i++) { const k = (A[i] as U).key, j = once.get(k); if (j !== undefined && j >= 0 && mine.get(k) === i) pairs.push([i, j]); }
  const keep = new Set(increasing(pairs.map((p) => p[1])));
  const anchors = pairs.filter((_, k) => keep.has(k));
  // One out of that order is the same passage at another place.
  for (const [i, j] of pairs) claim(i, j);
  moved += pairs.length - anchors.length;
  await breathe();

  // 3. Between two anchors: the same passages in order (a line said twice), then edited passages with what they grew from.
  const stretch = async (a0: number, a1: number, b0: number, b1: number) => {
    let x = a0, y = b0;
    while (x < a1 && y < b1 && (A[x] as U).key === (B[y] as U).key) claim(x++, y++);
    let ex = a1, ey = b1;
    while (ex > x && ey > y && (A[ex - 1] as U).key === (B[ey - 1] as U).key) claim(--ex, --ey);
    const as: number[] = [], bs: number[] = [];
    for (let i = x; i < ex; i++) if ((toB[i] as number) < 0) as.push(i);
    for (let j = y; j < ey; j++) if ((toA[j] as number) < 0) bs.push(j);
    if (!as.length || !bs.length) return;
    if (as.length * bs.length <= L.pairs) await pairUp(as, bs);
    else {
      // A long rewritten stretch: only near its diagonal, a window at a time.
      const step = Math.max(1, Math.floor(Math.sqrt(L.pairs / 4))), ratio = bs.length / as.length;
      let from = 0;
      for (let i = 0; i < as.length; i += step) {
        const to = Math.min(bs.length, Math.max(from, Math.ceil((i + step) * ratio)));
        const win = bs.slice(from, Math.min(to, from + step * 4));
        if (win.length) await pairUp(as.slice(i, i + step), win);
        from = to;
      }
    }
  };
  /** The best way to pair two short runs of passages in order: identical ones first of all, then by how alike they are. */
  const pairUp = async (as: number[], bs: number[]) => {
    const n = as.length, m = bs.length, w = m + 1, best = new Float32Array((n + 1) * w), score = new Float32Array(n * m);
    const floor = n === 1 && m === 1 ? 0.4 : 0.5;
    for (let i = n - 1; i >= 0; i--) {
      const wait = breathe(); if (wait) await wait;
      const a = A[as[i] as number] as U;
      for (let j = m - 1; j >= 0; j--) {
        const b = B[bs[j] as number] as U;
        const s = a.key === b.key ? 3 : alike(a, b, floor);
        const v = s >= floor ? s : 0;
        score[i * m + j] = v;
        const skip = Math.max(best[(i + 1) * w + j] as number, best[i * w + j + 1] as number);
        best[i * w + j] = v ? Math.max(skip, v + (best[(i + 1) * w + j + 1] as number)) : skip;
      }
    }
    let i = 0, j = 0;
    while (i < n && j < m) {
      const v = score[i * m + j] as number, here = best[i * w + j] as number;
      if (v && Math.abs(here - (v + (best[(i + 1) * w + j + 1] as number))) < 1e-4) {
        const x = as[i] as number, y = bs[j] as number;
        claim(x, y);
        if ((A[x] as U).key !== (B[y] as U).key) edited.push([x, y]);
        i++; j++;
      } else if (here === best[(i + 1) * w + j]) i++; else j++;
    }
  };
  let pa = lo, pb = lo;
  for (const [i, j] of [...anchors, [ea, eb] as [number, number]]) {
    await stretch(pa, i, pb, j);
    const wait = breathe(); if (wait) await wait;
    pa = i + 1; pb = j + 1;
  }

  // 4. A paragraph one layout cut in two, or two it ran together: neighbours without a partner that complete the other side.
  const free = (list: Int32Array, i: number) => i >= 0 && i < list.length && list[i] === -1;
  const mergedA = new Map<number, number[]>(), mergedB = new Map<number, number[]>();
  /** `one` on side X is the run of free neighbours `from…` on side Y put together. */
  const runEqual = (one: U, list: readonly U[], used: Int32Array, from: number): number[] | null => {
    let rest = one.key;
    const got: number[] = [];
    for (let k = from; free(used, k) && rest; k++) {
      const key = (list[k] as U).key;
      if (!rest.startsWith(key)) return null;
      got.push(k); rest = rest.slice(key.length);
    }
    return !rest && got.length > 1 ? got : null;
  };
  const byStart = (list: readonly U[], used: Int32Array) => {
    const m = new Map<string, number[]>();
    list.forEach((u, i) => { if (used[i] === -1) { const k = u.key.slice(0, 12), at = m.get(k); if (at) at.push(i); else m.set(k, [i]); } });
    return m;
  };
  const startsB = byStart(B, toA), startsA = byStart(A, toB);
  for (let i = 0; i < A.length; i++) {
    if (!free(toB, i)) continue;
    for (const j of (startsB.get((A[i] as U).key.slice(0, 12)) ?? []).slice(0, 8)) {
      const run = free(toA, j) ? runEqual(A[i] as U, B, toA, j) : null;
      if (run) { toB[i] = j; for (const k of run) toA[k] = i; break; }
    }
  }
  for (let j = 0; j < B.length; j++) {
    if (!free(toA, j)) continue;
    for (const i of (startsA.get((B[j] as U).key.slice(0, 12)) ?? []).slice(0, 8)) {
      const run = free(toB, i) ? runEqual(B[j] as U, A, toB, i) : null;
      if (run) { toA[j] = i; for (const k of run) toB[k] = j; break; }
    }
  }
  // The same for an edited pair: a free neighbour that makes the pair more alike belongs to it.
  const joinU = (list: readonly U[], ids: readonly number[]): U => {
    const parts = ids.map((i) => (list[i] as U).u), text = parts.map((p) => p.text).join(" ");
    let at = 0;
    const first = parts[0] as Unit;
    const u: Unit = { ...first, text, parts: parts.flatMap((p) => { const r = p.parts.map((q) => ({ ...q, at: q.at + at })); at += p.text.length + 1; return r; }) };
    return prepare([u])[0] as U;
  };
  for (const [i, j] of edited) {
    const wait = breathe(); if (wait) await wait;
    const ia = [i], jb = [j];
    let ua = A[i] as U, ub = B[j] as U, now = alike(ua, ub, 0);
    for (let n = 0; n < 6; n++) {
      const tries: [boolean, number][] = [[true, (ia[0] as number) - 1], [true, (ia.at(-1) as number) + 1], [false, (jb[0] as number) - 1], [false, (jb.at(-1) as number) + 1]];
      let best: { a: boolean; k: number; u: U; s: number } | null = null;
      for (const [a, k] of tries) {
        if (!free(a ? toB : toA, k)) continue;
        const ids = a ? ia : jb, u = joinU(a ? A : B, k < (ids[0] as number) ? [k, ...ids] : [...ids, k]);
        const s = a ? alike(u, ub, 0) : alike(ua, u, 0);
        if (s > now + 0.06 && (!best || s > best.s)) best = { a, k, u, s };
      }
      if (!best) break;
      const ids = best.a ? ia : jb;
      if (best.k < (ids[0] as number)) ids.unshift(best.k); else ids.push(best.k);
      if (best.a) { ua = best.u; toB[best.k] = j; } else { ub = best.u; toA[best.k] = i; }
      now = best.s;
    }
    if (ia.length > 1) mergedA.set(i, ia);
    if (jb.length > 1) mergedB.set(j, jb);
  }

  // 5. What is left may have moved: the very same passage elsewhere is no change; a much edited one is one edit, not two.
  const left = new Map<string, number[]>();
  for (let j = 0; j < B.length; j++) if (free(toA, j)) { const k = (B[j] as U).key; const at = left.get(k); if (at) at.push(j); else left.set(k, [j]); }
  for (let i = 0; i < A.length; i++) {
    if (!free(toB, i)) continue;
    const j = left.get((A[i] as U).key)?.shift();
    if (j !== undefined) { claim(i, j); moved++; }
  }
  // Pairs share at least one of their rarer words, so only those are tried.
  const rare = new Map<string, number[]>();
  for (let j = 0; j < B.length; j++) if (free(toA, j) && (B[j] as U).words >= 6) for (const k of (B[j] as U).bag.keys()) if (k.length > 3) { const at = rare.get(k); if (at) at.push(j); else rare.set(k, [j]); }
  for (let i = 0; i < A.length; i++) {
    const a = A[i] as U;
    if (!free(toB, i) || a.words < 6) continue;
    const wait = breathe(); if (wait) await wait;
    const tries = new Set<number>();
    const lists = [...a.bag.keys()].map((k) => rare.get(k)).filter((x): x is number[] => !!x).sort((x, y) => x.length - y.length).slice(0, 6);
    for (const list of lists) for (const j of list.slice(0, 40)) if (free(toA, j)) tries.add(j);
    let best = -1, s = 0.72;
    for (const j of tries) { const v = alike(a, B[j] as U, 0.72); if (v > s) { s = v; best = j; } }
    if (best >= 0) { claim(i, best); edited.push([i, best]); }
  }

  // 6. The changes, in the order of the newer text; a removed passage comes after the one it used to follow.
  type Placed = { change: Omit<Change, "id">; at: number; sub: number };
  const found: Placed[] = [];
  let renumbered = 0;
  const side = (u: U, marks: [number, number][]): Side => {
    const at = partAt(u.u, marks[0]?.[0] ?? 0);
    // The part of the passage on that page: what the page can light.
    const from = at.at, to = at.at + at.text.length;
    return {
      page: at.page, label: at === u.u.parts[0] ? u.u.label : String(at.page), blockId: at.blockId, text: at.text.slice(0, u.u.text.length - from),
      marks: marks.filter(([s, e]) => e > from && s < to).map(([s, e]) => [Math.max(0, s - from), Math.min(to, e) - from]),
    };
  };
  const inPair = new Set(edited.map(([i, j]) => `${i}:${j}`));
  for (const [i, j] of edited) {
    if (!inPair.delete(`${i}:${j}`)) continue;
    const wait = breathe(); if (wait) await wait;
    const a = mergedA.has(i) ? joinU(A, mergedA.get(i) as number[]) : (A[i] as U), b = mergedB.has(j) ? joinU(B, mergedB.get(j) as number[]) : (B[j] as U);
    const d = diffTokens(a.u.text, a.tokens, b.u.text, b.tokens, L.cells);
    if (!d) continue;
    const restA = unnumbered(a.u), restB = unnumbered(b.u);
    if (restA !== null && restB !== null && squash(tokensOf(restA)) === squash(tokensOf(restB))) { renumbered++; continue; }
    found.push({ change: { kind: "changed", segments: d.segments, older: side(a, d.removed), newer: side(b, d.added) }, at: j, sub: 0 });
  }
  const whole = (u: U): [number, number][] => [[0, u.u.text.length]];
  const before = (list: readonly U[], used: Int32Array, i: number): { side: Side; at: number } | null => {
    for (let k = i - 1; k >= 0; k--) if ((used[k] as number) >= 0) return { side: side(list[used[k] as number] as U, []), at: used[k] as number };
    return null;
  };
  const near = (got: { side: Side } | null, list: readonly U[]): Side | undefined => got?.side ?? (list[0] ? side(list[0] as U, []) : undefined);
  // Where the other side was cut short, what follows the last passage both have may be past the cut: it is not called a change.
  const cutA = allA.length > L.units, cutB = allB.length > L.units;
  const lastOf = (used: Int32Array) => { let k = used.length - 1; while (k >= 0 && (used[k] as number) < 0) k--; return k; };
  const endA = cutB && lastOf(toB) >= 0 ? lastOf(toB) : A.length, endB = cutA && lastOf(toA) >= 0 ? lastOf(toA) : B.length;
  for (let j = 0; j < Math.min(B.length, endB); j++) if (free(toA, j)) {
    const b = B[j] as U;
    found.push({ change: { kind: "added", segments: [{ kind: "ins", text: b.u.text }], newer: side(b, whole(b)), near: near(before(A, toA, j), A) }, at: j, sub: 0 });
  }
  for (let i = 0; i < Math.min(A.length, endA); i++) if (free(toB, i)) {
    const a = A[i] as U, was = before(B, toB, i);
    found.push({ change: { kind: "removed", segments: [{ kind: "del", text: a.u.text }], older: side(a, whole(a)), near: near(was, B) }, at: was?.at ?? -1, sub: 1 + i });
  }
  found.sort((p, q) => p.at - q.at || p.sub - q.sub);
  const listed = found.slice(0, L.changes).map((p, n): Change => ({ id: `c${n + 1}`, ...p.change }));
  const capped: Comparison["capped"] = {};
  const lastPage = (all: Unit[]) => (all.length > L.units ? (all[L.units - 1] as Unit).page : undefined);
  const op = lastPage(allA), np = lastPage(allB);
  if (op !== undefined) capped.olderPages = op;
  if (np !== undefined) capped.newerPages = np;
  if (found.length > listed.length) capped.changes = found.length - listed.length;
  const empty = (m: ReadingModel) => m.pages.filter((p) => !p.blocks.length).length, blankA = empty(older), blankB = empty(newer);
  return {
    changes: listed, renumbered, moved, ...(Object.keys(capped).length ? { capped } : {}),
    ...(blankA || blankB ? { blank: { ...(blankA ? { older: blankA } : {}), ...(blankB ? { newer: blankB } : {}) } } : {}),
  };
}

// ---------------------------------------------------------------- reading it

/** The same comparison read the other way round: what was added is now what was removed. */
export function swapped(c: Comparison): Comparison {
  const flip = (k: ChangeKind): ChangeKind => (k === "added" ? "removed" : k === "removed" ? "added" : k);
  const seg = (list: Segment[]): Segment[] => {
    const out: Segment[] = [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i] as Segment, next = list[i + 1];
      if (s.kind === "del" && next?.kind === "ins") { out.push({ kind: "del", text: next.text }, { kind: "ins", text: s.text }); i++; }
      else out.push(s.kind === "same" ? s : { kind: s.kind === "del" ? "ins" : "del", text: s.text });
    }
    return out;
  };
  const { capped, blank } = c;
  return {
    ...c,
    changes: c.changes.map(({ older, newer, ...x }) => ({ ...x, kind: flip(x.kind), segments: seg(x.segments), ...(newer ? { older: newer } : {}), ...(older ? { newer: older } : {}) })),
    ...(capped ? { capped: { ...(capped.newerPages ? { olderPages: capped.newerPages } : {}), ...(capped.olderPages ? { newerPages: capped.olderPages } : {}), ...(capped.changes ? { changes: capped.changes } : {}) } } : {}),
    ...(blank ? { blank: { ...(blank.newer ? { older: blank.newer } : {}), ...(blank.older ? { newer: blank.older } : {}) } } : {}),
  };
}

/** Where a change shows in the PDF that is open: its passage there, or, when it is only in the other one, the passage before it. */
export const shownAt = (c: Change, open: "older" | "newer"): Side | undefined => c[open] ?? c.near;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** What a comparison left out, a sentence each: said under the list, and copied with it. */
export function leftOut(c: Comparison): string[] {
  const { capped, blank } = c, both = (a: string | number | undefined, b: string | number | undefined) => [a, b].filter(Boolean).join(" and ");
  return [
    capped?.changes ? `${plural(capped.changes, "more change")} not listed. These PDFs differ a lot.` : "",
    capped?.olderPages || capped?.newerPages ? `These PDFs are very long. Only the text up to ${both(capped.olderPages && `page ${capped.olderPages} of the earlier version`, capped.newerPages && `page ${capped.newerPages} of the later version`)} was compared.` : "",
    blank ? `No text was found on ${both(blank.older && `${plural(blank.older, "page")} of the earlier version`, blank.newer && `${plural(blank.newer, "page")} of the later version`)}, so nothing on ${(blank.older ?? 0) + (blank.newer ?? 0) === 1 ? "it" : "them"} was compared.` : "",
    c.renumbered ? `${plural(c.renumbered, "heading or clause", "headings or clauses")} changed only in number, and ${c.renumbered === 1 ? "is" : "are"} not listed.` : "",
    c.moved ? `${plural(c.moved, "passage")} moved without changing, and ${c.moved === 1 ? "is" : "are"} not listed.` : "",
  ].filter(Boolean);
}
/** "12 changes on 5 pages", counting pages of the PDF that is open. */
export function summary(c: Comparison, open: "older" | "newer"): string {
  const total = c.changes.length + (c.capped?.changes ?? 0);
  if (!total) return "No changes to the words";
  // The pages of the ones that are not listed are not known.
  if (c.capped?.changes) return plural(total, "change");
  const pages = new Set(c.changes.map((x) => shownAt(x, open)?.page).filter((p) => p !== undefined)).size;
  return `${plural(total, "change")} on ${plural(pages, "page")}`;
}

/** An edited passage on one line, its edits marked with words as well as signs: `[removed: …] [added: …]`. */
export const segmentsText = (segments: readonly Segment[]): string => segments.reduce((out, s) => {
  const t = s.kind === "same" ? s.text : `[${s.kind === "del" ? "removed" : "added"}: ${s.text}]`;
  return out + (out && spaced(out, t) ? " " : "") + t;
}, "");

/** The list as plain text, for pasting into a mail or a note. */
export function comparisonText(c: Comparison, names: { older: string; newer: string }, open: "older" | "newer"): string {
  const lines = [`What changed from “${names.older}” to “${names.newer}”`, summary(c, open), ""];
  c.changes.forEach((x, i) => {
    const where = [x.newer && `page ${x.newer.label}`, x.older && x.kind !== "changed" && `page ${x.older.label} of the earlier version`].filter(Boolean).join(", ");
    const what = x.kind === "changed" ? "Changed" : x.kind === "added" ? "Added" : "Removed";
    lines.push(`${i + 1}. ${what} (${where})`, `   ${x.kind === "changed" ? segmentsText(clipSegments(x.segments, 14)) : x.segments.map((s) => s.text).join(" ")}`);
  });
  const rest = leftOut(c);
  if (rest.length) lines.push("", ...rest);
  return lines.join("\n");
}
