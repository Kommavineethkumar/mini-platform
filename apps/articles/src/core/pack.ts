// The words of some articles in one stored record: which word stands in which of them, so that a search reads this and not their texts.
// One record holds the posts of one site, or a share of the saved pages. Pure, no storage: core/search.ts reads and writes them.
//
// `words` is one long string, because the worker's engine takes in and looks through a string much faster than an object with thousands
// of names: " limpet!#%" says that "limpet" stands in the articles "#" and "%". The words are in order, so all that begin alike follow
// each other. A script without spaces is kept as pairs of characters, and the last one of each run alone.
import { eachWord, fold, type Piece } from "./match";

/** One article in a record. */
export interface Entry {
  id: string;
  /** Another one here is another text. */
  version: string;
  at: number;
  title: string;
  /** Its site sent only its first lines. */
  short?: true;
}
export interface Pack {
  /** The entries, one a line. */
  list: string;
  words: string;
  /** Articles whose words did not fit. They are read in full by every search. */
  over?: string[];
}
/** An article to put in. */
export interface Text { entry: Entry; /** Everything a person could remember of it. */ text: string }

/** The characters that stand for an article, by its place in the list: one byte each in the engine, and none that ends a word. */
const SIGNS = (() => { let s = ""; for (let c = 0x23; c < 0x100; c++) if (c !== 0x5c && c !== 0xad && (c < 0x7f || c > 0xa0)) s += String.fromCharCode(c); return s; })();
export const PACK_MOST = SIGNS.length;
/** Bytes of a record. storage.kv holds 1 MB in a value. */
export const PACK_BYTES = 900_000;
/** A word is known by its start; nobody types more of it. */
const WORD_MAX = 32;

/** The words of a text as they are kept. */
export function wordsOf(text: string): Set<string> {
  const out = new Set<string>();
  eachWord(fold(text), (w, dense) => {
    if (!dense) { out.add(w.length > WORD_MAX ? cutWord(w) : w); return; }
    const c = /[\ud800-\udbff]/.test(w) ? [...w] : w;
    for (let i = 0; i < c.length; i++) out.add((c[i] ?? "") + (c[i + 1] ?? ""));
  });
  return out;
}
const cutWord = (w: string): string => w.slice(0, WORD_MAX).replace(/[\ud800-\udbff]$/, "");

// ------------------------------------------------------------------ reading

const line = (e: Entry): string => [e.id, e.version, e.at.toString(36), e.short ? "s" : "", e.title.replace(/[\t\n]/g, " ")].join("\t");
function entry(s: string): Entry {
  const [id = "", version = "", at = "", short, title = ""] = s.split("\t");
  return { id, version, at: Number.parseInt(at, 36) || 0, title, ...(short ? { short: true } : {}) };
}
export const entriesOf = (p: Pack): Entry[] => (p.list ? p.list.split("\n").map(entry) : []);
export const idsOf = (p: Pack): string[] => (p.list ? p.list.split("\n").map((l) => l.slice(0, l.indexOf("\t"))) : []);

/** For each article by its place in the list: 0 without the word, 1 when a word begins so, 2 when it is a word of its own. */
export type Has = Uint8Array;

function look(words: string, start: string, whole: boolean, into: Has): void {
  const find = ` ${start}`;
  for (let at = words.indexOf(whole ? `${find}!` : find); at >= 0 && words.startsWith(find, at);) {
    const bang = words.indexOf("!", at), is = bang === at + find.length ? 2 : 1;
    if (whole && is < 2) return;
    let i = bang + 1;
    for (let c = words.charCodeAt(i); c !== 32 && i < words.length; c = words.charCodeAt(++i)) { const n = placeOfSign(c); if ((into[n] ?? 0) < is) into[n] = is; }
    at = i < words.length ? i : -1;
  }
}
/** The place in SIGNS, worked out: a search reads thousands of them. */
const placeOfSign = (c: number): number => (c < 0x5c ? c - 0x23 : c < 0x7f ? c - 0x24 : c < 0xad ? c - 0x24 - 34 : c - 0x25 - 34);

/** Which articles have this piece of what was asked, or nothing. For a long run of a script without spaces this says "maybe". */
export function has(p: Pack, piece: Piece, whole: boolean): Has | null {
  const out = new Uint8Array(PACK_MOST);
  const c = piece.dense ? [...piece.text] : [];
  if (c.length > 1) {
    for (let i = 0; i + 1 < c.length; i++) {
      const pair = new Uint8Array(PACK_MOST);
      look(p.words, `${c[i]}${c[i + 1]}`, true, pair);
      for (let k = 0; k < out.length; k++) out[k] = i === 0 ? pair[k] ?? 0 : Math.min(out[k] ?? 0, pair[k] ?? 0);
    }
  } else look(p.words, cutWord(piece.text), whole && piece.text.length < WORD_MAX, out);
  return out.some((n) => n > 0) ? out : null;
}

// ------------------------------------------------------------------ writing

const bytes = (s: string): number => { let n = s.length; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c > 127) n += c > 2047 ? 2 : 1; } return n; };

/**
 * A record of `texts`, and of what `old` has about the articles in `keep`. What does not fit is named in `over`. `texts` come in the order in
 * which they matter: the last ones are left out first.
 */
export function makePack(texts: readonly Text[], old: Pack | null = null, keep: ReadonlySet<string> = new Set()): Pack {
  const list: string[] = [], over: string[] = [], all = new Map<string, string>();
  let size = 0;
  if (old?.words) {
    // Signs are given out anew, so a record never runs out of them.
    const now = new Map<string, string>();
    old.list.split("\n").forEach((l, i) => {
      const id = l.slice(0, l.indexOf("\t"));
      if (!keep.has(id)) return;
      now.set(SIGNS.charAt(i), SIGNS.charAt(list.length));
      list.push(l);
      size += bytes(l) + 4;
    });
    if (now.size) for (const w of old.words.split(" ")) {
      const bang = w.indexOf("!");
      if (bang < 0) continue;
      let signs = "";
      for (let i = bang + 1; i < w.length; i++) signs += now.get(w.charAt(i)) ?? "";
      if (signs) { const word = w.slice(0, bang); all.set(word, signs); size += bytes(word) + bytes(signs) + 2; }
    }
  }
  for (const { entry: e, text } of texts) {
    const sign = SIGNS.charAt(list.length);
    if (!sign || size > PACK_BYTES) { over.push(e.id); continue; }
    const words = wordsOf(text);
    let more = bytes(line(e)) + 4;
    for (const w of words) more += all.has(w) ? 2 : bytes(w) + 4;
    if (size + more > PACK_BYTES) { over.push(e.id); continue; }
    size += more;
    list.push(line(e));
    for (const w of words) all.set(w, (all.get(w) ?? "") + sign);
  }
  let words = "";
  for (const w of [...all.keys()].sort()) words += ` ${w}!${all.get(w)}`;
  return { list: list.join("\n"), words, ...(over.length ? { over } : {}) };
}
