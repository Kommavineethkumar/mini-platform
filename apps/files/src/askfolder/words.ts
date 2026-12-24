// Ask this folder (Labs): the words of a question, and which words of a file they stand for. Pure: no imports.

/** Lower case without accents. */
export const fold = (text: string): string => text.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();

const STOP = new Set((`a about all am an and any anyone anything are as at be been before but by can could did do does doing done each else ever file files
folder for from had has have having he her here hers him his how i if in into is it its just know let like many may me might mine more most much must my no nor not
of off on one or our out over please say said says shall she should show so some tell than that the their them then there these they thing things this those to too
us very was we were what whats when where which who whom whose why will with would yes yet you your find look document documents text number numbers st nd rd th s t re ve ll d m`).split(/\s+/));

/** Words people use for the same thing. English only, kept short on purpose: each counts for less than the word itself. */
const NEAR: readonly string[][] = [
  ["owe", "due", "unpaid", "outstanding", "overdue", "balance"], ["cost", "price", "fee", "amount", "total", "charge", "rate"],
  ["pay", "payment", "paid", "settle"], ["end", "break", "expire", "expiry", "finish", "terminate", "until"], ["start", "begin", "open"],
  ["phone", "telephone", "mobile", "call"], ["email", "mail"], ["lease", "tenancy", "contract"], ["job", "role", "work"], ["buy", "purchase", "order"],
  ["address", "street"], ["deadline", "due", "date"], ["decide", "decision", "agree"], ["cancel", "refund", "terminate"], ["wifi", "network"],
];
const ODD: Record<string, string> = { paid: "pay", bought: "buy", began: "begin", sent: "send", met: "meet", people: "person", children: "child", men: "man", women: "woman" };

const ASCII = /^[a-z]+$/;
/** A word's plain form, the same for "invoice", "invoices" and "invoiced". Only for English endings; other words stay as they are. */
export function stem(word: string): string {
  if (!ASCII.test(word) || word.length < 4) return ODD[word] ?? word;
  let w = ODD[word] ?? word;
  if (w.endsWith("ies") && w.length > 4) w = `${w.slice(0, -3)}y`;
  else if (/(ss|sh|ch|x|z)es$/.test(w)) w = w.slice(0, -2);
  else if (w.endsWith("s") && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.endsWith("ment") && w.length > 6) w = w.slice(0, -4);
  else {
    const cut = w.endsWith("ing") ? w.slice(0, -3) : w.endsWith("ed") ? w.slice(0, -2) : w;
    // "string" and "need" are words of their own; "planned" goes back to "plan".
    if (cut !== w && cut.length >= 3 && /[aeiouy]/.test(cut)) w = /([bdgmnprt])\1$/.test(cut) ? cut.slice(0, -1) : cut;
  }
  if (w.endsWith("e") && w.length > 3) w = w.slice(0, -1);
  return w.length > 3 && w.endsWith("y") ? `${w.slice(0, -1)}i` : w;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** 1 to 12 for a month's name or its usual short form. "may" and "march" are too often plain words, so they need a number beside them. */
const monthOf = (word: string): number => word.length < 3 ? 0 : MONTHS.findIndex((m) => m === word || m.slice(0, 3) === word || (word === "sept" && m === "september")) + 1;

export interface Token { at: number; end: number; /** Folded. */ word: string; /** The stem, or the number as it is compared. */ key: string }

const DATE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}]/u;
const WORD = /\d{4}-\d{1,2}-\d{1,2}|\d+(?:[.,:/]\d+)*|\p{L}[\p{L}\p{M}\p{N}'’]*/gu;

/** One number for "1,200.00", "1200" and "1,200". Times, versions and dates with slashes stay as written. */
const number = (raw: string): string => /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw) || /^\d+\.\d+$/.test(raw) ? raw.replace(/,/g, "").replace(/\.0+$/, "") : raw;

/** The words of a text with their places in it. A script written without spaces is read two signs at a time. */
export function tokens(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(WORD)) {
    const raw = m[0], at = m.index;
    if (/^\d/.test(raw)) { out.push({ at, end: at + raw.length, word: raw, key: number(raw) }); continue; }
    if (NO_SPACES.test(raw)) {
      const signs = [...raw];
      let from = at;
      for (let i = 0; i < Math.max(1, signs.length - 1); i++) {
        const pair = signs.slice(i, i + 2).join("");
        out.push({ at: from, end: from + pair.length, word: pair, key: fold(pair) });
        from += (signs[i] ?? "").length;
      }
      continue;
    }
    const word = fold(raw).replace(/['’]s?$/, "").replace(/['’]/g, "");
    if (word) out.push({ at, end: at + raw.length, word, key: stem(word) });
  }
  return out;
}

/** One thing the question asks about, and the words that stand for it. */
export interface Term {
  /** As the person wrote it. */
  said: string;
  key: string;
  near: ReadonlySet<string>;
  month: number;
  number: boolean;
  /** 1 for this question, less for one asked before it. */
  weight: number;
}

export interface Query { terms: Term[]; /** It says too little without the question before it. */ leans: boolean; /** A small preference for passages with a date, or with a number. */ wants: { date: boolean; amount: boolean } }

/** What a question asks about. `before` is the question it follows on from: its words still count, but less. */
export function readQuestion(question: string, before = ""): Query {
  const terms = new Map<string, Term>();
  const take = (text: string, weight: number) => {
    const all = tokens(text);
    const dated = all.some((t) => /^\d/.test(t.word));
    for (const t of all) {
      if (STOP.has(t.word) && !(dated && t.word === "may")) continue;
      if (terms.has(t.key)) continue;
      const month = monthOf(t.word), plain = t.word === "may" || t.word === "march";
      const near = new Set<string>();
      for (const group of NEAR) if (group.some((w) => stem(w) === t.key)) for (const w of group) if (stem(w) !== t.key) near.add(stem(w));
      terms.set(t.key, { said: text.slice(t.at, t.end), key: t.key, near, month: plain && !dated ? 0 : month, number: /^\d/.test(t.word), weight });
    }
  };
  take(question, 1);
  // "And when is it due?" leans on the question before it. One that says enough by itself hardly does.
  const leans = !!before && terms.size <= 2;
  if (before) take(before, leans ? 0.5 : 0.1);
  const q = fold(question);
  return { terms: [...terms.values()], leans, wants: { date: /\b(when|date|day|deadline|until|expir\w*)\b/.test(q), amount: /\b(how (much|many)|cost|price|total|amount|fee|owe|due)\b/.test(q) } };
}

const YEAR = /^(19|20)\d{2}$/;
/** How well a word of a file stands for a term: 1 for the word itself, less for a near one, 0 for another word. */
export function match(term: Term, t: Token, query: Query): number {
  if (t.key === term.key) return 1;
  const date = DATE.exec(t.word);
  if (date) {
    if (term.month && Number(date[2]) === term.month) return 1;
    if (term.number && YEAR.test(term.key) && date[1] === term.key) return 1;
    // "14 June" names the day too, so a 14 counts as a day only beside a month.
    return term.number && Number(date[3]) === Number(term.key) && query.terms.some((x) => x.month) ? 1 : 0;
  }
  if (term.number) return YEAR.test(term.key) && new RegExp(`(^|/)${term.key}(/|$)`).test(t.word) ? 1 : 0;
  if (/^\d/.test(t.word)) return 0;
  if (term.month && monthOf(t.word) === term.month) return 1;
  if (term.near.has(t.key)) return 0.5;
  // "renew" and "renewal", "electric" and "electricity".
  const [short, long] = t.key.length < term.key.length ? [t.key, term.key] : [term.key, t.key];
  return short.length >= 5 && long.startsWith(short) && long.length - short.length <= 4 ? 0.7 : 0;
}

/** Pieces of folded text of which at least one is there whenever `match` could find something: a quick way past most of a folder. */
export function hintsOf(term: Term): string[] {
  const lead = (key: string) => key.slice(0, Math.min(4, key.length - (key.length > 3 ? 1 : 0)) || 1);
  const out = term.number ? [term.key.slice(0, 1)] : [lead(term.key), ...[...term.near].map(lead)];
  for (const [odd, plain] of Object.entries(ODD)) if (stem(plain) === term.key || term.near.has(stem(plain))) out.push(odd);
  if (term.month) out.push((MONTHS[term.month - 1] ?? "").slice(0, 3), `-${String(term.month).padStart(2, "0")}-`, `-${term.month}-`);
  return out;
}
