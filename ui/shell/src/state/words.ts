// The words of the launcher's search (state/rank.ts): how two spellings of a word are the same word, and which word was meant
// when a letter slipped. Pure.

const NON_ASCII = /[\x80-\uffff]/;
/** Lower case, accents off, a curly apostrophe as a straight one. The ASCII path skips Unicode work on nearly every string. */
export const fold = (s: string): string =>
  NON_ASCII.test(s) ? s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2018\u2019]/g, "'") : s.toLowerCase();

/** What stands between two words of a title or a keyword. */
const BETWEEN = /[^\p{L}\p{N}]+/u;
export const wordsIn = (s: string): string[] => fold(s).split(BETWEEN).filter(Boolean);

// ---------------------------------------------------------------- other ways to write one word

/** How a British spelling turns into the American one, and back. A word that is neither turns into nothing anyone wrote, and finds nothing. */
const SPELLINGS: readonly (readonly [RegExp, string])[] = [
  [/our/, "or"], [/or/, "our"], // colour, favourite
  [/([a-z]{3})is/, "$1iz"], [/([a-z]{3})iz/, "$1is"], // organisation, customise
  [/([a-z]{3})tre/, "$1ter"], [/([a-z]{3})ter/, "$1tre"], // centre
  [/([a-z]{2})ll(ed|ing)$/, "$1l$2"], [/([a-z]{2}[^l])l(ed|ing)$/, "$1ll$2"], // cancelled
  [/ence$/, "ense"], [/ense$/, "ence"], // licence
  [/grey/, "gray"], [/gray/, "grey"],
  [/ogue$/, "og"], [/og$/, "ogue"], // catalogue
];

/** One of it for several of it, and the other way round for a word whose ending changes. */
function otherNumber(w: string): string | null {
  if (w.length < 4) return null;
  if (/[^aeiou]ies$/.test(w)) return `${w.slice(0, -3)}y`;
  if (/(ch|sh|x|ss)es$/.test(w)) return w.slice(0, -2);
  if (/[^aeious]y$/.test(w)) return `${w.slice(0, -1)}ies`;
  return /[^si]s$/.test(w) ? w.slice(0, -1) : null;
}

/** The other ways `word` (folded) may be written: its singular, its other spelling, and without its hyphen. */
export function variantsOf(word: string): string[] {
  const out = new Set<string>();
  const add = (w: string | null) => { if (w && w !== word && w.length > 2) out.add(w); };
  if (word.length < 4 || /\d/.test(word)) return [];
  const number = otherNumber(word);
  add(number);
  for (const w of number ? [word, number] : [word]) {
    for (const [from, to] of SPELLINGS) if (from.test(w)) add(w.replace(from, to));
  }
  if (/^[a-z]+-[a-z]+$/.test(word)) add(word.replace("-", ""));
  return [...out];
}

// ---------------------------------------------------------------- slips

/** How many letters may be wrong: none in a short word, where a slip makes another word; one in four to seven; two after that. */
export const slipsAllowed = (length: number): number => (length < 4 ? 0 : length < 8 ? 1 : 2);

/**
 * How many slips lie between `typed` and `word`: a letter missing, added, wrong, or two swapped. More than `max` reads as
 * `max + 1`. With `begins`, `typed` may stop before the end of `word`.
 */
export function slips(typed: string, word: string, max: number, begins = false): number {
  const n = typed.length, m = begins ? Math.min(word.length, typed.length + max) : word.length;
  if (Math.abs(n - m) > max) return max + 1;
  let two: number[] = [], one = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= m; j++) {
      const same = typed[i - 1] === word[j - 1];
      let v = Math.min(one[j]! + 1, row[j - 1]! + 1, one[j - 1]! + (same ? 0 : 1));
      if (i > 1 && j > 1 && typed[i - 1] === word[j - 2] && typed[i - 2] === word[j - 1]) v = Math.min(v, two[j - 2]! + 1);
      row.push(v);
      if (v < least) least = v;
    }
    if (least > max) return max + 1;
    two = one;
    one = row;
  }
  return Math.min(begins ? Math.min(...one) : one[m]!, max + 1);
}

/** A slip leaves the first letter right nearly always. The exceptions kept: the first two swapped ("rbowser") and the first one missed ("rowser"). */
const sameStart = (typed: string, word: string): boolean => typed[0] === word[0] || (typed.length > 4 && word[1] === typed[0] && (word[0] === typed[1] || word.slice(1, 4) === typed.slice(0, 3)));

/**
 * The word of `known` that `typed` was most likely meant to be, or null. The fewest slips win, then a whole word over the
 * beginning of a longer one, then the word that stands for more (`known`'s number: an app's name over a keyword).
 */
export function meantWord(typed: string, known: ReadonlyMap<string, number>): string | null {
  const max = slipsAllowed(typed.length);
  if (!max || /[^\p{L}]/u.test(typed)) return null;
  let best: string | null = null, cost = Infinity;
  for (const [word, weight] of known) {
    // A short word is one letter from many others, so it is only read as one that leads somewhere: a name, not a keyword.
    if (word.length < typed.length - max || word.length < 4 || (typed.length < 6 && weight < 1) || !sameStart(typed, word)) continue;
    const whole = slips(typed, word, max);
    const part = whole > max && typed.length > 4 && word.length > typed.length ? slips(typed, word, 1, true) : max + 1;
    if (whole > max && part > 1) continue;
    const c = (whole <= max ? whole * 10 : part * 10 + 5) + (typed[0] === word[0] ? 0 : 4) - weight + Math.abs(word.length - typed.length) * 0.1;
    if (c < cost) { cost = c; best = word; }
  }
  return best;
}

/**
 * Those of `list` that every word of `q` is in (`fields`), whatever the accents, the number or the spelling. When there are
 * none, those whose title has every word but for a slip, each with the words it was found by. Only for a list an app gives whole.
 */
export function findKindly<T>(list: readonly T[], q: string, fields: (x: T) => readonly unknown[], title: (x: T) => string): { x: T; close?: string }[] {
  const exact = list.filter((x) => hasWords(q, fields(x)));
  if (exact.length) return exact.map((x) => ({ x }));
  const typed = fold(q).split(/\s+/).filter(Boolean);
  return list.flatMap((x) => {
    const words = new Map(wordsIn(title(x)).map((w) => [w, 1] as const));
    const meant: string[] = [];
    for (const t of typed) {
      const w = hasWords(t, [title(x)]) ? t : meantWord(t, words);
      if (!w) return [];
      meant.push(w);
    }
    return meant.length ? [{ x, close: meant.join(" ") }] : [];
  });
}

/** Every word of `q` is somewhere in `fields`, as it is typed or written another way. */
export function hasWords(q: string, fields: readonly unknown[]): boolean {
  const hay = fold(fields.map((f) => (typeof f === "string" ? f : "")).join(" "));
  return fold(q).split(/\s+/).filter(Boolean).every((w) => hay.includes(w) || variantsOf(w).some((v) => hay.includes(v)));
}
