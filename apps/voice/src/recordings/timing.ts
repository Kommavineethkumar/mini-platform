// When each word is said. Best is what the speech service says itself (`timings` of model/transcribe): the time of every word, or of
// every sentence. Many say nothing, speech on this computer among them. Then it is worked out from what is known: how long the part
// is (fifteen seconds or so, which keeps any error small), where in it somebody talks, and how long each word is. Pure.
import { LEVELS_PER_S, levelsOf, type PartWords, type Word } from "./model";

export interface Timed { text: string; start: number; end: number }
/** What `model/transcribe` answers with `timings`. Seconds. */
export interface Heard { text: string; words?: Timed[]; segments?: Timed[] }

export const tokensOf = (text: string): string[] => {
  const t = text.trim();
  if (!t) return [];
  // Chinese, Japanese and Thai put no spaces between words, and one press must not light a whole paragraph.
  const Seg = (Intl as unknown as { Segmenter?: new (l: undefined, o: { granularity: "word" }) => { segment(s: string): Iterable<{ segment: string; isWordLike?: boolean }> } }).Segmenter;
  return t.split(/\s+/).flatMap((w) => {
    if (!Seg || w.length < 2 || !/[\u0e00-\u0eff\u3040-\u30ff\u3400-\u9fff]/.test(w)) return [w];
    const out: string[] = [];
    for (const { segment, isWordLike } of new Seg(undefined, { granularity: "word" }).segment(w)) { if (isWordLike || !out.length) out.push(segment); else out[out.length - 1] += segment; }
    return out;
  });
};
/** Whether a space goes before this word when words are joined again. */
export const spaced = (a: string, b: string): boolean => !(/[\u0e00-\u0eff\u3040-\u30ff\u3400-\u9fff\uff01-\uff5e\u3001\u3002]$/.test(a) && /^[\u0e00-\u0eff\u3040-\u30ff\u3400-\u9fff]/.test(b));
export const joinWords = (list: readonly string[]): string => list.reduce((s, w, i) => s + (i && spaced(list[i - 1] ?? "", w) ? " " : "") + w, "");

const plain = (s: string) => s.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "");

/** The stretches of `[from, to]` in which somebody talks, by how loud it is. All of it when that cannot be told. */
export function voiced(levels: string, ms: number, from = 0, to = ms): [number, number][] {
  const l = levelsOf(levels), step = l.length ? ms / l.length : 0;
  if (l.length < 4) return [[from, to]];
  const sorted = [...l].sort((a, b) => a - b), floor = sorted[Math.floor(sorted.length * 0.1)] ?? 0, top = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
  if (top - floor < 0.08) return [[from, to]];
  const over = floor + (top - floor) * 0.25, out: [number, number][] = [];
  l.forEach((v, i) => {
    if (v < over) return;
    const s = Math.max(from, i * step), e = Math.min(to, (i + 1) * step), last = out[out.length - 1];
    if (e <= s) return;
    // A gap of one step is a breath inside a word, not a pause.
    if (last && s - last[1] <= (1000 / LEVELS_PER_S) * 1.5) last[1] = e; else out.push([s, e]);
  });
  return out.length ? out : [[from, to]];
}

/** Spread the words over the stretches, each as long as it is written, with a little more for the end of a sentence. */
export function spread(tokens: readonly string[], over: readonly [number, number][]): Word[] {
  const weight = (t: string) => Math.max(2, plain(t).length) + 1 + (/[.!?…,;:]$/.test(t) ? 1.5 : 0);
  const all = tokens.reduce((a, t) => a + weight(t), 0), room = over.reduce((a, [s, e]) => a + e - s, 0);
  const at = (share: number): number => {
    let left = share * room;
    for (const [s, e] of over) { if (left <= e - s) return s + left; left -= e - s; }
    return over[over.length - 1]?.[1] ?? 0;
  };
  let done = 0;
  return tokens.map((t) => { const s = at(done / all); done += weight(t); return [t, Math.round(s), Math.round(at(done / all))] as const; });
}

/**
 * Give `tokens` the times of `timed`, the same words said slightly otherwise: without their marks, or before a name was corrected. Words
 * both have keep their time; those between them share what is left there.
 */
export function retime(tokens: readonly string[], timed: readonly Word[]): Word[] {
  const a = tokens.map(plain), b = timed.map((w) => plain(w[0])), n = a.length, m = b.length;
  if (!n || !m) return [];
  const w = m + 1, lcs = new Uint16Array((n + 1) * w), get = (i: number, j: number) => lcs[i * w + j] ?? 0;
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i * w + j] = a[i] && a[i] === b[j] ? get(i + 1, j + 1) + 1 : Math.max(get(i + 1, j), get(i, j + 1));
  const out: Word[] = [];
  const between = (i0: number, i1: number, j0: number, j1: number) => {
    if (i1 <= i0) return;
    const before = out[out.length - 1]?.[2] ?? timed[0]?.[1] ?? 0, s = j1 > j0 ? timed[j0]?.[1] ?? before : before, e = j1 > j0 ? timed[j1 - 1]?.[2] ?? s : timed[j1]?.[1] ?? s;
    out.push(...spread(tokens.slice(i0, i1), [[s, Math.max(s, e)]]));
  };
  let i = 0, j = 0, i0 = 0, j0 = 0;
  while (i < n && j < m) {
    if (a[i] && a[i] === b[j]) {
      between(i0, i, j0, j);
      const t = timed[j];
      if (t) out.push([tokens[i] ?? "", t[1], t[2]]);
      i++; j++; i0 = i; j0 = j;
    } else if (get(i + 1, j) >= get(i, j + 1)) i++; else j++;
  }
  between(i0, n, j0, m);
  return out;
}

/** The words of one part with their times, from the best there is. */
export function timeWords(heard: Heard, part: { ms: number; levels: string }): PartWords {
  const tokens = tokensOf(heard.text), ms = (s: number) => Math.min(part.ms, Math.max(0, Math.round(s * 1000)));
  if (!tokens.length) return { words: [], exact: false };
  const timed = (heard.words ?? []).map((x): Word => [x.text, ms(x.start), Math.max(ms(x.start), ms(x.end))]).filter((x) => plain(x[0]));
  if (timed.length) return { words: retime(tokens, timed), exact: true };
  // Sentences with times: the words of each are spread inside it, so at most a sentence is a little off.
  const segs = (heard.segments ?? []).map((x) => ({ tokens: tokensOf(x.text), s: ms(x.start), e: ms(x.end) })).filter((x) => x.tokens.length);
  if (segs.length && segs.reduce((k, x) => k + x.tokens.length, 0) === tokens.length) {
    return { words: segs.flatMap((x) => spread(x.tokens, voiced(part.levels, part.ms, x.s, Math.max(x.s + 1, x.e)))), exact: false };
  }
  return { words: spread(tokens, voiced(part.levels, part.ms)), exact: false };
}

// ------------------------------------------------------------------ the whole transcript

export interface Said { text: string; start: number; end: number; part: number }
export interface Sentence { /** Indexes into the words, the last one not in it. */ from: number; to: number; start: number; end: number }
export interface Paragraph { from: number; to: number; start: number }
export interface Transcript { words: Said[]; sentences: Sentence[]; paragraphs: Paragraph[]; /** Every time comes from the speech service. */ exact: boolean }

const ENDS = /[.!?…。！？]["'”’)\]]*$/;
/** A sentence with no stop in it (some models write none) is still cut into pieces that can be followed. */
const SENTENCE_MAX = 40;
/** A paragraph starts after a pause this long, or once this much was said. */
const PAUSE_MS = 1600;
const PARAGRAPH_WORDS = 90;

export function transcriptOf(parts: readonly { ms: number }[], wordsOf: (n: number) => PartWords | null | undefined): Transcript {
  const words: Said[] = [], sentences: Sentence[] = [], paragraphs: Paragraph[] = [];
  let at = 0, exact = true;
  parts.forEach((p, n) => {
    const w = wordsOf(n);
    if (w?.words.length && !w.exact) exact = false;
    for (const [text, s, e] of w?.words ?? []) words.push({ text, start: at + s, end: at + e, part: n });
    at += p.ms;
  });
  let from = 0;
  words.forEach((w, i) => {
    const next = words[i + 1];
    if (next && !ENDS.test(w.text) && i - from + 1 < SENTENCE_MAX && next.start - w.end < PAUSE_MS) return;
    sentences.push({ from, to: i + 1, start: words[from]?.start ?? 0, end: w.end });
    from = i + 1;
  });
  for (const s of sentences) {
    const p = paragraphs[paragraphs.length - 1], before = words[s.from - 1];
    if (!p || !before || s.start - before.end >= PAUSE_MS || p.to - p.from >= PARAGRAPH_WORDS) paragraphs.push({ from: s.from, to: s.to, start: s.start }); else p.to = s.to;
  }
  return { words, sentences, paragraphs, exact: exact && words.length > 0 };
}

/** The word being said at `ms`: the last that has begun, or -1 before the first. */
export function wordAt(words: readonly Pick<Said, "start">[], ms: number): number {
  let lo = 0, hi = words.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if ((words[mid]?.start ?? 0) <= ms) lo = mid + 1; else hi = mid; }
  return lo - 1;
}
export const textOf = (words: readonly Pick<Said, "text">[], from = 0, to = words.length): string => joinWords(words.slice(from, to).map((w) => w.text));
/** The words a stretch of time covers, as indexes, or null when nothing is said in it. */
export function wordsIn(words: readonly Said[], start: number, end: number): [number, number] | null {
  let a = -1, b = -1;
  words.forEach((w, i) => { const mid = (w.start + w.end) / 2; if (mid >= start && mid <= end) { if (a < 0) a = i; b = i + 1; } });
  return a < 0 ? null : [a, b];
}
