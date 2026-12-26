// "Where does this come from?" Finds the passages, in the text a run read, that share the most with some words of its answer.
// Plain matching on what is already stored: no model is asked, nothing is read again and nothing is sent. So it knows only that
// words stand there, never that something is true: rare words, names and figures count for more, a figure of the claim must be in
// the passage for a good match, and when nothing fits it returns nothing rather than the least bad line.
//
// Languages: words are cut by Unicode letters. Scripts written without spaces (Chinese, Japanese, Thai) and Korean are matched by
// pairs of characters instead of `Intl.Segmenter`: two segmentations of the same words can differ, and not every engine has one.
// Pure. A long text is taken in slices with a pause between them, so the chat never waits for it.
import type { SourceRef } from "@mini/sdk";
import { figuresIn, sameFigure, type FigureToken } from "./figures";

/** One text the run had in front of it: a page, one page of a PDF, a note, an attachment. */
export interface ReadText {
  name: string;
  text: string;
  /** All of it is held here. */
  whole: boolean;
  /** Only met as a search result's few words. */
  found?: true;
  /** Where to open it again. Left out when it has no place, or may not be opened from here (a private tab). */
  ref?: SourceRef;
  /** A file of the workspace, for a text that has no `ref`. */
  file?: string;
}

/** `strong`: most of the words, and every figure and most names. `partly`: enough in common to be worth a look. */
export type Strength = "strong" | "partly";
export interface Passage {
  from: ReadText;
  text: string;
  /** The shared words, as ranges of `text`. */
  marks: readonly (readonly [number, number])[];
  strength: Strength;
  /** Figures and names of the claim that are not in this passage, as the claim has them. */
  missing: readonly string[];
}

// ---------------------------------------------------------------- words

interface Word { key: string; at: number; end: number; name: boolean; stop: boolean }

/** Scripts whose words are not set apart by spaces, or change their ending with every use. */
const JOINED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const WORD = /\p{N}+(?:[.,]\p{N}+)*|[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu;
const RUNS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{M}ー]+|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]+/gu;

/** Words that stand in any text of their language: they place nothing. Kept short; a common word that is not here weighs little anyway. */
const STOP = new Set((
  "a an and are as at be been but by can could did do does for from had has have he her his how i if in into is it its may more most not of on or our she so some such than that the their them then there these they this those to was we were what when where which who will with would you your also about each any all per very just one "
  + "de la el los las un una unos unas y o que en por para con del al se su sus es son como mas le les des et est sont dans pour sur avec une du au aux ce ces qui ne pas plus "
  + "der die das den dem ein eine einer eines und oder ist sind war im am zu von mit auf fur bei nicht auch als wie "
  + "do da dos das os as um uma e em no na nos nas com nao il lo gli i di che per non sono"
).split(" "));

const ascii = /^[a-z]+$/;
/** A word as it is compared: case, accents and the commonest endings aside. */
function keyOf(word: string): string {
  let w = word.normalize("NFKC").toLowerCase();
  if (/^\p{N}/u.test(w)) return w.replace(/,(?=\d{2,3}(?:\D|$))/g, "");
  w = w.replace(/['’]s$/, "").replace(/['’]/g, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC");
  if (w.length < 5 || !ascii.test(w)) return w;
  const cut = w.replace(/ies$/, "y").replace(/(?:ing|ed|es|s|e)$/, "");
  return cut.length >= 3 ? cut : w;
}

/** The words of a text and where they stand; a run of a script without spaces as its overlapping pairs of characters. */
function wordsIn(text: string): Word[] {
  const out: Word[] = [];
  let start = true;
  WORD.lastIndex = 0;
  for (let m = WORD.exec(text), last = 0; m; last = m.index + m[0].length, m = WORD.exec(text)) {
    const word = m[0];
    // A capital says "name" only inside a sentence.
    if (/[.!?:\n"“]/.test(text.slice(last, m.index))) start = true;
    if (JOINED.test(word)) {
      for (const run of word.matchAll(RUNS)) {
        const base = m.index + (run.index ?? 0);
        if (!JOINED.test(run[0])) { out.push({ key: keyOf(run[0]), at: base, end: base + run[0].length, name: false, stop: false }); continue; }
        const chars = [...run[0]];
        let at = base;
        chars.forEach((ch, i) => {
          const next = chars[i + 1];
          if (next || chars.length === 1) out.push({ key: ch + (next ?? ""), at, end: at + ch.length + (next?.length ?? 0), name: false, stop: false });
          at += ch.length;
        });
      }
    } else {
      const stop = STOP.has(word.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
      out.push({ key: keyOf(word), at: m.index, end: m.index + word.length, stop, name: !stop && !start && word.length > 1 && /^\p{Lu}/u.test(word) });
    }
    start = false;
  }
  return out;
}

// ---------------------------------------------------------------- passages

const MAX_PASSAGE = 420;
const END = /\n+|[.!?…]+["'”’»)\]]*(?=\s|$)|[。！？｡]+[」』”’）]*|[।॥؟۔]+/g;
const SHORT_FORM = /(?:^|[\s(])(?:\p{L}|\p{L}\.\p{L}|etc|vs|Dr|Mr|Mrs|Ms|Prof|St|No|Nr|Fig|approx|ca|pp|al|Inc|Ltd|Co|Jr|Sr|bzw|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)$/u;

/** A text as its sentences: `[from, to]` pairs. A line broken in mid sentence is one sentence; one that never ends is cut at a space. */
export function sentencesOf(text: string): [number, number][] {
  const out: [number, number][] = [];
  const add = (from: number, to: number) => {
    while (from < to && /\s/.test(text[from] ?? "")) from++;
    while (to > from && /\s/.test(text[to - 1] ?? "")) to--;
    while (to - from > MAX_PASSAGE) {
      const part = text.slice(from, from + MAX_PASSAGE);
      const gap = Math.max(part.lastIndexOf(" "), part.lastIndexOf("，"), part.lastIndexOf("、"));
      const end = from + (gap > MAX_PASSAGE / 2 ? gap + 1 : MAX_PASSAGE);
      out.push([from, end]);
      from = end;
    }
    if (to > from) out.push([from, to]);
  };
  let from = 0;
  END.lastIndex = 0;
  for (let m = END.exec(text); m; m = END.exec(text)) {
    const to = m.index + m[0].length;
    const after = /^\s*(\S)/u.exec(text.slice(to, to + 40))?.[1] ?? "";
    if (m[0] === "\n") {
      // A hard line end inside a sentence, as a PDF has them.
      if (/\p{Ll}/u.test(after) && /[\p{L}\p{N},;)]\s*$/u.test(text.slice(Math.max(0, m.index - 4), m.index))) continue;
    } else if (m[0].startsWith(".") && m[0].length === 1) {
      if (/\p{Ll}/u.test(after) || (after && SHORT_FORM.test(text.slice(Math.max(from, m.index - 8), m.index)))) continue;
    }
    add(from, to);
    from = to;
  }
  add(from, text.length);
  return out;
}

/** Everything a run read, ready to be looked through. */
export interface ReadIndex {
  reads: readonly ReadText[];
  /** Every read is held whole. */
  whole: boolean;
  cuts: { read: ReadText; at: number; end: number }[];
  words: Map<string, number[]>;
}

/** Most characters looked through in all. Past it the index says it is not whole. */
export const MAX_READ_CHARS = 4_000_000;
/** Sentences taken between two pauses. */
const SLICE = 400;

/** Get the reads ready. `pause` runs between slices; a caller with a screen gives the browser a turn there. */
export async function indexReads(reads: readonly ReadText[], pause: () => Promise<void> | undefined = () => undefined): Promise<ReadIndex> {
  const index: ReadIndex = { reads, whole: reads.every((r) => r.whole), cuts: [], words: new Map() };
  let room = MAX_READ_CHARS;
  for (const read of reads) {
    if (read.text.length > room) index.whole = false;
    const text = read.text.slice(0, room);
    room -= text.length;
    for (const [at, end] of sentencesOf(text)) {
      const id = index.cuts.push({ read, at, end }) - 1;
      for (const w of wordsIn(text.slice(at, end))) {
        if (w.stop) continue;
        const have = index.words.get(w.key);
        if (!have) index.words.set(w.key, [id]);
        else if (have[have.length - 1] !== id) have.push(id);
      }
      if (id % SLICE === SLICE - 1) await pause();
    }
    if (room <= 0) break;
  }
  return index;
}

// ---------------------------------------------------------------- the match

const STRONG = 0.62;
const PARTLY = 0.36;
const FIGURE_WEIGHT = 1.6;
const NAME_WEIGHT = 1.5;
/** How many sentences are looked at closely for one claim. */
const CLOSE = 30;
/** Most passages shown for one claim. */
export const MAX_PASSAGES = 3;
/** Most of a selection that is looked for. */
export const MAX_CLAIM = 4_000;

/** A figure that has to be there: any but a bare 0 to 9, which a text may write as a word. */
const needed = (f: FigureToken): boolean => f.kind !== "number" || f.value >= 10 || !/^\d$/.test(f.text);

interface Claim { words: { key: string; weight: number; name?: string }[]; figures: FigureToken[]; order: string[]; total: number }

function claimOf(text: string, index: ReadIndex): Claim {
  const figures: FigureToken[] = [];
  for (const f of figuresIn(text)) if (needed(f) && !figures.some((x) => sameFigure(x, f))) figures.push(f);
  const words = new Map<string, { key: string; weight: number; name?: string }>();
  const all = wordsIn(text), n = index.cuts.length;
  for (const w of all) {
    // A figure is compared by its value, not as a word.
    if (w.stop || figures.some((f) => w.at < f.end && w.end > f.at)) continue;
    const seen = index.words.get(w.key)?.length ?? 0;
    const rare = 0.4 + Math.log((n + 1) / (Math.max(1, seen) + 0.5)) / Math.log(n + 2);
    const name = w.name ? text.slice(w.at, w.end) : undefined;
    const had = words.get(w.key);
    if (!had) words.set(w.key, { key: w.key, weight: Math.max(0.2, rare) * (name ? NAME_WEIGHT : 1), ...(name ? { name } : {}) });
  }
  const list = [...words.values()];
  return { words: list, figures, order: all.map((w) => w.key), total: list.reduce((s, w) => s + w.weight, 0) + figures.length * FIGURE_WEIGHT };
}

/** Whether `part` stands in `all`, word after word. */
function runIn(all: readonly string[], part: readonly string[]): boolean {
  if (!part.length || part.length > all.length) return false;
  for (let i = 0; i + part.length <= all.length; i++) if (part.every((k, j) => all[i + j] === k)) return true;
  return false;
}

interface Scored { at: number; end: number; read: ReadText; score: number; strength?: Strength; missing: string[]; id: number }

function score(claim: Claim, index: ReadIndex, id: number, read: ReadText, at: number, end: number): Scored {
  const text = read.text.slice(at, end);
  const words = wordsIn(text), keys = new Set(words.map((w) => w.key));
  const figures = claim.figures.length ? figuresIn(text) : [];
  const has = claim.words.filter((w) => keys.has(w.key));
  const hasFigures = claim.figures.filter((f) => figures.some((x) => sameFigure(f, x)));
  const names = claim.words.filter((w) => w.name), hasNames = names.filter((w) => keys.has(w.key));
  const got = has.reduce((s, w) => s + w.weight, 0) + hasFigures.length * FIGURE_WEIGHT;
  const share = claim.total ? got / claim.total : 0;
  const parts = claim.words.length + claim.figures.length, met = has.length + hasFigures.length;
  const said = claim.order.length > 1 && runIn(words.map((w) => w.key), claim.order);
  const whole = hasFigures.length === claim.figures.length && hasNames.length * 2 >= names.length;
  const strength: Strength | undefined = said || (whole && share >= STRONG && met >= Math.min(parts, 2)) ? "strong" : share >= PARTLY && met >= 2 ? "partly" : undefined;
  return {
    id, read, at, end, score: share + (said ? 1 : 0), ...(strength ? { strength } : {}),
    missing: [...claim.figures.filter((f) => !hasFigures.includes(f)).map((f) => f.text), ...names.filter((w) => !hasNames.includes(w) && !index.words.has(w.key)).map((w) => w.name ?? "")],
  };
}

/** The shared words of a passage, a run of them as one mark. Small words count only inside such a run. */
function marksIn(text: string, claim: Claim): [number, number][] {
  const mine = new Set(claim.order);
  const figures = claim.figures.length ? figuresIn(text).filter((x) => claim.figures.some((f) => sameFigure(f, x))) : [];
  const out: [number, number][] = [];
  let run: { at: number; end: number; real: boolean; realEnd: number } | undefined;
  const close = () => { if (run?.real) out.push([run.at, run.realEnd]); run = undefined; };
  for (const w of wordsIn(text)) {
    const figure = figures.find((f) => w.at < f.end && w.end > f.at);
    if (!figure && !mine.has(w.key)) { close(); continue; }
    const at = figure ? figure.at : w.at, end = figure ? figure.end : w.end, real = !!figure || !w.stop;
    if (run && !/[.;:!?\n]/.test(text.slice(run.end, at))) { run.end = Math.max(run.end, end); if (real) { run.real = true; run.realEnd = run.end; } }
    else { close(); if (real) run = { at, end, real, realEnd: end }; }
  }
  close();
  return out;
}

/** The best passages for one sentence, the best first: only good matches when there is one, else the near ones. */
function best(text: string, index: ReadIndex): Passage[] {
  const claim = claimOf(text, index);
  if (!claim.total) return [];
  const rough = new Map<number, number>();
  for (const w of claim.words) for (const id of index.words.get(w.key) ?? []) rough.set(id, (rough.get(id) ?? 0) + w.weight);
  for (const f of claim.figures) for (const id of index.words.get(keyOf(f.text.replace(/^[^\p{N}]+|[^\p{N}]+$/gu, ""))) ?? []) rough.set(id, (rough.get(id) ?? 0) + FIGURE_WEIGHT);
  const close = [...rough].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, CLOSE);
  const scored = close.flatMap(([id]) => {
    const cut = index.cuts[id];
    if (!cut) return [];
    const alone = score(claim, index, id, cut.read, cut.at, cut.end);
    let top = alone;
    // Two sentences side by side may say together what the answer says in one: each has to bring something of its own.
    for (const other of [index.cuts[id - 1], index.cuts[id + 1]]) {
      if (alone.score >= 1 || !other || other.read !== cut.read) continue;
      const at = Math.min(cut.at, other.at), end = Math.max(cut.end, other.end);
      if (end - at > MAX_PASSAGE * 1.5) continue;
      const both = score(claim, index, id, cut.read, at, end);
      if (both.strength && both.score >= Math.max(top.score, score(claim, index, id, other.read, other.at, other.end).score) + 0.12) top = both;
    }
    return top.strength ? [top] : [];
  }).sort((a, b) => b.score - a.score || Number(!!a.read.found) - Number(!!b.read.found) || a.id - b.id);
  const strong = scored.filter((s) => s.strength === "strong");
  const out: Passage[] = [], seen: string[] = [];
  for (const s of strong.length ? strong : scored) {
    const words = s.read.text.slice(s.at, s.end), plain = words.replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();
    // A page read twice, or a passage that is part of one already shown.
    if (seen.some((x) => x.includes(plain) || plain.includes(x))) continue;
    seen.push(plain);
    out.push({ from: s.read, text: words, marks: marksIn(words, claim), strength: s.strength ?? "partly", missing: s.missing });
    if (out.length === MAX_PASSAGES) break;
  }
  return out;
}

export interface Origin {
  passages: Passage[];
  /** How many sentences the words hold, and for how many of them something was found. */
  sentences: number;
  found: number;
}

/** Where some words of an answer stand in what was read. Several sentences give the best passage for each, at most three in all. */
export function whereFrom(claim: string, index: ReadIndex): Origin {
  const text = claim.slice(0, MAX_CLAIM);
  const parts = sentencesOf(text).map(([a, b]) => text.slice(a, b)).filter((s) => wordsIn(s).some((w) => !w.stop));
  if (parts.length < 2) {
    const passages = best(parts[0] ?? text, index);
    return { passages, sentences: parts.length, found: passages.length ? 1 : 0 };
  }
  const each = parts.map((s) => best(s, index)[0]).filter((p): p is Passage => !!p);
  const passages = each.filter((p, i) => each.findIndex((x) => x.from === p.from && x.text === p.text) === i);
  return { passages: passages.slice(0, MAX_PASSAGES), sentences: parts.length, found: each.length };
}

// ---------------------------------------------------------------- a whole answer

export interface CheckedSentence {
  text: string;
  /** It has a figure or a name, so where it was read matters more. */
  exact: boolean;
  passages: readonly Passage[];
  /** Figures and names that are in no passage found for it. */
  missing: readonly string[];
}

/** Most sentences of one answer that are looked for. */
export const MAX_SENTENCES = 150;

/** An answer's sentences as a person reads them: no headings, code, questions, bare links, or lines that only lead in to a list. */
export function claimsIn(markdown: string): string[] {
  const blocks: string[] = [];
  let open = false, listed = false;
  for (const raw of markdown.replace(/^ {0,3}(```|~~~)[\s\S]*?(?:^ {0,3}\1.*$|$(?![\s\S]))/gm, "\n").split("\n")) {
    const line = raw.replace(/^\s*(?:>\s?)+/, "").trim();
    const heading = /^#{1,6}\s+(.*)$/.exec(line) ?? /^\*\*([^*]+)\*\*:?$/.exec(line);
    if (heading) { open = false; listed = /^(?:sources|references|links)\W*$/i.test(heading[1] ?? ""); continue; }
    if (listed || !line || /^[|\s:-]+$/.test(line)) { open = false; continue; }
    const item = /^(?:[-*+•]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?/.exec(line);
    const text = (item ? line.slice(item[0].length) : line)
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\[\^?\d{1,3}\]/g, "").replace(/<[^>]+>|https?:\/\/\S+/g, " ")
      .replace(/(\*\*|__|~~|`)/g, "").replace(/(^|[^\w*])[*_](?=\S)|(\S)[*_](?=\W|$)/g, "$1$2").replace(/^\||\|$/g, "").replace(/\s*\|\s*/g, " · ").replace(/\s+/g, " ").trim();
    if (open && !item && !line.startsWith("|")) blocks[blocks.length - 1] += ` ${text}`;
    else blocks.push(text);
    open = !line.startsWith("|");
  }
  return blocks.flatMap((b) => sentencesOf(b).map(([from, to]) => b.slice(from, to)))
    .filter((s) => !/[?？:：]\s*$/.test(s) && (wordsIn(s).filter((w) => !w.stop).length >= 3)).slice(0, MAX_SENTENCES);
}

/** Every sentence of an answer with what was found for it. */
export async function checkAnswer(markdown: string, index: ReadIndex, pause: () => Promise<void> | undefined = () => undefined): Promise<CheckedSentence[]> {
  const out: CheckedSentence[] = [];
  for (const text of claimsIn(markdown)) {
    const passages = best(text, index);
    // A figure one passage lacks may be in the next one.
    const missing = passages.length ? (passages[0]?.missing ?? []).filter((m) => passages.every((p) => p.missing.includes(m))) : [];
    const claim = claimOf(text, index);
    out.push({ text, passages, missing, exact: claim.figures.length > 0 || claim.words.some((w) => w.name) });
    if (out.length % 10 === 0) await pause();
  }
  return out;
}

/** Whether something was found for a sentence, its figures and names included. */
export const isFound = (s: CheckedSentence): boolean => s.passages.length > 0 && !s.missing.length;
