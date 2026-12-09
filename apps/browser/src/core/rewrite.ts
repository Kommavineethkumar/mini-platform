// The web, rewritten for you (Labs, frontier.html#rewritten-web). In Reader the person asks Mini to rewrite the article:
// shorter, plainer, or for a goal they type. This file is the part with no UI: it cuts the article into source sentences,
// makes a rewrite (with the person's model through the narrow `condense` path Pinch to shorten already uses, or on this device
// by keeping the page's own sentences), and grounds every sentence of a rewrite in the sentences of the page it came from.
//
// The rules it keeps:
// - Every sentence shown as part of the rewrite points to the source sentences it came from. A sentence of a model's rewrite
//   whose words are not found in the page, whose numbers are not in its source, or that says "not" where its source does not
//   (or the other way round) is not grounded, and comes back in `unchecked` so the view never shows it as fact.
// - What the rewrite left out comes back as passages of the original (`dropped`), each one restorable by the view.
// - Nothing is kept: a rewrite lives in memory with the view, and the article itself is never changed.
// - The model only ever sees the article's own text, as `condense/text` material; a goal never reaches it as an instruction
//   (the host takes none). For a goal, the passages that match the goal's words go as `keep`, which the host keeps word for word.
import { CONDENSE_LIMITS, clipForCondense, type CondenseKind, type CondenseLevel, type CondenseRequest, type CondenseResult } from "@mini/types";
import type { Block } from "./reader";

export type RewriteMode = "shorter" | "plainer" | "goal";

/** What the person asked for. `local` keeps it on this device: no model, only the page's own sentences. */
export interface RewriteAsk { mode: RewriteMode; goal?: string; local?: boolean }

/** What a rewrite needs from `mini.condense` (the same shape the kit's zoom region takes). */
export interface RewriteCondenser {
  text(req: CondenseRequest): Promise<CondenseResult>;
  peek?(text: string, level: CondenseLevel, kind?: CondenseKind, keep?: readonly string[]): CondenseResult | undefined;
}

/** One sentence of the original: its block (the article's block index), where it sits in that block's text, and its words. */
export interface SourceSentence {
  id: number;
  block: number;
  /** The block's place among the article's text blocks, from 1 (the paragraph number the view shows). */
  para: number;
  start: number;
  end: number;
  text: string;
  kind: Block["t"];
}

/** A sentence of the rewrite, grounded in the source sentences it came from (ids into `sentences`, in page order). */
export interface RewriteSentence { text: string; sources: number[] }
export interface RewriteParagraph { sentences: RewriteSentence[]; heading?: boolean }

/** A passage of the original the rewrite left out: consecutive source sentences of one block. */
export interface DroppedPassage { id: string; block: number; para: number; sentences: number[]; text: string; words: number; why: string }

/** A sentence of a model's rewrite that could not be found in the page, and why. Never shown as fact. */
export interface UncheckedSentence { text: string; why: string }

export interface Rewrite {
  ask: RewriteAsk;
  /** Who made it: the person's model, or this device keeping the page's own sentences. */
  engine: "model" | "local";
  sentences: SourceSentence[];
  paragraphs: RewriteParagraph[];
  unchecked: UncheckedSentence[];
  dropped: DroppedPassage[];
  /** Words of the original's text blocks, and of the grounded rewrite. */
  sourceWords: number;
  words: number;
  /** One plain sentence on how it was made, when there is something to say (local fallback, the model saw only the first part). */
  note?: string;
  /** Goal mode found nothing on the page that mentions the goal's words. */
  nothing?: boolean;
}

const TEXT_BLOCKS = new Set<Block["t"]>(["h", "p", "quote", "li", "code"]);
export const wordsOf = (s: string): number => { const t = s.trim(); return t ? t.split(/\s+/).length : 0; };

// ------------------------------------------------------------------------------------------------- sentences

let segmenter: Intl.Segmenter | null | undefined;
/** Sentence ranges in `text`, trimmed, by the platform's sentence breaker when there is one and a plain rule otherwise. */
export function splitSentences(text: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  const push = (a: number, b: number) => {
    while (a < b && /\s/.test(text[a])) a++;
    while (b > a && /\s/.test(text[b - 1])) b--;
    if (b > a) out.push({ start: a, end: b });
  };
  if (segmenter === undefined) segmenter = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function" ? new Intl.Segmenter("en", { granularity: "sentence" }) : null;
  if (segmenter) {
    for (const s of segmenter.segment(text)) push(s.index, s.index + s.segment.length);
  } else {
    const re = /[.!?…]+["'”’)\]]*\s+/g;
    let at = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) { push(at, m.index + m[0].length); at = m.index + m[0].length; }
    push(at, text.length);
  }
  // A break after a common abbreviation or an initial ("e.g. the", "J. Smith") is not a sentence end: join it to the next.
  const joined: { start: number; end: number }[] = [];
  for (const r of out) {
    const prev = joined[joined.length - 1];
    if (prev && /(?:\b(?:e\.g|i\.e|etc|vs|cf|Mr|Mrs|Ms|Dr|St|No|Fig|approx)\.|(?:^|\s)\p{Lu}\.)$/u.test(text.slice(prev.start, prev.end))) prev.end = r.end;
    else joined.push({ ...r });
  }
  return joined;
}

/** The article's text blocks cut into sentences. A code block is one sentence; figures are not part of the text. */
export function sentencesOf(blocks: readonly Block[]): SourceSentence[] {
  const out: SourceSentence[] = [];
  let para = 0;
  blocks.forEach((b, block) => {
    if (!TEXT_BLOCKS.has(b.t) || !b.text.trim()) return;
    para++;
    const ranges = b.t === "code" || b.t === "h" ? [{ start: 0, end: b.text.length }] : splitSentences(b.text);
    for (const r of ranges) out.push({ id: out.length, block, para, start: r.start, end: r.end, text: b.text.slice(r.start, r.end), kind: b.t });
  });
  return out;
}

// ------------------------------------------------------------------------------------------------- words

const STOP = new Set(("a an the and or but if then so as of at by for from in into on onto to with within about above after again against all also am are " +
  "be been being before below between both can could did do does doing down during each few further had has have having he her here hers " +
  "him his how i im is it its itself just me more most my myself once only other our ours out over own same she should some such than that " +
  "their theirs them themselves there these they this those through too under until up very was we were what when where which while who whom " +
  "why will would you your yours yourself ive youre theyre were thats theres lets ca wo").split(" "));
const NEG = new Set(["not", "no", "never", "none", "nor", "without", "neither", "nothing", "nobody", "cannot"]);

const flat = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[’']/g, "'").replace(/\b(\p{L}+)n't\b/gu, "$1 not").replace(/'/g, "");

/** A light stem, so "roasting", "roasted" and "roasts" meet "roast". */
export function stem(w: string): string {
  if (/^\d/.test(w)) return w;
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ied")) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith("es") && /(?:ss|sh|ch|x|z|[^aeiou]o)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

/** The words of a text as tokens: numbers without their thousands commas, words lower-cased. */
function tokens(s: string): string[] {
  return flat(s).replace(/(\d),(?=\d{3}\b)/g, "$1").match(/[\p{L}\p{N}]+(?:[.,]\d+)?/gu) ?? [];
}

/** Content words (stems) of a text: no stop words, no negations, no one-letter words. */
export function contentWords(s: string): Set<string> {
  const out = new Set<string>();
  for (const t of tokens(s)) if (!STOP.has(t) && !NEG.has(t) && (t.length > 1 || /\d/.test(t))) out.add(stem(t));
  return out;
}
const numbersOf = (s: string): Set<string> => new Set(tokens(s).filter((t) => /\d/.test(t)));
const negated = (s: string): boolean => tokens(s).some((t) => NEG.has(t));

// ------------------------------------------------------------------------------------------------- grounding

/** Enough of the sentence's words must be in its sources for it to count as coming from them. */
export const GROUND_COVERAGE = 0.75;
/** A rewritten sentence may draw on at most this many sentences of the page. */
const MAX_SOURCES = 3;

export interface GroundIndex { sentences: SourceSentence[]; words: Set<string>[]; byWord: Map<string, number[]> }
export function indexOf(sentences: SourceSentence[]): GroundIndex {
  const words = sentences.map((s) => contentWords(s.text));
  const byWord = new Map<string, number[]>();
  words.forEach((ws, i) => { for (const w of ws) { const l = byWord.get(w); if (l) l.push(i); else byWord.set(w, [i]); } });
  return { sentences, words, byWord };
}

export type Grounding = { ok: true; sources: number[] } | { ok: false; why: string };

/**
 * Where a sentence of a rewrite comes from in the page: the fewest source sentences (at most three) that hold at least
 * `GROUND_COVERAGE` of its content words, preferring ones near `near` (the last source used, so a rewrite that follows the page
 * stays in step). It is not grounded when too few of its words are in the page, when a number in it is not in its sources, or
 * when it says "not" where its sources do not (or its sources say "not" and it does not).
 */
export function ground(text: string, ix: GroundIndex, near = -1): Grounding {
  // Numbers are checked on their own below, so a changed number is named rather than counted as a missing word.
  const want = new Set([...contentWords(text)].filter((w) => !/^\d/.test(w)));
  if (!want.size) return { ok: false, why: "It says nothing Mini could look for in the page." };
  const hits = new Map<number, number>();
  for (const w of want) for (const i of ix.byWord.get(w) ?? []) hits.set(i, (hits.get(i) ?? 0) + 1);
  if (!hits.size) return { ok: false, why: "None of its words are in the page." };
  const dist = (i: number) => (near < 0 ? 0 : Math.abs(i - near - 1));
  const picked: number[] = [];
  const covered = new Set<string>();
  const gain = (i: number) => { let n = 0; for (const w of ix.words[i]) if (want.has(w) && !covered.has(w)) n++; return n; };
  while (picked.length < MAX_SOURCES && covered.size / want.size < 0.999) {
    let best = -1, bestGain = 0;
    for (const i of hits.keys()) {
      if (picked.includes(i)) continue;
      const g = gain(i);
      if (g > bestGain || (g === bestGain && g > 0 && dist(i) < dist(best))) { best = i; bestGain = g; }
    }
    // A second or third source has to bring more than a stray word.
    if (best < 0 || (picked.length && bestGain < 2 && bestGain / want.size < 0.2)) break;
    picked.push(best);
    for (const w of ix.words[best]) if (want.has(w)) covered.add(w);
    if (covered.size / want.size >= 0.9) break;
  }
  if (!picked.length || covered.size / want.size < GROUND_COVERAGE) return { ok: false, why: "Too few of its words are in the page." };
  const srcText = picked.map((i) => ix.sentences[i].text).join(" ");
  const have = numbersOf(srcText);
  for (const n of numbersOf(text)) if (!have.has(n)) return { ok: false, why: `The page doesn't say ${n} there.` };
  const neg = negated(text), srcNeg = picked.some((i) => negated(ix.sentences[i].text));
  if (neg && !srcNeg) return { ok: false, why: "It says \"not\" where the page doesn't." };
  if (!neg && srcNeg) return { ok: false, why: "The page says \"not\" there, and this doesn't." };
  return { ok: true, sources: picked.sort((a, b) => a - b) };
}

/** A model's answer as paragraphs of sentences: blank lines and list items start a paragraph, list markers go. */
export function paragraphsOf(answer: string): string[][] {
  const paras: string[][] = [];
  let cur: string[] = [];
  const end = () => { if (cur.length) paras.push(cur); cur = []; };
  for (const raw of answer.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) { end(); continue; }
    const item = /^(?:[-*•]|\d{1,3}[.)])\s+/.exec(line);
    if (item || /^#{1,6}\s/.test(line)) end();
    const text = line.replace(/^(?:[-*•]|\d{1,3}[.)]|#{1,6})\s+/, "").replace(/\*\*(.+?)\*\*/g, "$1");
    for (const r of splitSentences(text)) cur.push(text.slice(r.start, r.end));
    if (item || /^#{1,6}\s/.test(line)) end();
  }
  end();
  return paras;
}

// ------------------------------------------------------------------------------------------------- assembling

/** Group the source sentences no paragraph uses into passages of consecutive sentences in one block. Headings never count. */
export function droppedOf(sentences: readonly SourceSentence[], used: ReadonlySet<number>, why: (s: SourceSentence) => string): DroppedPassage[] {
  const out: DroppedPassage[] = [];
  let cur: SourceSentence[] = [];
  const end = () => {
    if (!cur.length) return;
    const first = cur[0];
    const text = cur.map((s) => s.text).join(" ");
    out.push({ id: `d${first.id}`, block: first.block, para: first.para, sentences: cur.map((s) => s.id), text, words: wordsOf(text), why: why(first) });
    cur = [];
  };
  for (const s of sentences) {
    if (used.has(s.id) || s.kind === "h") { end(); continue; }
    if (cur.length && cur[cur.length - 1].block !== s.block) end();
    cur.push(s);
  }
  end();
  return out;
}

const sourceWordsOf = (sentences: readonly SourceSentence[]) => sentences.reduce((n, s) => n + wordsOf(s.text), 0);

/** Keep these source sentences, in page order, one paragraph per block; a heading is kept when anything under it is. */
function keepSentences(sentences: readonly SourceSentence[], keep: ReadonlySet<number>): RewriteParagraph[] {
  const kept = new Set(keep);
  let heading: SourceSentence | null = null;
  for (const s of sentences) {
    if (s.kind === "h") { heading = s; continue; }
    if (kept.has(s.id) && heading) { kept.add(heading.id); heading = null; }
  }
  const paras: RewriteParagraph[] = [];
  let block = -1;
  for (const s of sentences) {
    if (!kept.has(s.id)) continue;
    const one: RewriteSentence = { text: s.text, sources: [s.id] };
    if (s.block === block) paras[paras.length - 1].sentences.push(one);
    else paras.push(s.kind === "h" ? { sentences: [one], heading: true } : { sentences: [one] });
    block = s.block;
  }
  return paras;
}

const usedBy = (paras: readonly RewriteParagraph[]) => new Set(paras.flatMap((p) => p.sentences.flatMap((s) => s.sources)));
const wordsIn = (paras: readonly RewriteParagraph[]) => paras.reduce((n, p) => n + p.sentences.reduce((m, s) => m + wordsOf(s.text), 0), 0);

// ------------------------------------------------------------------------------------------------- local rewrites

/** The goal's own words, for matching and for saying what a passage did not mention. */
export function goalWords(goal: string): Set<string> { return contentWords(goal); }

/** How much a sentence speaks to the goal: how many of the goal's words it has. */
export function goalScore(s: SourceSentence, goal: ReadonlySet<string>): number {
  let n = 0;
  for (const w of contentWords(s.text)) if (goal.has(w)) n++;
  return n;
}

/** The sentences that match the goal: any of its words, or two once more than half the page would match one. */
export function goalMatches(sentences: readonly SourceSentence[], goal: ReadonlySet<string>): number[] {
  if (!goal.size) return [];
  const scored = sentences.filter((s) => s.kind !== "h").map((s) => ({ id: s.id, n: goalScore(s, goal) })).filter((x) => x.n > 0);
  const body = sentences.filter((s) => s.kind !== "h").length;
  const min = goal.size > 1 && scored.length > body / 2 && scored.some((x) => x.n >= 2) ? 2 : 1;
  return scored.filter((x) => x.n >= min).map((x) => x.id);
}

/** Plain enough to keep in a plainer page: not long, no stacked clauses, mostly short words. */
export function plainness(text: string): { plain: boolean; why: string } {
  const n = wordsOf(text);
  if (n > 25) return { plain: false, why: `a long sentence (${n} words)` };
  const clauses = (text.match(/[;:()—–]/g) ?? []).length + (text.match(/,/g) ?? []).length / 2;
  if (clauses >= 2) return { plain: false, why: "a sentence with several asides" };
  const ws = text.match(/\p{L}+/gu) ?? [];
  const long = ws.filter((w) => w.length >= 11).length;
  if (ws.length && long / ws.length > 0.2) return { plain: false, why: "a sentence with many long words" };
  return { plain: true, why: "" };
}

/** The main points: sentences scored by how much of the page's vocabulary they carry and where they stand, about a third of the words. */
export function mainPoints(sentences: readonly SourceSentence[]): Set<number> {
  const body = sentences.filter((s) => s.kind !== "h" && s.kind !== "code");
  const df = new Map<string, number>();
  const words = new Map<number, Set<string>>();
  for (const s of body) { const ws = contentWords(s.text); words.set(s.id, ws); for (const w of ws) df.set(w, (df.get(w) ?? 0) + 1); }
  const firstOf = new Set<number>();
  let lastBlock = -1;
  for (const s of body) { if (s.block !== lastBlock) firstOf.add(s.id); lastBlock = s.block; }
  const score = (s: SourceSentence) => {
    const ws = words.get(s.id) ?? new Set<string>();
    let sum = 0;
    for (const w of ws) sum += Math.log(1 + (df.get(w) ?? 1));
    const n = wordsOf(s.text);
    let v = ws.size ? sum / Math.sqrt(Math.max(n, 1)) : 0;
    if (firstOf.has(s.id)) v *= 1.5;
    if (s.id === body[0]?.id) v *= 2;
    if (n < 5) v *= 0.3;
    return v;
  };
  const total = sourceWordsOf(body);
  const budget = Math.max(CONDENSE_LIMITS.shortMinWords, Math.round(total / 3));
  const keep = new Set<number>();
  let used = 0;
  for (const s of [...body].sort((a, b) => score(b) - score(a) || a.id - b.id)) {
    if (used >= budget) break;
    keep.add(s.id);
    used += wordsOf(s.text);
  }
  return keep;
}

const GOAL_WHY = (goal: string) => `Doesn't mention ${goal.trim().length > 40 ? "your goal's words" : `"${goal.trim()}"`}`;

/** A rewrite made on this device: only the page's own sentences, chosen for the ask. Always grounded, word for word. */
export function localRewrite(blocks: readonly Block[], ask: RewriteAsk, note?: string): Rewrite {
  const sentences = sentencesOf(blocks);
  const sourceWords = sourceWordsOf(sentences.filter((s) => s.kind !== "h"));
  let keep: Set<number>;
  let why: (s: SourceSentence) => string;
  let nothing = false;
  if (ask.mode === "goal") {
    keep = new Set(goalMatches(sentences, goalWords(ask.goal ?? "")));
    nothing = keep.size === 0;
    why = () => GOAL_WHY(ask.goal ?? "");
  } else if (ask.mode === "plainer") {
    keep = new Set(sentences.filter((s) => s.kind !== "h" && s.kind !== "code" && plainness(s.text).plain).map((s) => s.id));
    why = (s) => (s.kind === "code" ? "Code" : `${plainness(s.text).why.replace(/^a /, "A ")}`);
  } else {
    keep = mainPoints(sentences);
    why = () => "Not among the main points";
  }
  const paragraphs = keepSentences(sentences, keep);
  return {
    ask: { ...ask, local: true }, engine: "local", sentences, paragraphs, unchecked: [], sourceWords, words: wordsIn(paragraphs),
    dropped: nothing ? [] : droppedOf(sentences, usedBy(paragraphs), why), ...(note ? { note } : {}), ...(nothing ? { nothing } : {}),
  };
}

// ------------------------------------------------------------------------------------------------- model rewrites

/** The article as one text for the model: its text blocks, a blank line between them (what Pinch to shorten sends too). */
export const articleText = (blocks: readonly Block[]): string => blocks.filter((b) => TEXT_BLOCKS.has(b.t) && b.text.trim()).map((b) => b.text).join("\n\n");

/** The passages a goal keeps word for word through the model: the matching sentences, best first, within the host's limits, in page order. */
export function goalKeep(sentences: readonly SourceSentence[], goal: string): string[] {
  const g = goalWords(goal);
  const byId = new Map(sentences.map((s) => [s.id, s]));
  return goalMatches(sentences, g)
    .flatMap((id) => byId.get(id) ?? [])
    .filter((s) => Array.from(s.text).length <= CONDENSE_LIMITS.keepChars)
    .sort((a, b) => goalScore(b, g) - goalScore(a, g) || a.id - b.id)
    .slice(0, CONDENSE_LIMITS.keep)
    .sort((a, b) => a.id - b.id)
    .map((s) => s.text);
}

/** Ground a model's answer against the article: grounded sentences make the rewrite, the rest come back unchecked. */
export function groundAnswer(blocks: readonly Block[], answer: string, ask: RewriteAsk, note?: string): Rewrite {
  const sentences = sentencesOf(blocks);
  const ix = indexOf(sentences);
  const paragraphs: RewriteParagraph[] = [];
  const unchecked: UncheckedSentence[] = [];
  let near = -1;
  for (const para of paragraphsOf(answer)) {
    const out: RewriteSentence[] = [];
    for (const text of para) {
      const g = ground(text, ix, near);
      if (g.ok) { out.push({ text, sources: g.sources }); near = g.sources[g.sources.length - 1]; }
      else unchecked.push({ text, why: g.why });
    }
    if (!out.length) continue;
    const heading = out.length === 1 && out[0].sources.every((i) => sentences[i].kind === "h");
    paragraphs.push(heading ? { sentences: out, heading } : { sentences: out });
  }
  const why = ask.mode === "goal" ? GOAL_WHY(ask.goal ?? "") : "Left out of the rewrite";
  return {
    ask, engine: "model", sentences, paragraphs, unchecked, sourceWords: sourceWordsOf(sentences.filter((s) => s.kind !== "h")),
    words: wordsIn(paragraphs), dropped: droppedOf(sentences, usedBy(paragraphs), () => why), ...(note ? { note } : {}),
  };
}

const errorText = (e: unknown) => (e && typeof e === "object" && "message" in e && typeof (e as Error).message === "string" ? (e as Error).message : "it didn't answer");

/**
 * Make a rewrite for `ask`. Plainer, a local ask, a goal that matches nothing, or no condenser stay on this device. Otherwise the
 * article goes to the person's model through `condense/text` (level `short`, kind `article`), with a goal's matching passages
 * as `keep`, and the answer is grounded. When the model fails, the same ask is made on this device and `modelFailed` says why.
 * Never call this for a private tab: the caller checks that, and the view never offers it there.
 */
export async function makeRewrite(blocks: readonly Block[], ask: RewriteAsk, condenser: RewriteCondenser | null): Promise<{ rewrite: Rewrite; modelFailed?: string }> {
  const local = (note?: string) => ({ rewrite: localRewrite(blocks, ask, note) });
  if (ask.mode === "plainer") return local("Plainer keeps the page's plainest sentences as they are, on this device: your model can shorten a page but not reword it.");
  if (ask.local || !condenser) return local(condenser ? undefined : "No model is set up, so this keeps the page's own sentences, chosen on this device.");
  const sentences = sentencesOf(blocks);
  const keep = ask.mode === "goal" ? goalKeep(sentences, ask.goal ?? "") : [];
  if (ask.mode === "goal" && !keep.length) return local();
  const clip = clipForCondense(articleText(blocks));
  try {
    const r = await condenser.text({ text: clip.text, level: "short", kind: "article", ...(keep.length ? { keep } : {}) });
    const parts = [
      clip.clipped ? `Your model saw the first ${wordsOf(clip.text)} words of the page.` : "",
      keep.length ? `It kept the ${keep.length === 1 ? "passage" : `${keep.length} passages`} that match your goal word for word.` : "",
      r.unchanged ? "Your model gave the page back as it was." : "",
    ].filter(Boolean);
    return { rewrite: groundAnswer(blocks, r.text, ask, parts.join(" ") || undefined) };
  } catch (e) {
    const why = errorText(e);
    return { ...local(`Your model couldn't do it (${why}), so this keeps the page's own sentences, chosen on this device.`), modelFailed: why };
  }
}

// ------------------------------------------------------------------------------------------------- the view's order

export type RewriteItem =
  | { kind: "para"; para: RewriteParagraph; key: string }
  | { kind: "restored"; passage: DroppedPassage };

/**
 * The rewrite's paragraphs with the restored passages put back where they stood in the page: before the first sentence that
 * comes after them, splitting a paragraph of the rewrite there if need be.
 */
export function withRestored(rw: Pick<Rewrite, "paragraphs" | "dropped">, restored: ReadonlySet<string>): RewriteItem[] {
  const back = rw.dropped.filter((d) => restored.has(d.id));
  const items: RewriteItem[] = [];
  let k = 0;
  rw.paragraphs.forEach((para, at) => {
    let chunk: RewriteSentence[] = [];
    let part = 0;
    const flush = () => {
      if (!chunk.length) return;
      items.push({ kind: "para", para: para.heading ? { sentences: chunk, heading: true } : { sentences: chunk }, key: `${at}.${part++}` });
      chunk = [];
    };
    for (const s of para.sentences) {
      const first = Math.min(...s.sources);
      if (k < back.length && back[k].sentences[0] < first) {
        flush();
        while (k < back.length && back[k].sentences[0] < first) items.push({ kind: "restored", passage: back[k++] });
      }
      chunk.push(s);
    }
    flush();
  });
  while (k < back.length) items.push({ kind: "restored", passage: back[k++] });
  return items;
}

/** "Kept 212 of 804 words": the grounded rewrite plus what was restored, against the original's text. */
export function keptLine(rw: Pick<Rewrite, "words" | "sourceWords" | "dropped" | "unchecked">, restored: ReadonlySet<string>): string {
  const back = rw.dropped.filter((d) => restored.has(d.id)).reduce((n, d) => n + d.words, 0);
  const shown = rw.words + back;
  const off = rw.unchecked.length ? ` · ${rw.unchecked.length} sentence${rw.unchecked.length === 1 ? "" : "s"} not found in the page` : "";
  return `${shown} of ${rw.sourceWords} words${off}`;
}
