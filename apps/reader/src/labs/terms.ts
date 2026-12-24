// "Terms explained" (Labs, `labsTerms`): the words a document defines once and uses for eighty pages. Three ways a document
// says so are read, and nothing else: `“Term” means …`, a name given in brackets (`the “Supplier”`), and a short form after
// its long one (`Service Level Agreement (SLA)`), checked letter by letter. The card shows the document's own sentence, never
// words of ours; a term defined twice shows both. Pure: no DOM, no SDK.
import type { Block, ModelPage, ReadingModel, Span } from "../reading/model";
import { breather, clipRound, partAt, sentencesOf, unitsOf, type Unit, type WorkOptions } from "./units";

export interface Definition {
  page: number;
  label: string;
  blockId: string;
  /** The document's own words that define it, cut only when very long. */
  text: string;
  /** The same words as they stand on that page, to light them there. */
  on: string;
  /** For a short form, what it stands for. */
  long?: string;
}
export interface Term { key: string; term: string; short: boolean; definitions: Definition[];
  /** Not a term but a reference ("Table 3"), and its definition is what it points to (references.ts). */
  reference?: true }

export const TERM_LIMIT = 800;
const DEFINITION_MAX = 600;
/** A name given in brackets sits in a sentence about something else, so less of it is shown round the name. */
const BRACKET_MAX = 320;
/** Definitions of one term that are kept; past this a "term" is a word the document quotes often. */
const DEFINITIONS_MAX = 6;

const OPEN = "[\"“”„«‘']", CLOSE = "[\"“”»’']";
/** A name in quotes: a word or a few, starting with a letter or a figure. */
const QUOTED = `${OPEN}\\s?([\\p{L}\\p{N}][^"“”„«»‘;:?!\\n]{0,58}?)[.,]?\\s?${CLOSE}`;
const MEANS = "(?:shall\\s+(?:have\\s+the\\s+(?:same\\s+)?meanings?|mean|refer\\s+to|include)|will\\s+mean|means|mean|has\\s+the\\s+(?:same\\s+)?meanings?|have\\s+the\\s+(?:same\\s+)?meanings?|(?:is|are)\\s+defined\\s+as|refers?\\s+to|denotes?|stands\\s+for)\\b";
/** `“Term” means`, and `“Term” or “Other” means`, and `“Term”, in relation to a person, means`. */
const DEFINED = new RegExp(`(?<![\\p{L}\\p{N}])((?:${QUOTED}(?:\\s*(?:,|or|and|and\\/or)\\s*)?){1,3})(?:\\s*\\([^()]{1,60}\\))?(?:,[^,.;]{1,80},)?\\s*${MEANS}`, "gu");
const EACH_QUOTED = new RegExp(QUOTED, "gu");
/** A name given in brackets: `(the “Supplier”)`, `(“Services”)`, `(each a “Party” and together the “Parties”)`. */
const BRACKETED = new RegExp(`\\(([^()]{0,60}?${QUOTED}[^()]{0,60}?)\\)`, "gu");
/** What may stand in those brackets besides the names. */
const BRACKET_WORDS = /^(?:\s|[,;/]|the|each|an?|and|or|together|collectively|individually|jointly|hereinafter|hereafter|herein|referred|to|as|called|known|this|these|such|its?|also|all|both|respectively|in|agreement|contract|being|with|any|other|of|them|which|is|are|for|purposes?)*$/iu;
const SHORT = /\(([\p{Lu}\p{N}][\p{L}\p{N}&/.-]{1,9})\)/gu;
const LONG_AFTER = /(?<![\p{L}\p{N}])([\p{Lu}][\p{Lu}\p{N}&/-]{1,8}s?)\s+\(([\p{L}][\p{L}\s,&'’/-]{4,90})\)/gu;
const DEFINITIONS_HEAD = /\b(?:definitions?|interpretation|defined terms|glossary|abbreviations|acronyms|terminology)\b/i;
const PLAIN_MEANS = new RegExp(`^((?:[\\p{L}\\p{N}][\\p{L}\\p{N}&'’/-]*\\s+){1,6}?)(?:\\([^()]{1,40}\\)\\s+)?${MEANS}`, "u");

const SMALL = new Set(["of", "the", "and", "for", "to", "in", "on", "a", "an", "or", "by", "with", "at", "de", "la", "le", "du", "des", "&", "und", "der", "die"]);
const lower = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** The long form that `short` stands for at the end of `before`, checked letter by letter: each letter opens a word, in order,
 *  or is found further inside a word that a letter already opened ("HTML": HyperText Markup Language). "" when it does not fit. */
export function longForm(short: string, before: string): string {
  const letters = lower(short.replace(/(?<=\p{Lu})s$/u, "").replace(/[^\p{L}\p{N}]/gu, ""));
  if (letters.length < 2 || letters.length > 8 || !/\p{L}/u.test(letters) || (short.match(/\p{Lu}/gu)?.length ?? 0) < 2) return "";
  // Only the clause right before the bracket can be the long form.
  const tail = before.replace(/^.*[.;:!?()“”"]\s*/su, "").trimEnd();
  const words = [...tail.matchAll(/[\p{L}\p{N}&'’]+/gu)].slice(-Math.min(letters.length * 2 + 2, 14)).map((m) => ({ w: lower(m[0]), raw: m[0], at: m.index }));
  if (!words.length || (words.at(-1) as { at: number; raw: string }).at + (words.at(-1) as { raw: string }).raw.length !== tail.length) return "";
  /** Can letters `li…` be read off words `wi…` to the end. */
  const fits = (wi: number, li: number): boolean => {
    if (wi === words.length) return li === letters.length;
    const { w } = words[wi] as { w: string };
    if (w[0] === letters[li]) {
      if (fits(wi + 1, li + 1)) return true;
      // More letters from inside the same word.
      let at = 0;
      for (let n = li + 1; n < letters.length; n++) {
        at = w.indexOf(letters[n] as string, at + 1);
        if (at < 0) break;
        if (fits(wi + 1, n + 1)) return true;
      }
    }
    return SMALL.has(w) && wi > 0 && fits(wi + 1, li);
  };
  // The shortest run that fits, and at least two words of it or one long one.
  for (let i = words.length - 1; i >= 0; i--) {
    const { w, at } = words[i] as { w: string; at: number };
    if (w[0] !== letters[0] || SMALL.has(w) || !fits(i, 0)) continue;
    const long = tail.slice(at);
    if (long.length < letters.length + 3 || long.toLowerCase() === short.toLowerCase()) continue;
    // "Hypertext" for "HT" is chance more often than not: a single word must itself carry the capitals.
    if (words.length - i === 1 && (long.match(/\p{Lu}/gu)?.length ?? 0) < 2) continue;
    return long;
  }
  return "";
}

const NOT_TERMS = /^(?:the|a|an|this|that|it|he|she|they|we|you|i|yes|no|and|or|if|as is|e\.g|i\.e|etc)$/i;
/** A name as the document writes it, or "" when what was quoted does not read as one. */
function nameOf(raw: string, capital: boolean): string {
  const t = raw.replace(/\s+/g, " ").trim().replace(/[.,]$/, "");
  if (t.length < 2 || t.length > 60 || t.split(" ").length > 7 || NOT_TERMS.test(t) || !/\p{L}/u.test(t)) return "";
  if (/^[\p{Lu}\p{N}]/u.test(t)) return t;
  // "data subject" can be a term; "a stitch in time" is a saying.
  return capital || t.split(" ").length > 3 || /^(?:a|an|the|to)\s/.test(t) ? "" : t;
}

interface Found { term: string; start: number; from: number; to: number; short?: boolean; long?: string; bracket?: true }

/** What one passage defines: each term, where it stands, and the stretch of the passage that defines it. */
export function definitionsIn(text: string, glossary = false, lead = ""): Found[] {
  const out: Found[] = [];
  const sentences = sentencesOf(text);
  const span = (at: number) => { const s = sentences.find((x) => at >= x.start && at < x.end) ?? { start: 0, end: text.length }; return { from: s.start, to: s.end }; };
  for (const m of text.matchAll(DEFINED)) {
    for (const q of (m[1] as string).matchAll(EACH_QUOTED)) {
      const term = nameOf(q[1] as string, false);
      if (term) out.push({ term, start: m.index + q.index, from: m.index, to: span(m.index).to });
    }
  }
  for (const m of text.matchAll(BRACKETED)) {
    if (!BRACKET_WORDS.test((m[1] as string).replace(EACH_QUOTED, " "))) continue;
    for (const q of (m[1] as string).matchAll(EACH_QUOTED)) {
      const term = nameOf(q[1] as string, true), at = m.index + 1 + q.index;
      if (!term) continue;
      const long = longForm(term, text.slice(0, m.index).trimEnd());
      out.push({ term, start: at, bracket: true, ...span(m.index), ...(long ? { long, short: true } : {}) });
    }
  }
  for (const m of text.matchAll(SHORT)) {
    const long = longForm(m[1] as string, text.slice(0, m.index).trimEnd());
    if (long) out.push({ term: (m[1] as string).replace(/(?<=\p{Lu})s$/u, ""), start: m.index + 1, ...span(m.index), short: true, long });
  }
  for (const m of text.matchAll(LONG_AFTER)) {
    const long = (m[2] as string).trim();
    if (longForm(m[1] as string, long) === long) out.push({ term: (m[1] as string).replace(/(?<=\p{Lu})s$/u, ""), start: m.index, ...span(m.index), short: true, long });
  }
  // A definitions section may drop the quotes: `Business Day means …`, its name in bold or written as a name.
  if ((glossary || lead) && !out.some((f) => f.from === 0)) {
    const m = PLAIN_MEANS.exec(text), term = m ? nameOf(m[1] as string, true) : "";
    if (term && (glossary ? term.split(" ").every((w) => SMALL.has(w.toLowerCase()) || /^[\p{Lu}\p{N}]/u.test(w)) || lead.startsWith(term) : lead === term)) out.push({ term, start: 0, from: 0, to: span(0).to });
  }
  return out.sort((a, b) => a.start - b.start);
}

export async function findTerms(model: ReadingModel, opts: WorkOptions = {}): Promise<Term[]> {
  const breathe = breather(opts), units = unitsOf(model), terms = new Map<string, Term>();
  const add = (u: Unit, f: Found, next = -1) => {
    const at = partAt(u, f.start), own = clipRound(u.text.slice(f.from, f.to).trim(), Math.max(0, f.start - f.from), Math.max(1, f.start - f.from + f.term.length), f.bracket || f.short ? BRACKET_MAX : DEFINITION_MAX);
    // "Losses means all losses, including:" goes on in the list under it.
    let text = own;
    if (/:$/.test(own) && f.to === u.text.length) for (let k = next; k >= 0 && k < units.length; k++) {
      const more = units[k] as Unit;
      if (more.type !== "list" && !/^\(?[a-z\d]{1,4}[).]\s/i.test(more.text)) break;
      if (text.length + more.text.length > DEFINITION_MAX) { text += " …"; break; }
      text += ` ${more.text}`;
    }
    const on = u.text.slice(Math.max(f.from, at.at), Math.min(f.to, at.at + at.text.length)).trim();
    const d: Definition = { page: at.page, label: at === u.parts[0] ? u.label : String(at.page), blockId: at.blockId, text, on, ...(f.long ? { long: f.long } : {}) };
    const there = terms.get(f.term);
    if (!there) { if (terms.size < TERM_LIMIT) terms.set(f.term, { key: f.term, term: f.term, short: !!f.short, definitions: [d] }); return; }
    // The same sentence again (a reprinted schedule), or the same long form again, is the same definition.
    if (there.definitions.length < DEFINITIONS_MAX && !there.definitions.some((x) => x.text === d.text || (!!x.long && !!d.long && lower(x.long) === lower(d.long)))) there.definitions.push(d);
  };
  for (const [i, u] of units.entries()) {
    const wait = breathe(); if (wait) await wait;
    if (u.type === "code" || u.type === "equation" || u.type === "heading") continue;
    const glossary = DEFINITIONS_HEAD.test(u.under);
    if (u.cells) {
      // A glossary set as a table: the term, then what it means.
      const [name = "", ...rest] = u.cells, meaning = rest.join(" ").trim();
      const term = glossary && u.cells.length === 2 ? nameOf(name.replace(/^["“‘']|["”’']$/g, ""), true) : "";
      if (term && meaning.split(/\s+/).length >= 2 && !/^(?:term|word|abbreviation|acronym|name)s?$/i.test(term)) add(u, { term, start: 0, from: u.text.length - meaning.length, to: u.text.length });
      continue;
    }
    for (const f of definitionsIn(u.text, glossary, u.lead)) add(u, f, i + 1);
  }
  return [...terms.values()];
}

// ---------------------------------------------------------------- finding where a term is used

export interface TermUse { start: number; end: number; term: Term }
export interface TermIndex {
  terms: Term[];
  uses(text: string): TermUse[];
  at(text: string, offset: number): TermUse | null;
  /** The first use of each term on a page, by block and by run of text in it, but not where it is defined. */
  first(page: ModelPage): ReadonlyMap<string, TermUse[][]>;
  /** This index and another as one (references.ts). */
  with?(other: TermIndex): TermIndex;
}

/** First uses marked on one page: past this a page would be all underlines. */
const FIRST_MAX = 40;
/** The runs of a block that the reading view draws one by one. */
const runsOf = (b: Block): Span[][] => (b.type === "paragraph" || b.type === "small" || b.type === "quote" ? [b.spans] : b.type === "list" ? b.items : []);

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");

/** Looks terms up in text: as written, letter case included, whole words, the longest first, with a plural or possessive "s". */
export function indexTerms(terms: readonly Term[]): TermIndex {
  const list = [...terms].sort((a, b) => b.term.length - a.term.length || a.term.localeCompare(b.term));
  const by = new Map(list.map((t) => [t.term, t]));
  const re = list.length ? new RegExp(`(?<![\\p{L}\\p{N}_])(${list.map((t) => literal(t.term).replace(/ /g, "\\s+")).join("|")})(?:['’]s|s)?(?![\\p{L}\\p{N}_])`, "gu") : null;
  const uses = (text: string): TermUse[] => {
    if (!re) return [];
    const out: TermUse[] = [];
    for (const m of text.matchAll(re)) {
      // "Services" may be a term of its own beside "Service".
      const term = by.get(m[0].replace(/\s+/g, " ")) ?? by.get((m[1] as string).replace(/\s+/g, " "));
      if (term) out.push({ start: m.index, end: m.index + m[0].length, term });
    }
    return out;
  };
  return indexFrom(terms, uses);
}

/** An index over any way of finding uses in text: the use at a point, and the first one of each term on a page. */
export function indexFrom(terms: readonly Term[], uses: (text: string) => TermUse[]): TermIndex {
  const pages = new WeakMap<ModelPage, Map<string, TermUse[][]>>();
  const first = (page: ModelPage) => {
    const kept = pages.get(page);
    if (kept) return kept;
    const out = new Map<string, TermUse[][]>(), seen = new Set<string>();
    for (const b of page.blocks) {
      if (seen.size >= FIRST_MAX) break;
      const runs = runsOf(b).map((spans) => uses(spans.map((s) => s.t).join("")).filter((u) => {
        if (seen.size >= FIRST_MAX || seen.has(u.term.key) || u.term.definitions.some((d) => d.blockId === b.id)) return false;
        seen.add(u.term.key);
        return true;
      }));
      if (runs.some((r) => r.length)) out.set(b.id, runs);
    }
    pages.set(page, out);
    return out;
  };
  return { terms: [...terms], uses, first, at: (text, offset) => uses(text).find((u) => offset >= u.start && offset < u.end) ?? null };
}

/** The terms whose name, long form or definition holds `query`, names first. */
export function searchTerms(terms: readonly Term[], query: string): Term[] {
  const q = lower(query.trim());
  const sorted = [...terms].sort((a, b) => a.term.localeCompare(b.term));
  if (!q) return sorted;
  const rank = (t: Term) => (lower(t.term).startsWith(q) ? 0 : lower(t.term).includes(q) ? 1 : t.definitions.some((d) => lower(`${d.long ?? ""} ${d.text}`).includes(q)) ? 2 : 3);
  return sorted.map((t) => ({ t, r: rank(t) })).filter((x) => x.r < 3).sort((a, b) => a.r - b.r).map((x) => x.t);
}
