// What a person typed, held beside the answer of the card: what is the same, what is off, and which of the four answers that comes
// to. Pure. It only suggests: the person knows best how well they knew it, and says so.
//
// What does not count: capitals, spaces, accents, the marks between sentences, an article in front, and a slip of the finger in a
// word that is long enough to tell. A number has no slips, since 1944 is another year than 1945, and neither has writing where one
// sign is a word (Chinese, Japanese). What stands in brackets may be left out, and of "car / automobile" one is enough.
import type { Pair } from "./decks";
import { gapWords } from "./gaps";
import type { Answer } from "./schedule";

export type Verdict = "right" | "near" | "part" | "wrong";
/** The bits of a text put one after another are that text. `off`: in what was typed, not in the answer; in the answer, left out. */
export interface Bit { text: string; is: "same" | "slip" | "off" }
export interface Judged {
  verdict: Verdict;
  /** What to say of it besides. `order`: a list in another order. `also`: the answer of another card that asks the same. */
  note?: "accents" | "order" | "also";
  /** The front of the card that has what was typed as its answer. */
  mixed?: string;
  typed: Bit[];
  answer: Bit[];
  /** The words that are not there, for whoever cannot see the marks. */
  missed: string[];
}

interface Word { from: number; to: number; /** Without accents and capitals. */ key: string; /** With its accents. */ exact: string }

// Letters of Latin, Greek and Cyrillic writing carry these over them, and Arabic and Hebrew their vowels. In other writing a mark is
// a letter of its own (Hindi) or makes another one (Japanese), so it stays.
const MARKS = /[\u0300-\u036f\u0591-\u05c7\u064b-\u065f\u0670]/gu;
const LETTERS: Record<string, string> = { ß: "ss", æ: "ae", œ: "oe", ø: "o", đ: "d", ð: "d", ł: "l", ı: "i", þ: "th", ё: "е" };
const bare = (s: string) => s.toLowerCase().normalize("NFKD").replace(MARKS, "").replace(/[ßæœøđðłıþё]/g, (c) => LETTERS[c] ?? c).normalize("NFC");
/** A number, a sign that is a word, a word, or a sign that counts, as in C++ or -5. Anything else only stands between words. */
const WORD = /\d+(?:[.,:]\d+)*|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]\p{M}*|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])[\p{L}\p{M}\p{N}])+(?:['’](?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])[\p{L}\p{M}])+)*|[\p{S}#%&*@\\]|(?<![\p{L}\p{N}])[-−](?=\p{N})/gu;

function wordsOf(text: string): Word[] {
  return [...text.matchAll(WORD)].map((m) => {
    const said = /^\d{1,3}(?:,\d{3})+$/.test(m[0]) ? m[0].replace(/,/g, "") : /^\d+,\d+$/.test(m[0]) ? m[0].replace(",", ".") : m[0].replace(/['’]/g, "").replace("−", "-");
    return { from: m.index, to: m.index + m[0].length, key: bare(said), exact: said.normalize("NFKC").toLowerCase() };
  });
}

const joined = (words: readonly Word[]) => words.map((w) => w.key).join("");
const FRONT_WORDS = new Set(["the", "a", "an", "to"]);
/** Writing in which a word has several letters, so that one wrong letter is seen as a slip. */
const SPELLED = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Armenian}\p{Script=Georgian}]+$/u;
const slipsIn = (key: string) => (key.length < 4 || !SPELLED.test(key) ? 0 : key.length < 8 ? 1 : 2);

/** Letters put in, left out, changed, or two that changed places. Past `max` it is only known to be more. */
export function apart(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let two: number[] = [], one = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1], swapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
      row[j] = Math.min((one[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (one[j - 1] ?? 0) + (same ? 0 : 1), swapped ? (two[j - 2] ?? 0) + 1 : Number.POSITIVE_INFINITY);
    }
    if (Math.min(...row) > max) return max + 1;
    two = one; one = row;
  }
  return one[b.length] ?? max + 1;
}
type Fit = "same" | "slip" | null;
const near = (typed: Word, wanted: Word): Fit => (typed.key === wanted.key ? "same" : slipsIn(wanted.key) && SPELLED.test(typed.key) && apart(typed.key, wanted.key, slipsIn(wanted.key)) <= slipsIn(wanted.key) ? "slip" : null);

type Match = [typed: number, wanted: number, fit: "same" | "slip"];
/** The most words that are in both, in the same order. */
function inOrder(typed: readonly Word[], wanted: readonly Word[]): Match[] {
  const fits = typed.map((t) => wanted.map((w) => near(t, w)));
  const best = Array.from({ length: typed.length + 1 }, () => new Array<number>(wanted.length + 1).fill(0));
  const worth = (f: Fit | undefined) => (f === "same" ? 1 : f === "slip" ? 0.9 : 0);
  for (let i = typed.length - 1; i >= 0; i--) for (let j = wanted.length - 1; j >= 0; j--) {
    const f = worth(fits[i]?.[j]);
    (best[i] as number[])[j] = Math.max(best[i + 1]?.[j] ?? 0, best[i]?.[j + 1] ?? 0, f ? f + (best[i + 1]?.[j + 1] ?? 0) : 0);
  }
  const out: Match[] = [];
  for (let i = 0, j = 0; i < typed.length && j < wanted.length;) {
    const f = fits[i]?.[j], here = best[i]?.[j] ?? 0;
    if (f && Math.abs(here - worth(f) - (best[i + 1]?.[j + 1] ?? 0)) < 1e-6) { out.push([i++, j++, f]); continue; }
    if (here === (best[i + 1]?.[j] ?? 0)) i++; else j++;
  }
  return out;
}
/** The same, each word wherever it stands: for a list that was typed in another order. */
function anywhere(typed: readonly Word[], wanted: readonly Word[]): Match[] {
  const left = new Set(wanted.keys()), out: Match[] = [];
  for (const kind of ["same", "slip"] as const) for (const [i, t] of typed.entries()) {
    if (out.some(([x]) => x === i)) continue;
    const j = [...left].find((n) => near(t, wanted[n] as Word) === kind);
    if (j !== undefined) { left.delete(j); out.push([i, j, kind]); }
  }
  return out;
}

const RANK: Record<Verdict, number> = { right: 3, near: 2, part: 1, wrong: 0 };
/** From this many words on, one that is left out does not make the answer another one. */
const LONG = 12;

interface Held { verdict: Verdict; note?: "accents" | "order"; share: number; matches: Match[]; wanted: readonly Word[] }
function hold(typed: readonly Word[], wanted: readonly Word[], list: boolean): Held {
  const accents = (ms: readonly Match[]) => ms.some(([i, j, f]) => f === "same" && typed[i]?.exact !== wanted[j]?.exact);
  // Spaces do not count: "icecream" is "ice cream".
  if (joined(typed) === joined(wanted)) {
    const matches: Match[] = typed.length === wanted.length ? typed.map((_, i) => [i, i, "same"]) : [];
    const other = matches.length ? accents(matches) : typed.map((w) => w.exact).join("") !== wanted.map((w) => w.exact).join("");
    return { verdict: "right", share: 1, wanted: [], matches: matches.length ? matches : typed.map((_, i) => [i, -1, "same"]), ...(other ? { note: "accents" } : {}) };
  }
  let matches = inOrder(typed, wanted), order = false;
  if (list && matches.length < wanted.length) { const all = anywhere(typed, wanted); if (all.length > matches.length) { matches = all; order = true; } }
  const small = (w: Word | undefined, n: number) => n === 0 && !!w && FRONT_WORDS.has(w.key);
  const extra = typed.filter((w, i) => !matches.some(([x]) => x === i) && !small(w, i)).length, out = wanted.filter((w, j) => !matches.some(([, x]) => x === j) && !small(w, j)).length;
  const slips = matches.filter(([, , f]) => f === "slip").length, share = (2 * matches.length) / (typed.length + wanted.length || 1);
  const whole = matches.length > 0 && !extra && !out && slips <= Math.max(1, Math.ceil(wanted.length / 5));
  const verdict: Verdict = whole ? (slips || order ? "near" : "right") : wanted.length >= LONG && share >= 0.9 ? "near" : share >= (wanted.length <= 3 ? 0.6 : 0.5) ? "part" : "wrong";
  return { verdict, share, matches, wanted, ...(whole && order ? { note: "order" } : whole && !slips && accents(matches) ? { note: "accents" } : {}) };
}

/** What would do as the answer: all of it, all but what stands in brackets, or one of several with a stroke between them. */
function enough(back: string, words: readonly Word[]): Word[][] {
  const out: Word[][] = [[...words]], take = (from: number, to: number) => words.filter((w) => w.from >= from && w.to <= to);
  const holes = [...back.matchAll(/\([^()]*\)|\[[^[\]]*\]|（[^（）]*）/g)].map((m): [number, number] => [m.index, m.index + m[0].length]);
  const open = (some: readonly Word[]) => some.filter((w) => !holes.some(([from, to]) => w.from >= from && w.to <= to));
  if (holes.length) out.push(open(words));
  if (!back.includes("\n") && back.length <= 160) {
    const cuts = [...back.matchAll(/\s\/\s|;|(?<=\p{L}{3})\/(?=\p{L}{3})/gu)].filter((m) => !holes.some(([from, to]) => m.index >= from && m.index < to));
    if (cuts.length) {
      let from = 0;
      for (const m of [...cuts, null]) { const some = take(from, m?.index ?? back.length); out.push(some, open(some)); from = m ? m.index + m[0].length : 0; }
    }
  }
  return out.filter((some) => some.length);
}

function bits(text: string, words: readonly Word[], is: (w: Word, n: number) => Bit["is"]): Bit[] {
  const out: Bit[] = [];
  const add = (part: string, kind: Bit["is"]) => { const last = out[out.length - 1]; if (!part) return; if (last?.is === kind) last.text += part; else out.push({ text: part, is: kind }); };
  let at = 0;
  for (const [n, w] of words.entries()) { const kind = is(w, n), last = out[out.length - 1]; add(text.slice(at, w.from), kind === "off" && last?.is === "off" ? "off" : "same"); add(text.slice(w.from, w.to), kind); at = w.to; }
  add(text.slice(at), "same");
  return out;
}

const plain = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** `others`: the other cards of the deck. */
export function judge(typed: string, card: Pair, others: readonly Pair[] = []): Judged {
  const said = wordsOf(typed), all = wordsOf(card.back);
  // An answer of marks only, like "?!", has no words to hold beside each other.
  if (!all.length || !said.length) {
    const same = plain(typed) !== "" && plain(typed) === plain(card.back);
    return { verdict: same ? "right" : "wrong", typed: typed ? [{ text: typed, is: same ? "same" : "off" }] : [], answer: [{ text: card.back, is: "same" }], missed: [] };
  }
  const list = /[,;、،\n]/.test(card.back);
  // Of a sentence with a gap, the words of the gap are enough.
  const gap = gapWords(card), inGap = all.filter((w) => gap.some(([from, to]) => w.from >= from && w.to <= to));
  const held = [...enough(card.back, all), ...(inGap.length ? [inGap] : [])].map((some) => hold(said, some, list)).reduce((a, b) => (RANK[b.verdict] - RANK[a.verdict] || b.share - a.share) > 0 ? b : a);
  const key = joined(said), has = held.verdict === "right" ? undefined : others.filter((c) => joined(wordsOf(c.back)) === key);
  if (has?.some((c) => plain(c.front) === plain(card.front))) return { verdict: "right", note: "also", typed: [{ text: typed, is: "same" }], answer: [{ text: card.back, is: "same" }], missed: [] };
  // One letter from the answer, and the answer of another card: that is no slip.
  const mixed = has?.[0]?.front, verdict = mixed !== undefined && held.verdict === "near" && !held.note ? "wrong" : held.verdict;
  const mine = new Map(held.matches.map(([i, , f]) => [i, f])), found = new Set(held.matches.map(([, j]) => held.wanted[j]));
  const gone = held.wanted.filter((w) => !found.has(w));
  return {
    verdict, ...(held.note && verdict !== "wrong" ? { note: held.note } : {}), ...(mixed === undefined ? {} : { mixed }),
    typed: bits(typed, said, (_, n) => mine.get(n) ?? "off"),
    // When nothing of it was there, every word would be marked, and that says nothing.
    answer: bits(card.back, all, (w) => (held.matches.length && gone.includes(w) ? "off" : "same")),
    missed: held.matches.length ? gone.map((w) => card.back.slice(w.from, w.to)) : [],
  };
}

const SUGGESTED: Record<Verdict, Answer> = { right: "good", near: "good", part: "hard", wrong: "again" };
/** With a hint it was not known by heart. */
export const suggested = (verdict: Verdict, hinted: boolean): Answer => (hinted && SUGGESTED[verdict] === "good" ? "hard" : SUGGESTED[verdict]);

const HINT_MAX = 80;
const runs = /[\p{L}\p{M}\p{N}]+/gu;
/** How many hints there are: each shows one letter more of every word, up to half of it. None for a long answer. */
export const hintsFor = (back: string): number => (back.length > HINT_MAX || back.includes("\n") ? 0 : Math.max(0, ...[...back.matchAll(runs)].map((m) => { const n = [...m[0]].length; return n < 2 ? 0 : Math.ceil(n / 2); })));
export const hinted = (back: string, n: number): string => back.replace(runs, (word) => { const all = [...word], shown = Math.min(n, Math.ceil(all.length / 2)); return all.slice(0, shown).join("") + "·".repeat(all.length - shown); });
