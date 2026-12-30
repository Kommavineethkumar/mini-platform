// Find on one page: locate a query in the page's text items and say where each match sits inside the items.
// The text comes from the PDF and the query from the reader's typing; both are untrusted, and nothing here throws.
import type { PageItems } from "../pdf";
import { fold, isAccentMark, stripAccents } from "../reading/queries";
import { goesStraightOn } from "../reading/unspaced";

export type { PageItems };
export interface FindOptions { matchCase: boolean; wholeWord: boolean }
/** The matched stretch of one item: UTF-16 offsets into `strs[item]`, `end` exclusive. */
export interface ItemRange { item: number; start: number; end: number }
/** One match: its place in the page's matches, a range per item it touches (in item order), and a line to list it by. */
export interface PageMatch { ordinal: number; ranges: ItemRange[]; snippet: string }

/** UTF-16 units of context a snippet shows on each side of the match. */
export const SNIPPET_PAD = 40;
/** A match longer than this many UTF-16 units is shown as its first this many and an ellipsis, without context. */
const SNIPPET_MAX_MATCH = 200;

const SPACE = /\s/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u, LETTER = /\p{L}/u;

/**
 * The page as the search sees it. Each "char" is one code point of an item, or one run of white space
 * (which may span items and the space added after a line end). Parallel arrays, indexed by char.
 */
interface PageText {
  /** The searched string: every char's folded form, white space runs as one space, the page's edges trimmed. */
  folded: string;
  /** For each code unit of `folded`, the char it came from. */
  unitChar: number[];
  /** Where each char's folded units end in `folded`; a char with no units (a mark joined to the char before) ends where that one does. */
  foldEnd: number[];
  /** The item a char is in, or -1 for white space. */
  item: number[];
  /** The char's UTF-16 offsets in its item. */
  start: number[];
  end: number[];
  /** Whether the char is part of a word: a letter or digit, or a combining mark after one. White space is not. */
  word: boolean[];
  /** The page's original text with white space collapsed as in `folded`, for snippets. */
  shown: string;
  /** Where each char starts in `shown`. */
  shownStart: number[];
  /** Words that a line's end cut with a hyphen. */
  cuts: number;
}

/**
 * The search form of one code point: accents stripped, and lower-cased unless matching case. A combining mark that
 * follows a character (not white space, not the start) has no form, so that it belongs to that character.
 */
function searchForm(ch: string, cp: number, followsChar: boolean, matchCase: boolean): string {
  if (isAccentMark(cp) && followsChar) return "";
  // Greek final sigma and medial sigma are lowercase forms of the same capital letter.
  return matchCase ? stripAccents(ch) : ch === "ς" ? "σ" : fold(ch);
}

const HYPHEN = /^[-\u2010\u00ad]$/, SMALL = /\p{Ll}/u;

/** `whole`: a word cut with a hyphen at a line's end is read without it. Else the hyphen stays, for one that belongs there ("well-known"). */
function readPage(items: PageItems, matchCase: boolean, whole = false): PageText {
  const strs: unknown = items?.strs, eol: unknown = items?.eol;
  const list: unknown[] = Array.isArray(strs) ? strs : [];
  const ends: unknown[] = Array.isArray(eol) ? eol : [];
  const page: PageText = { folded: "", unitChar: [], foldEnd: [], item: [], start: [], end: [], word: [], shown: "", shownStart: [], cuts: 0 };
  const folded: string[] = [], shown: string[] = [];
  let foldedLength = 0, shownLength = 0;

  const add = (item: number, start: number, end: number, word: boolean, search: string, original: string) => {
    const char = page.item.length;
    for (let k = 0; k < search.length; k++) page.unitChar.push(char);
    folded.push(search);
    foldedLength += search.length;
    page.foldEnd.push(foldedLength);
    page.item.push(item);
    page.start.push(start);
    page.end.push(end);
    page.word.push(word);
    page.shownStart.push(shownLength);
    shown.push(original);
    shownLength += original.length;
  };

  // White space is held back until a char follows it, so the page's leading and trailing white space never shows.
  let pendingSpace = false, lineEnded = false;
  for (let i = 0; i < list.length; i++) {
    const s = typeof list[i] === "string" ? (list[i] as string) : "";
    let at = 0;
    for (const ch of s) {
      const start = at;
      at += ch.length;
      if (SPACE.test(ch)) {
        pendingSpace = page.item.length > 0;
        continue;
      }
      if (pendingSpace) {
        const n = shown.length, before = shown[n - 1] ?? "";
        const cut = lineEnded && HYPHEN.test(before) && LETTER.test(shown[n - 2] ?? "") && LETTER_OR_DIGIT.test(ch);
        if (cut) {
          // "Saint-" and "Malo" keep theirs.
          if (SMALL.test(ch)) page.cuts++;
          if (whole && SMALL.test(ch)) { foldedLength -= (folded[n - 1] ?? "").length; folded[n - 1] = ""; page.unitChar.length = foldedLength; page.foldEnd[n - 1] = foldedLength; shown[n - 1] = ""; shownLength -= before.length; }
        } else if (!(lineEnded && goesStraightOn(before, ch))) add(-1, 0, 0, false, " ", " ");
        pendingSpace = lineEnded = false;
      }
      const cp = ch.codePointAt(0) ?? 0;
      const last = page.item.length - 1;
      // A mark is part of a word when the char before it is, so the whole-word test is one lookup per side.
      const word = isAccentMark(cp) && last >= 0 ? page.word[last] : LETTER_OR_DIGIT.test(ch);
      add(i, start, at, word, searchForm(ch, cp, last >= 0 && page.item[last] >= 0, matchCase), ch);
    }
    if (ends[i] === true && page.item.length > 0) pendingSpace = lineEnded = true;
  }
  page.folded = folded.join("");
  page.shown = shown.join("");
  return page;
}

/** The query as searched: trimmed, inner white space runs as one space, folded the way the text is. */
function searchQuery(query: string, matchCase: boolean): string {
  const q = (typeof query === "string" ? query : "").trim().replace(/\s+/g, " ");
  let out = "", followsChar = false;
  for (const ch of q) {
    out += searchForm(ch, ch.codePointAt(0) ?? 0, followsChar, matchCase);
    followsChar = ch !== " ";
  }
  return out;
}

/** Whether char `c` is part of a word; off the page is not. */
const isWordChar = (page: PageText, c: number) => c >= 0 && c < page.word.length && page.word[c];

/** One range per item among chars `first..last`, from the first char to the last; white space adds none. */
function rangesOf(page: PageText, first: number, last: number): ItemRange[] {
  const ranges: ItemRange[] = [];
  for (let c = first; c <= last; c++) {
    const item = page.item[c];
    if (item < 0) continue;
    const open = ranges[ranges.length - 1];
    if (open && open.item === item) open.end = page.end[c];
    else ranges.push({ item, start: page.start[c], end: page.end[c] });
  }
  return ranges;
}

/** Whether a cut at `i` would fall between the two halves of a surrogate pair. */
const insideSurrogatePair = (s: string, i: number) =>
  i > 0 && i < s.length && (s.charCodeAt(i) & 0xfc00) === 0xdc00 && (s.charCodeAt(i - 1) & 0xfc00) === 0xd800;
/** Whether `s` has a combining mark at `i`, past the start of the text. */
const beforeMark = (s: string, i: number) => i > 0 && i < s.length && isAccentMark(s.charCodeAt(i));

/**
 * A cut before kept text, moved forward (never past `limit`) so it splits neither a surrogate pair nor a letter from
 * its marks, and kept text never starts with a mark that stands on its own after white space.
 */
function cutBefore(s: string, cut: number, limit: number): number {
  if (insideSurrogatePair(s, cut)) cut++;
  while (cut < limit && (beforeMark(s, cut) || SPACE.test(s[cut]))) cut++;
  return cut;
}

/**
 * A cut after kept text, moved back so it splits neither a surrogate pair nor a letter from its marks. A letter with
 * marks is dropped whole; if that would not leave the cut after `floor` (a run of marks longer than the window), the
 * cut stays where it was. Marks that stand on their own after white space are dropped with that white space, unless
 * the cut is at the end of the text.
 */
function cutAfter(s: string, cut: number, floor: number): number {
  if (insideSurrogatePair(s, cut)) cut--;
  if (beforeMark(s, cut)) {
    let base = cut - 1;
    while (base > floor && isAccentMark(s.charCodeAt(base))) base--;
    if (insideSurrogatePair(s, base)) base--;
    if (base > floor) cut = base;
  }
  if (cut >= s.length) return cut;
  let m = cut;
  while (m - 1 > floor && isAccentMark(s.charCodeAt(m - 1))) m--;
  return m < cut && m - 1 > floor && SPACE.test(s[m - 1]) ? m - 1 : cut;
}

/** The match in the original text with up to `SNIPPET_PAD` UTF-16 units each side, and `…` where the page goes on. */
function snippetOf(page: PageText, first: number, last: number): string {
  const s = page.shown;
  const from = page.shownStart[first];
  const to = last + 1 < page.shownStart.length ? page.shownStart[last + 1] : s.length;
  if (to - from > SNIPPET_MAX_MATCH) return `${s.slice(from, cutAfter(s, from + SNIPPET_MAX_MATCH, from)).trimEnd()}…`;
  const a = cutBefore(s, Math.max(0, from - SNIPPET_PAD), from);
  const b = cutAfter(s, Math.min(s.length, to + SNIPPET_PAD), to - 1);
  return `${a > 0 ? "…" : ""}${s.slice(a, b).trim()}${b < s.length ? "…" : ""}`;
}

/**
 * Every match of `query` on the page, in text order and not overlapping. Items are joined with nothing between them
 * and one space after an item that ends a line, unless the line ended inside a word (a hyphen, or a script without
 * spaces); any white space run matches one space. Accents are ignored on both
 * sides; `matchCase` decides only whether letter case counts. With `wholeWord`, the chars just outside the match must
 * each be off the page or not part of a word: a word is letters and digits, with any marks that follow them.
 * Matching is literal: the query never becomes a pattern.
 */
export function findInItems(items: PageItems, query: string, opts: FindOptions): PageMatch[] {
  const matchCase = opts?.matchCase === true, wholeWord = opts?.wholeWord === true;
  const q = searchQuery(query, matchCase);
  if (!q) return [];
  const page = readPage(items, matchCase), found = findIn(page, q, wholeWord);
  if (!page.cuts) return found;
  // And each word that a line's end cut, as one: what it adds stands beside what was found.
  const more = findIn(readPage(items, matchCase, true), q, wholeWord).filter((m) => !found.some((o) => overlap(o.ranges, m.ranges)));
  if (!more.length) return found;
  return [...found, ...more].sort((a, b) => before(a.ranges[0], b.ranges[0])).map((m, ordinal) => ({ ...m, ordinal }));
}

const before = (a: ItemRange | undefined, b: ItemRange | undefined): number => (a?.item ?? 0) - (b?.item ?? 0) || (a?.start ?? 0) - (b?.start ?? 0);
const overlap = (a: readonly ItemRange[], b: readonly ItemRange[]): boolean => a.some((x) => b.some((y) => x.item === y.item && x.start < y.end && y.start < x.end));

function findIn(page: PageText, q: string, wholeWord: boolean): PageMatch[] {
  const matches: PageMatch[] = [];
  let from = 0;
  for (let at = page.folded.indexOf(q); at >= 0; at = page.folded.indexOf(q, from)) {
    const first = page.unitChar[at];
    let last = page.unitChar[at + q.length - 1];
    // Marks joined to the last char have no folded units of their own; the match takes them with it.
    while (last + 1 < page.foldEnd.length && page.foldEnd[last + 1] === page.foldEnd[last]) last++;
    if (wholeWord && (isWordChar(page, first - 1) || isWordChar(page, last + 1))) {
      from = at + 1;
      continue;
    }
    matches.push({ ordinal: matches.length, ranges: rangesOf(page, first, last), snippet: snippetOf(page, first, last) });
    // Resume after the whole of the last char, so no char is shared by two matches.
    from = page.foldEnd[last];
  }
  return matches;
}
