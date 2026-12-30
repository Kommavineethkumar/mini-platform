// Tokenizer and BM25 for the memory index. Pure and deterministic. The corpus is small (tens to a few hundred short items
// per scope), so the index is built in memory on every use: nothing indexed is written anywhere (a sealed store cannot be
// searched in place, docs/design/data-protection.md § 5).

const STOP = new Set(
  ("a an the and or but if then else so to of in on at by for with from into onto over under about as is are was were be been being am do does did done " +
    "have has had having it its this that these those there here i me my mine we our you your he she they them their his her what which who whom whose when where why how " +
    "can could should would will shall may might must also just very really too than not no nor s t will please remember note that").split(/\s+/),
);

/** Marks that a text negates something ("does not use Chrome"). A query that negates ranks such items higher. */
export const NEG = "ˍneg";
const NEG_CUES = /\b(?:not|no|never|none|nobody|nothing|neither|without|cannot|cant|can't|don't|doesn't|didn't|isn't|aren't|wasn't|won't|wouldn't|shouldn't|no longer|not anymore|stopped|quit)\b|n't\b/i;

// Light stemming, so a question and a note that say the same word in another form match: "renewal" and "renews",
// "payment" and "pays", "negotiation" and "negotiated", "replied" and "replies". Two steps, both conservative: first the
// endings that only change a word's grammar (-s, -es, -ies, -ed, -ing, -ly), then a few that make a noun of a verb (-ment,
// -ation, -tion, -sion, -al). Every rule has a guard for short words, and the words a rule would turn into a different
// word ("station" into "state", "comment" into "com", "general" into "generate") are left alone. What comes out is a key,
// not a word: "invoice" is "invoic". Both sides of every match go through this one function, so only consistency matters.
// The cases are in apps/agent/test/memory-stem.test.ts.

// biome-ignore lint/suspicious/noControlCharactersInRegex: the range is every non-ASCII character, which counts as a vowel
const VOWEL = /[aeiouy]|[^\x00-\x7f]/;
const hasVowel = (x: string) => VOWEL.test(x);

/** Words ending in -eed that are not a verb in -ee plus -ed ("speed" is not "spee" + "d"; "agreed" is "agree" + "d"). */
const EED = new Set(["need", "speed", "seed", "feed", "deed", "weed", "breed", "bleed", "greed", "heed", "reed", "steed", "tweed", "creed", "succeed", "proceed", "exceed", "indeed"]);

/** Words in -ing that are not a verb plus -ing, where taking it off would match another word ("evening" is not "even"). */
const ING = new Set(["evening", "wedding", "earring", "herring", "pudding", "ceiling", "sibling", "darling", "something", "nothing", "anything", "everything", "during"]);

/** Words in -ment that are not a verb plus -ment ("comment" is not "com", which every web address has). */
const MENT = new Set([
  "comment", "moment", "segment", "element", "garment", "fragment", "pigment", "cement", "lament", "torment", "ferment", "document", "department", "apartment",
  "compartment", "experiment", "implement", "supplement", "complement", "compliment", "instrument", "sentiment", "increment", "decrement", "ornament", "monument",
  "tournament", "parliament", "testament", "filament", "regiment", "sediment", "condiment", "temperament", "basement",
]);

/** Words in -tion or -sion that are not a verb plus -ion, where taking it off would match another word. */
const ION = new Set(["question", "position", "mention", "station", "nation", "ration", "portion", "potion", "lotion", "motion", "notion", "caution", "auction", "fiction", "fraction", "foundation"]);

/** Single consonant, vowel, consonant: the shape of "mov" (moved), "dat" (dated), "hop" (hoping), whose word ends in -e. */
const SHORT_CVC = /^[^aeiouy][aeiouy][^aeiouwxy]$/;

/** A doubled consonant that the ending doubled ("stopped", "planning"), not one the word has ("billed", "passed"). */
const DOUBLED = /([^aeiouylsz])\1$/;

/** The base of an -ate verb or its -ation noun: "negotiat" is "negoti", "confirm" (confirmation) stays. Too short a base, or one
 *  in -e, keeps its -at ("creat", "updat", "repeat"), so "create" and "creation" still match and "repeat" is not "repe". */
const ateBase = (root: string) => (root.length >= 4 && !root.endsWith("e") ? root : `${root}at`);

/** The grammatical ending of a word taken off. */
function inflection(w: string): string {
  let s = w;
  if (s.length > 4 && /ie[sd]$/.test(s)) s = `${s.slice(0, -3)}y`; // "replies", "replied": "reply"
  else if (s.length > 4 && /(?:sses|shes|ches|xes|zes)$/.test(s)) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith("s") && !/(?:ss|us|is)$/.test(s)) s = s.slice(0, -1);
  if (s.endsWith("eed")) return EED.has(s) ? s : s.slice(0, -1);
  let cut = 0;
  if (s.length > 5 && s.endsWith("ing") && !ING.has(s)) cut = 3;
  else if (s.length > 4 && s.endsWith("ed")) cut = 2;
  else if (s.length > 5 && s.endsWith("ly")) return s.slice(0, -2);
  if (!cut) return s;
  const rest = s.slice(0, -cut);
  if (!hasVowel(rest)) return s; // "string", "spring", "shred"
  if (DOUBLED.test(rest) && rest.length > 3) return rest.slice(0, -1); // "stopped", "planning"; not "added"
  if (SHORT_CVC.test(rest)) return `${rest}e`; // "moved", "dated", "hoping": the same as "move", "date", "hope"
  if (rest.length >= 5 && rest.endsWith("at")) return `${rest}e`; // "negotiated", "updating": the -ate verb; not "eating"
  return rest;
}

/** A noun's ending taken off when it was made from a verb: -ment, -ation, -tion, -sion, -al. */
function derivation(s: string): string {
  if (s.length >= 8 && s.endsWith("ation") && !ION.has(s)) return ateBase(s.slice(0, -5));
  if (s.length >= 6 && s.endsWith("ate")) return ateBase(s.slice(0, -3));
  if (s.length >= 8 && /[ts]ion$/.test(s) && !ION.has(s)) return s.slice(0, -3);
  if (s.length >= 7 && s.endsWith("ment") && !MENT.has(s)) return s.slice(0, -4);
  // Only after v, w, s or rr: "approval", "renewal", "proposal", "referral". Not "general", "portal", "signal", "rental".
  if (s.length >= 7 && /(?:v|w|s|rr)al$/.test(s)) {
    const rest = s.slice(0, -2);
    return rest.endsWith("rr") ? rest.slice(0, -1) : rest;
  }
  return s;
}

/** Common verbs whose past does not end in -ed, as their present: "paid" matches "pays" and "payment". */
const IRREGULAR = new Map<string, string>(Object.entries({
  paid: "pay", met: "meet", sent: "send", spent: "spend", built: "build", bought: "buy", sold: "sell", told: "tell", kept: "keep", held: "hold",
  made: "make", used: "use", using: "use", wrote: "write", written: "write", began: "begin", begun: "begin", brought: "bring", ran: "run",
  gave: "give", given: "give", took: "take", taken: "take", chose: "choose", chosen: "choose",
}));

/** Light stemming: plurals, -ing, -ed, -ly. Short words are left alone. The key everyday memory search and the contradiction
 *  check match on; Customs matches on `matchStem`. */
export function stem(w: string): string {
  let s = w;
  if (s.length > 4 && s.endsWith("ies")) s = s.slice(0, -3) + "y";
  else if (s.length > 4 && /(?:sses|shes|ches|xes|zes)$/.test(s)) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith("s") && !/(?:ss|us|is)$/.test(s)) s = s.slice(0, -1);
  if (s.length > 5 && s.endsWith("ing")) {
    s = s.slice(0, -3);
    if (/(.)\1$/.test(s) && !/(?:ll|ss|zz)$/.test(s)) s = s.slice(0, -1);
  } else if (s.length > 4 && s.endsWith("ed")) {
    s = s.slice(0, -2);
    if (/(.)\1$/.test(s) && !/(?:ll|ss|zz)$/.test(s)) s = s.slice(0, -1);
  } else if (s.length > 5 && s.endsWith("ly")) s = s.slice(0, -2);
  return s;
}

/**
 * The key Customs matches a word on (customs.ts), so a question and another Room's note that say the same word in another form
 * count as one: "renewal" and "renews". Words of three letters or fewer, and words with a digit, are left alone. `derive` false
 * takes off only the grammatical ending. Everyday memory search keeps `stem` until this has been tried in a running Mini.
 */
export function matchStem(w: string, derive = true): string {
  const base = IRREGULAR.get(w);
  if (base) return matchStem(base, derive);
  if (w.length <= 3 || /\d/.test(w)) return w;
  const i = inflection(w);
  let s = derive ? derivation(i) : i;
  if (s.length > 4 && s.endsWith("e")) s = s.slice(0, -1);
  return s;
}

/** How words are keyed: `plain` with `stem` (memory search), `match` with `matchStem` (Customs). */
export type StemMode = "plain" | "match";

/** They only say how two letters are drawn together (Hindi, Malayalam, Persian), and are written or left out alike. */
const JOINERS = /\u200c|\u200d|\ufe0f/g;
/** Every word of a text as it is written, in any script. A vowel sign (Hindi, Tamil, Thai) belongs to its letter, so it never cuts a
 *  word: without \p{M} "किराया" is three single letters. */
export const wordsIn = (text: string): string[] => text.replace(JOINERS, "").match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? [];

/** Lower-case word tokens, stop words dropped, stemmed (`mode` as in `StemMode`). */
export function words(text: string, mode: StemMode = "plain"): string[] {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFKC")
    .replace(/['’]/g, "'")
    .replace(JOINERS, "")
    .split(/[^\p{L}\p{M}\p{N}']+/u)
    // A possessive is its word: "Birch's" finds "Birch", and "it's" is the stop word "it".
    .map((w) => w.replace(/^'+|'+$/g, "").replace(/'s$/, ""))
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (mode === "match" ? matchStem(w) : stem(w)));
}

export const isNegated = (text: string) => NEG_CUES.test(String(text ?? ""));

/** Letters of scripts that put no space between words, or hang endings on them: Chinese, Japanese, Korean, Thai, Lao, Burmese, Khmer. */
const UNSPACED = "\\u0e00-\\u0eff\\u1000-\\u109f\\u1780-\\u17ff\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff";
const RUNS = new RegExp(`[${UNSPACED}]+|[^${UNSPACED}]+`, "g");
const FIRST_UNSPACED = new RegExp(`^[${UNSPACED}]`);

/** A word of such a script is a whole sentence as it is written, so it is found by its pairs of letters: "咖啡" in "我喜欢咖啡". */
const pairs = (w: string): string[] => (w.match(RUNS) ?? []).flatMap((run) =>
  !FIRST_UNSPACED.test(run) ? (run.length > 1 ? [run] : []) : run.length < 3 ? [run] : Array.from({ length: run.length - 1 }, (_, i) => run.slice(i, i + 2)));

/** Tokens for the index: words plus the negation marker. */
export function tokens(text: string): string[] {
  const t = words(text).flatMap(pairs);
  return isNegated(text) ? [...t, NEG] : t;
}

/** Content words without the negation marker, the basis for duplicate and overlap checks. */
export function contentSet(text: string, mode: StemMode = "plain"): Set<string> {
  return new Set(words(text, mode));
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size && !b.size) return 1;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / (a.size + b.size - n);
}

/** Shared words over the smaller set: 1 when one text contains the other's content. */
export function overlap(a: Set<string>, b: Set<string>): number {
  const m = Math.min(a.size, b.size);
  if (!m) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / m;
}

export interface BmDoc {
  id: string;
  tokens: string[];
}

/** Okapi BM25 (k1 1.2, b 0.75) over a list of documents. */
export class Bm25 {
  private tf = new Map<string, Map<string, number>>();
  private len = new Map<string, number>();
  private df = new Map<string, number>();
  private avg = 0;
  constructor(docs: BmDoc[]) {
    let total = 0;
    for (const d of docs) {
      const m = new Map<string, number>();
      for (const t of d.tokens) m.set(t, (m.get(t) ?? 0) + 1);
      this.tf.set(d.id, m);
      this.len.set(d.id, d.tokens.length);
      total += d.tokens.length;
      for (const t of m.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
    }
    this.avg = docs.length ? total / docs.length : 0;
  }
  get size() {
    return this.tf.size;
  }
  /** Score of every document that shares a term with the query (others score 0 and are left out). */
  score(query: string[]): Map<string, number> {
    const out = new Map<string, number>();
    const n = this.tf.size;
    const q = [...new Set(query)];
    for (const [id, m] of this.tf) {
      let s = 0;
      for (const t of q) {
        const f = m.get(t);
        if (!f) continue;
        const df = this.df.get(t) ?? 0;
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
        const dl = this.len.get(id) ?? 0;
        s += (idf * (f * 2.2)) / (f + 1.2 * (0.25 + (0.75 * dl) / (this.avg || 1)));
      }
      if (s > 0) out.set(id, s);
    }
    return out;
  }
}

/** Characters per token, the estimate the loop uses everywhere. */
export const CHARS_PER_TOKEN = 3.5;
export const tokenEstimate = (s: string) => Math.ceil(s.length / CHARS_PER_TOKEN);
