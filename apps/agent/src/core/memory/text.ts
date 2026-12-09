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

/** Light stemming: plurals, -ing, -ed, -ly. Short words are left alone. */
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
  if (s.length > 4 && s.endsWith("e")) s = s.slice(0, -1);
  return s;
}

/** Lower-case word tokens, stop words dropped, stemmed. */
export function words(text: string): string[] {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFKC")
    .replace(/['’]/g, "'")
    .split(/[^\p{L}\p{N}']+/u)
    // A possessive is its word: "Birch's" finds "Birch", and "it's" is the stop word "it".
    .map((w) => w.replace(/^'+|'+$/g, "").replace(/'s$/, ""))
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem);
}

export const isNegated = (text: string) => NEG_CUES.test(String(text ?? ""));

/** Tokens for the index: words plus the negation marker. */
export function tokens(text: string): string[] {
  const t = words(text);
  return isNegated(text) ? [...t, NEG] : t;
}

/** Content words without the negation marker, the basis for duplicate and overlap checks. */
export function contentSet(text: string): Set<string> {
  return new Set(words(text));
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
