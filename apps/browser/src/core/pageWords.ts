// Find pages by what they said (Labs, `labsPageWords`; docs/design/find-by-words.md): the words. How a page's text becomes a list
// of its different words, how what a person types is understood, which kept pages hold it, and the sentence to show. Pure: the
// store is core/pageWordsStore.ts, when a page is read is src/pageWords.ts.
//
// Forgiving: capitals, accents and full-width letters don't count, several words may stand anywhere, the start of a word is enough,
// and a simple plural finds its singular and back. Words in quotes are looked for as they stand, one after the other.

/** Letters that no accent rule takes apart. */
const LETTERS: Record<string, string> = { ß: "ss", æ: "ae", œ: "oe", ø: "o", đ: "d", ð: "d", þ: "th", ł: "l", ı: "i", ς: "σ" };
const ODD_LETTER = /[ßæœøđðþłıς]/g;
/** Accents on Latin, Greek and Cyrillic letters, Hebrew points and Arabic vowel signs: often left out when typing. Vowels of other scripts are not. */
const ACCENTS = /[\u0300-\u036f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u0640\u064b-\u065f\u0670]/g;

/** One text as it is compared: no capitals, no accents. Line breaks stay where they are. */
export function fold(s: string): string {
  if (!/[^ -~\s]/.test(s)) return s.toLowerCase();
  return s.normalize("NFKD").replace(ACCENTS, "").toLowerCase().replace(ODD_LETTER, (c) => LETTERS[c] ?? c).normalize("NFC");
}

const WORD = /[\p{L}\p{N}\p{M}]+/gu;
/** Scripts written without spaces: a run of them is kept as pairs of neighbouring characters. */
const DENSE = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}";
const RUN = new RegExp(`[${DENSE}]+|[^${DENSE}]+`, "gu");
const IS_DENSE = new RegExp(`^[${DENSE}]`, "u");

/** The words of an already folded text, in order: a run of a script without spaces is one word. */
function wordsIn(folded: string): string[] {
  const out: string[] = [];
  for (const w of folded.match(WORD) ?? []) for (const run of w.match(RUN) ?? []) out.push(run);
  return out;
}
const pairs = (run: string): string[] => {
  const c = Array.from(run);
  return c.length < 2 ? [run] : c.slice(1).map((x, i) => (c[i] ?? "") + x);
};

/** Every different word of a page (its title too), sorted, as one line with a space on both sides of each. What a search looks through. */
export function wordList(title: string, text: string): string {
  const seen = new Set<string>();
  for (const w of wordsIn(fold(`${title}\n${text}`))) {
    if (!IS_DENSE.test(w)) { seen.add(w.length > 40 ? w.slice(0, 40) : w); continue; }
    for (const p of pairs(w)) seen.add(p);
    // The last character begins no pair, so it is kept alone: one typed character finds it too.
    seen.add(Array.from(w).pop() ?? w);
  }
  return ` ${[...seen].sort().join(" ")} `;
}

// ---------------------------------------------------------------- what was typed

/** One way a word may stand in the text. `whole`: as this word and no longer one. */
interface Form { text: string; whole?: true }
/** One thing the page has to hold: a word (in any of its forms), or words in quotes, in that order. */
export interface Term { forms: Form[]; phrase?: string[] }
export interface WordQuery { terms: Term[]; key: string }

/** The other number of a simple plural: recipes and recipe, stories and story, boxes and box. */
function otherNumber(w: string): string[] {
  if (w.length < 4 || !/^[a-z]+$/.test(w)) return [];
  if (/[^aeiou]ies$/.test(w)) return [`${w.slice(0, -3)}y`];
  if (/(s|x|z|ch|sh|o)es$/.test(w)) return [w.slice(0, -2), w.slice(0, -1)];
  if (/[^sui]s$/.test(w)) return [w.slice(0, -1)];
  if (/[^aeiou]y$/.test(w)) return [`${w.slice(0, -1)}ies`];
  return [];
}

const QUOTED = /["“”„«»「『]([^"“”„«»「」『』]+)["“”«»」』]/gu;
/** Most things looked for at once; the rest of a pasted paragraph would not make the answer better. */
export const MAX_TERMS = 12;

/** What a person typed, understood. Null when it holds nothing to look for: only a single Latin letter, or only signs. */
export function readQuery(typed: string): WordQuery | null {
  const terms: Term[] = [];
  const rest = fold(typed.slice(0, 400)).replace(QUOTED, (_all, inside: string) => {
    const phrase = wordsIn(inside);
    if (phrase.length) terms.push({ forms: [], phrase });
    return " ";
  });
  const words = [...new Set(wordsIn(rest))];
  // Letters a person has only begun to type say nothing yet, next to a word that does.
  for (const w of words) if (w.length > 1 || IS_DENSE.test(w) || /\d/.test(w)) terms.push({ forms: [{ text: w }, ...otherNumber(w).map((text) => ({ text, whole: true as const }))] });
  if (!terms.length) return null;
  const kept = terms.slice(0, MAX_TERMS);
  return { terms: kept, key: JSON.stringify(kept) };
}

/** The first word of a sorted list that is `w` or begins with it, or "". Halving the line finds it in a dozen looks. */
function wordFrom(list: string, w: string): string {
  let lo = 0, hi = list.length - 1; // both on a space: every word before `lo` sorts before `w`, every word from `hi` on does not
  while (lo < hi) {
    const at = list.lastIndexOf(" ", Math.max(lo, (lo + hi - 1) >> 1)), end = list.indexOf(" ", at + 1);
    if (list.slice(at + 1, end) < w) lo = end; else hi = at;
  }
  const word = list.slice(lo + 1, list.indexOf(" ", lo + 1));
  return word.startsWith(w) ? word : "";
}
const holds = (list: string, f: Form): boolean => {
  if (IS_DENSE.test(f.text)) return pairs(f.text).every((p) => wordFrom(list, p) !== "");
  const word = wordFrom(list, f.text);
  return f.whole ? word === f.text : word !== "";
};
/** Whether a page's word list can hold the query. For words in quotes only that each is there: their order is read from the text. */
export function listHolds(list: string, q: WordQuery): boolean {
  return q.terms.every((t) => (t.phrase ? t.phrase.every((text) => holds(list, { text, whole: true })) : t.forms.some((f) => holds(list, f))));
}
/** How many of the words stand there whole, not only as the start of a longer one: such pages come first. */
function wholeWords(list: string, q: WordQuery): number {
  return q.terms.reduce((n, t) => n + (t.phrase || t.forms.some((f) => wordFrom(list, f.text) === f.text) ? 1 : 0), 0);
}

export interface Listed { k: string; url: string; title: string; seen: number; words: string; profile?: string }
/** The pages whose words hold the query, the likeliest first, then the one read last. */
export function pagesHolding<T extends Listed>(pages: readonly T[], q: WordQuery, only: (p: T) => boolean = () => true): T[] {
  const found: { p: T; whole: number }[] = [];
  for (const p of pages) if (listHolds(p.words, q) && only(p)) found.push({ p, whole: wholeWords(p.words, q) });
  return found.sort((a, b) => b.whole - a.whole || b.p.seen - a.p.seen).map((f) => f.p);
}

// ---------------------------------------------------------------- the sentence

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LETTER = "\\p{L}\\p{N}\\p{M}";
function termRe(t: Term): RegExp {
  if (t.phrase) {
    const [first = "", ...more] = t.phrase;
    let src = esc(first), was = first;
    // Neighbours of a script without spaces may touch; between words there is at least one sign, and at most a few.
    for (const w of more) { src += `[^${LETTER}\\n]{${IS_DENSE.test(was) || IS_DENSE.test(w) ? 0 : 1},4}${esc(w)}`; was = w; }
    return new RegExp(`${IS_DENSE.test(first) ? "" : `(?<![${LETTER}])`}${src}${IS_DENSE.test(was) ? "" : `(?![${LETTER}])`}`, "gu");
  }
  return new RegExp(t.forms.map((f) => {
    if (IS_DENSE.test(f.text)) return esc(f.text);
    // After a script without spaces a Latin word may begin at once.
    return `(?:(?<![${LETTER}])|(?<=[${DENSE}]))${esc(f.text)}${f.whole ? `(?![${LETTER}])` : `[${LETTER}]*`}`;
  }).join("|"), "gu");
}

/** A sentence ends at its sign and a space, or at a sign of a script without spaces. */
const SENTENCE = /[^.!?。！？।॥]*(?:[.!?]+["'”’»)\]]*(?=\s|$)|[。！？।॥]+[」』）]*|[.!?]+|$)\s*/gu;
/** A full stop that ends no sentence: in the middle of a number or an address, after a title or an initial (Dr., J.), in e.g. or z. B. */
const GOES_ON = /\.$|(?:^|[\s(])\p{Lu}\p{L}{0,2}\.\s*$|(?:^|[\s(])\p{L}\.\s?\p{L}\.\s*$/u;
/** The sentences of one paragraph, as they are written, the space after each included. */
export function sentencesOf(paragraph: string): string[] {
  const out: string[] = [];
  for (const m of paragraph.match(SENTENCE) ?? []) {
    if (!m) continue;
    const last = out[out.length - 1];
    if (last !== undefined && GOES_ON.test(last)) out[out.length - 1] = last + m; else out.push(m);
  }
  return out;
}

/** Where a query's words stand in a text, as offsets of the text itself (folding can change its length). */
export function marksIn(text: string, q: WordQuery): [number, number][] {
  let folded = "";
  const from: number[] = [], to: number[] = [];
  // A letter and the accents after it are folded together.
  for (const m of text.matchAll(/\P{M}\p{M}*|\p{M}+/gsu)) {
    const f = fold(m[0]), at = m.index ?? 0;
    for (let i = 0; i < f.length; i++) { from.push(at); to.push(at + m[0].length); }
    folded += f;
  }
  const hits: [number, number][] = [];
  for (const t of q.terms) for (const m of folded.matchAll(termRe(t))) {
    if (!m[0]) continue;
    const a = from[m.index ?? 0], b = to[(m.index ?? 0) + m[0].length - 1];
    if (a !== undefined && b !== undefined) hits.push([a, b]);
  }
  hits.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: [number, number][] = [];
  for (const h of hits) {
    const last = out[out.length - 1];
    if (last && h[0] <= last[1]) last[1] = Math.max(last[1], h[1]); else out.push([...h]);
  }
  return out;
}

/** What a result shows of a page. */
export interface Passage {
  /** The words shown, cut to a line or two, and where the matches stand in them. */
  text: string;
  marks: [number, number][];
  /** The sentence to look for on the page. */
  quote: string;
  /** The line of the kept text it is in, among `linesOf(text)`. */
  at: number;
  /** How many of the things looked for stand in this sentence, and in its paragraph. */
  here: number;
  near: number;
}
/** The paragraphs of a kept text. Folding leaves the line breaks alone, so a folded text has the same ones. */
export const linesOf = (text: string): string[] => text.split(/\n+/);

/** Most characters a result shows, and the shortest sentence shown alone. */
const SHOWN = 220, SHORT = 90;
/** Most characters looked for on the page. */
const QUOTE = 300;

/** A cut of `s` around its first match that ends between words. */
function cutAround(s: string, first: [number, number] | undefined, most: number): { text: string; from: number } {
  if (s.length <= most) return { text: s, from: 0 };
  const at = first?.[0] ?? 0;
  let a = at < most * 0.6 ? 0 : Math.max(0, at - Math.floor(most / 3)), b = Math.min(s.length, a + most);
  if (b === s.length) a = Math.max(0, b - most);
  if (a > 0) { const sp = s.indexOf(" ", a); if (sp >= 0 && sp < at) a = sp + 1; }
  if (b < s.length) { const sp = s.lastIndexOf(" ", b); if (sp > (first?.[1] ?? a + most / 2)) b = sp; }
  // Never through the middle of a character made of two halves.
  if (/[\uDC00-\uDFFF]/.test(s[a] ?? "")) a++;
  if (/[\uD800-\uDBFF]/.test(s[b - 1] ?? "")) b--;
  return { text: s.slice(a, b), from: a };
}

/**
 * The best sentence of a kept text for a query, or null when a phrase in quotes is nowhere in it, or none of the words are. Among
 * equals the one with words its title doesn't already say.
 */
export function passageFor(text: string, q: WordQuery, title = ""): Passage | null {
  const paras = linesOf(text), res = q.terms.map(termRe);
  // Most paragraphs hold none of it: a plain look says so long before the pattern would.
  const plain = q.terms.map((t) => t.phrase?.slice(0, 1) ?? t.forms.map((f) => f.text));
  const has = (i: number, folded: string) => {
    const re = res[i];
    if (!re || !plain[i]?.some((w) => folded.includes(w))) return false;
    re.lastIndex = 0;
    return re.test(folded);
  };
  const foldedTitle = fold(title), worth = res.map((_, i) => (has(i, foldedTitle) ? 1 : 1.01)), all = worth.reduce((a, b) => a + b, 0);
  /** The whole part says how many of them stand there. */
  const count = (folded: string) => worth.reduce((n, w, i) => n + (has(i, folded) ? w : 0), 0);
  const foldedAll = fold(text);
  if (!q.terms.every((t, i) => !t.phrase || has(i, foldedAll))) return null;
  const foldedParas = linesOf(foldedAll);
  let best = -1, near = 0;
  for (let i = 0; i < paras.length && near < all; i++) {
    const n = count(foldedParas[i] ?? "");
    if (n > near) { near = n; best = i; }
  }
  const para = paras[best]?.trim();
  if (!para) return null;
  const sentences = sentencesOf(para);
  let pick = 0, here = 0;
  sentences.forEach((s, i) => { const n = count(fold(s)); if (n > here) { here = n; pick = i; } });
  // A match that runs over the end of a sentence: the paragraph itself is the passage.
  const sentence = here ? sentences[pick] ?? para : para;
  let shown = sentence;
  for (let i = pick + 1; here && shown.trim().length < SHORT && i < sentences.length && shown.length + (sentences[i]?.length ?? 0) <= SHOWN; i++) shown += sentences[i] ?? "";
  shown = shown.trim();
  const marks = marksIn(shown, q), cut = cutAround(shown, marks[0], SHOWN);
  const lead = cut.from > 0 ? "…" : "", tail = cut.from + cut.text.length < shown.length ? "…" : "";
  const quoteOf = sentence.trim();
  return {
    text: lead + cut.text + tail, at: best, here: Math.floor(here), near: Math.floor(near),
    marks: marks.filter(([a, b]) => b > cut.from && a < cut.from + cut.text.length)
      .map(([a, b]) => [Math.max(a, cut.from) - cut.from + lead.length, Math.min(b, cut.from + cut.text.length) - cut.from + lead.length]),
    quote: cutAround(quoteOf, marksIn(quoteOf, q)[0], QUOTE).text.trim(),
  };
}
