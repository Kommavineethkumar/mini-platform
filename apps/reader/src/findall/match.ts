// Find in all PDFs: a page's text as it is kept and searched, and where the words a person typed stand in it. The view and the
// worker (Mini's launcher) use the same rules, so both find the same passages. Every word has to be there, as the start of a word,
// or in quotes in the order written; case and accents do not matter. Scripts written without spaces are found anywhere, because
// they have no word starts to go by. The text comes from a PDF and the words from a person: nothing here throws or makes a
// pattern of either. Pure: no DOM, no SDK.
import type { PageItems } from "../pdf";
import { fold } from "../reading/queries";
import { firstOf, goesStraightOn, lastOf } from "../reading/unspaced";

/** Letters kept of one page: a page of a drawing or a data sheet can hold a whole book's worth. */
export const PAGE_CHARS = 60_000;

const LINE_HYPHEN = /\p{L}[-\u2010\u00ad]$/u, GOES_ON = /^\p{Ll}/u, A_WORD = /^[\p{L}\p{N}]/u;

/**
 * A page's text items as one line of text: a word cut at a line's end is whole again, ligatures are opened, and any white space is
 * one space. Joined the way find on a page joins them (view/find.ts), so words found here are found there. A line of
 * another size of letters (`heights`: a title, a page number) stands apart, after a line break, so that a passage does not run into it.
 */
export function pageText(items: PageItems, heights: readonly number[] = []): string {
  let out = "", ended = false, space = false, size = 0;
  for (let i = 0; i < items.strs.length && out.length < PAGE_CHARS; i++) {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters of a stranger's file are what is taken out
    const s = (items.strs[i] ?? "").normalize("NFKC").replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ");
    const words = s.trim();
    if (words) {
      const height = heights[i] ?? 0, apart = ended && size > 0 && height > 0 && Math.abs(height - size) > size * 0.12;
      if (height > 0) size = height;
      if (apart) out += "\n";
      else if (ended && LINE_HYPHEN.test(out) && A_WORD.test(words)) { if (GOES_ON.test(words)) out = out.slice(0, -1); } // "Saint-" and "Malo" keep theirs
      else if (out && ended && goesStraightOn(lastOf(out), firstOf(words))) { /* a script without spaces: the line ended in the middle of a word */ }
      else if (out && (ended || space || s.startsWith(" "))) out += " ";
      out += words;
      ended = false;
      space = s.endsWith(" ");
    } else if (s) space = true;
    if (items.eol[i]) ended = true;
  }
  return out.slice(0, PAGE_CHARS).replace(/\u00ad/g, "").replace(/[\ud800-\udbff]$/, "");
}

/** The text as it is compared. As long as the text, so a place in one is the same place in the other. */
export const foldText = (s: string): string => s.replace(/[^\0-\x7f]/gu, fold).toLowerCase();

// ---------------------------------------------------------------- what was asked

/** One thing that has to be there: a word, or the words between quotes. */
export interface Term { /** Its first letters, to pass over a page quickly. */ first: string; re: RegExp }

/** What a person may write; the rest of it is not looked at. */
export const ASKED_MAX = 200;
const TERMS_MAX = 12;
const DENSE = "\\u0e00-\\u0eff\\u1000-\\u109f\\u1780-\\u17ff\\u3005-\\u3007\\u3040-\\u30ff\\u31f0-\\u31ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff";
const IS_DENSE = new RegExp(`[${DENSE}]`, "u");
const PIECE = /[\p{L}\p{M}\p{N}]+/gu;
const NOT_WORD = "[^\\p{L}\\p{M}\\p{N}]";

/** Letters and figures only, so the pieces can stand in a pattern as they are. */
function termOf(words: string): Term | null {
  let source = "", first = "", last = "";
  for (const word of words.split(/\s+/)) {
    for (const [i, piece] of (word.match(PIECE) ?? []).entries()) {
      // Without spaces between words, one between letters says nothing: a line ended there, or a heading is set wide ("合 同").
      const dense = IS_DENSE.test(piece.charAt(0)), said = dense ? [...piece].join("\\s?") : piece;
      if (!first) { first = dense ? firstOf(piece) : piece; source = dense ? said : `(?<![\\p{L}\\p{M}\\p{N}])${said}`; }
      else {
        // Inside a word ("well-known") the sign may be gone, as when a line ended at it; two numbers ("6.4") stay apart.
        const apart = i > 0 ? (/\d$/.test(last) && /^\d/.test(piece) ? "{1,3}" : "{0,3}") : IS_DENSE.test(piece) ? "{0,12}" : "{1,12}";
        source += `${NOT_WORD}${apart}${said}`;
      }
      last = piece;
    }
  }
  return first ? { first, re: new RegExp(source, "gu") } : null;
}

/** What `typed` asks for; empty while there is no word in it. A quotation still open goes on to the end. */
export function termsOf(typed: string): Term[] {
  const out = new Map<string, Term>();
  const add = (words: string) => { const t = termOf(foldText(words.normalize("NFKC"))); if (t && out.size < TERMS_MAX && !out.has(t.re.source)) out.set(t.re.source, t); };
  typed.slice(0, ASKED_MAX).split(/["\u201c\u201d\u201e\u201f\u00ab\u00bb]/).forEach((part, i) => {
    if (i % 2) add(part); else for (const word of part.split(/\s+/)) add(word);
  });
  return [...out.values()];
}

// ---------------------------------------------------------------- where it stands

type Place = readonly [from: number, to: number, of: number];
/** Places of one word looked at on a page. */
const PLACES_MAX = 300;

function placesOf(folded: string, term: Term, of: number): Place[] {
  const out: Place[] = [];
  if (!folded.includes(term.first)) return out;
  term.re.lastIndex = 0;
  for (let m = term.re.exec(folded); m && out.length < PLACES_MAX; m = term.re.exec(folded)) out.push([m.index, m.index + m[0].length, of]);
  return out;
}

/** Whether every word is in this text (a name, a title). */
export const saysAll = (text: string, terms: readonly Term[]): boolean => {
  const folded = foldText(text.normalize("NFKC"));
  return terms.length > 0 && terms.every((t) => { t.re.lastIndex = 0; return t.re.test(folded); });
};

/** The words asked for in a text, front to back and never overlapping: what is marked. */
export function marksIn(text: string, terms: readonly Term[]): [number, number][] {
  const folded = foldText(text), out: [number, number][] = [];
  for (const [from, to] of terms.flatMap((t, i) => placesOf(folded, t, i)).sort((a, b) => a[0] - b[0] || b[1] - a[1])) {
    const last = out[out.length - 1];
    if (last && from < last[1]) last[1] = Math.max(last[1], to); else out.push([from, to]);
  }
  return out;
}

/** A passage that says what was asked: `text` is the page's own words, so the PDF can be opened at exactly these. */
export interface Passage {
  page: number;
  text: string;
  marks: [number, number][];
  /** The sentence goes on before or after it. */
  before: boolean;
  after: boolean;
}
interface Ranked { passage: Passage; has: number; span: number }

/** How far apart words may stand and still be read together. */
const NEAR = 160;
const LINE = 180, LEAD = 50, HEADING = 90;

/** The page's best passage, or null when a word of the question is not on it. */
export function passageOn(page: number, text: string, folded: string, terms: readonly Term[]): Ranked | null {
  const all: Place[] = [];
  for (const [i, t] of terms.entries()) { const p = placesOf(folded, t, i); if (!p.length) return null; all.push(...p); }
  if (!all.length) return null;
  all.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let best = closest(all);
  // A heading says less than the text under it: with the words there as well, that is the passage.
  const stop = text.indexOf("\n", best.to);
  if (stop >= 0 && stop - text.lastIndexOf("\n", best.from) < HEADING) {
    const under = closest(all.filter((p) => p[0] > stop));
    if (under.has === best.has) best = under;
  }
  const [a, b] = lineAround(text, best.from, best.to), line = text.slice(a, b).replace(/\n/g, " ");
  const before = a > 0 && !/(?:[.!?]\s|[\n\u3002\uff01\uff1f])$/.test(text.slice(0, a)), after = b < text.length && text[b] !== "\n" && !/[.!?\u3002\uff01\uff1f]$/.test(line);
  return { passage: { page, text: line, marks: marksIn(line, terms), before, after }, has: best.has, span: best.to - best.from };
}

/** The most of what was asked within reach of each other, the closest together, the first of its like. `all` is front to back. */
function closest(all: readonly Place[]): { from: number; to: number; has: number } {
  let best = { from: 0, to: 0, has: 0 }, low = 0;
  const count = new Map<number, number>();
  for (const p of all) {
    count.set(p[2], (count.get(p[2]) ?? 0) + 1);
    for (let q = all[low]; q && q !== p; q = all[low]) {
      const n = count.get(q[2]) ?? 0;
      if (p[1] - q[0] <= NEAR && n < 2) break; // the last of its word, and still near
      if (n < 2) count.delete(q[2]); else count.set(q[2], n - 1);
      low++;
    }
    const from = all[low]?.[0] ?? p[0], has = count.size, to = p[1];
    if (has > best.has || (has === best.has && to - from < best.to - best.from)) best = { from, to, has };
  }
  return best;
}

/** About two lines of the text around a place in it, cut between words, from the start of the sentence when that is near; not past a line break. */
function lineAround(text: string, from: number, to: number): [number, number] {
  const start = from > 0 ? text.lastIndexOf("\n", from - 1) + 1 : 0, stop = text.indexOf("\n", to), end = stop < 0 ? text.length : stop;
  let a = Math.max(start, from - LEAD), b = Math.min(end, Math.max(to, a + LINE));
  if (a > start) {
    const lead = text.slice(a, from), starts = [...lead.matchAll(/[.!?\u3002\uff01\uff1f]\s*/g)].filter((m) => /\s$|[\u3002\uff01\uff1f]$/.test(m[0])), sentence = starts[starts.length - 1], space = lead.indexOf(" ");
    a += sentence ? sentence.index + sentence[0].length : space >= 0 ? space + 1 : 0;
    if (/^[\udc00-\udfff]/.test(text.slice(a, a + 1))) a++;
  }
  if (b < end && text[b] !== " ") {
    const back = text.slice(to, b).lastIndexOf(" ");
    if (back >= 0) b = to + back;
    else { const on = text.slice(b, b + 40).search(/\s/); if (b === to && on > 0) b += on; else if (/[\ud800-\udbff]$/.test(text.slice(0, b))) b++; }
  }
  while (b > to && text[b - 1] === " ") b--;
  return [a, b];
}

/** Passages shown for one PDF. */
export const PER_PDF = 3;
export interface Inside { passages: Passage[]; /** On how many of its pages the words stand together. */ pages: number }

/** The best passages of a PDF, in page order: pages where the words stand closest together first, then the earliest. */
export function inside(pages: readonly string[], folded: readonly string[], terms: readonly Term[]): Inside {
  const best: Ranked[] = [];
  let n = 0;
  for (const [i, text] of pages.entries()) {
    const hit = terms.length ? passageOn(i + 1, text, folded[i] ?? "", terms) : null;
    if (!hit) continue;
    n++;
    const at = best.findIndex((r) => hit.has > r.has || (hit.has === r.has && hit.span < r.span - 8));
    if (at >= 0) best.splice(at, 0, hit); else if (best.length < PER_PDF) best.push(hit);
    if (best.length > PER_PDF) best.pop();
  }
  return { passages: best.map((r) => r.passage).sort((a, b) => a.page - b.page), pages: n };
}
