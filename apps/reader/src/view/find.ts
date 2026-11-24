// Find on one page: locate a query in the page's text items and say where each match sits inside the items.
// The text comes from the PDF and the query from the reader's typing; both are untrusted, and nothing here throws.
import { fold } from "../reading/queries";

export interface FindOptions { matchCase: boolean; wholeWord: boolean }
/** One page's pdf.js text items in order (items whose `str` is undefined left out), and whether a line ends after each. */
export interface PageItems { strs: string[]; eol: boolean[] }
/** The matched stretch of one item: UTF-16 offsets into `strs[item]`, `end` exclusive. */
export interface ItemRange { item: number; start: number; end: number }
/** One match: its place in the page's matches, a range per item it touches (in item order), and a line to list it by. */
export interface PageMatch { ordinal: number; ranges: ItemRange[]; snippet: string }

/** Characters of context a snippet shows on each side of the match. */
export const SNIPPET_PAD = 40;
/** A longer match is shown as its first this many characters and an ellipsis, without context. */
const SNIPPET_MAX_MATCH = 200;

const SPACE = /\s/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
/** The combining marks `fold` strips from a decomposed character. */
const isMark = (cp: number) => cp >= 0x300 && cp <= 0x36f;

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
  /** The char's code point (a space for white space). */
  cp: number[];
  /** The page's original text with white space collapsed as in `folded`, for snippets. */
  shown: string;
  /** Where each char starts in `shown`. */
  shownStart: number[];
}

/**
 * The search form of one code point. Unless matching case, it is folded, and a combining mark that follows a
 * character (not white space, not the start) folds to nothing so that it belongs to that character.
 */
function searchForm(ch: string, cp: number, followsChar: boolean, matchCase: boolean): string {
  if (matchCase) return ch;
  return isMark(cp) && followsChar ? "" : fold(ch);
}

function readPage(items: PageItems, matchCase: boolean): PageText {
  const strs: unknown = items?.strs, eol: unknown = items?.eol;
  const list: unknown[] = Array.isArray(strs) ? strs : [];
  const ends: unknown[] = Array.isArray(eol) ? eol : [];
  const page: PageText = { folded: "", unitChar: [], foldEnd: [], item: [], start: [], end: [], cp: [], shown: "", shownStart: [] };
  const folded: string[] = [], shown: string[] = [];
  let foldedLength = 0, shownLength = 0;

  const add = (item: number, start: number, end: number, cp: number, search: string, original: string) => {
    const char = page.cp.length;
    for (let k = 0; k < search.length; k++) page.unitChar.push(char);
    folded.push(search);
    foldedLength += search.length;
    page.foldEnd.push(foldedLength);
    page.item.push(item);
    page.start.push(start);
    page.end.push(end);
    page.cp.push(cp);
    page.shownStart.push(shownLength);
    shown.push(original);
    shownLength += original.length;
  };

  // White space is held back until a char follows it, so the page's leading and trailing white space never shows.
  let pendingSpace = false;
  for (let i = 0; i < list.length; i++) {
    const s = typeof list[i] === "string" ? (list[i] as string) : "";
    let at = 0;
    for (const ch of s) {
      const start = at;
      at += ch.length;
      if (SPACE.test(ch)) {
        pendingSpace = page.cp.length > 0;
        continue;
      }
      if (pendingSpace) {
        add(-1, 0, 0, 0x20, " ", " ");
        pendingSpace = false;
      }
      const cp = ch.codePointAt(0) ?? 0;
      const last = page.item.length - 1;
      add(i, start, at, cp, searchForm(ch, cp, last >= 0 && page.item[last] >= 0, matchCase), ch);
    }
    if (ends[i] === true && page.cp.length > 0) pendingSpace = true;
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

/** Whether char `c` is a letter or digit; a combining mark counts as the char it follows. Off the page is not. */
function isWordChar(page: PageText, c: number): boolean {
  while (c >= 0 && c < page.cp.length && isMark(page.cp[c])) c--;
  return c >= 0 && c < page.cp.length && LETTER_OR_DIGIT.test(String.fromCodePoint(page.cp[c]));
}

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

const isLowSurrogate = (s: string, i: number) => i > 0 && i < s.length && (s.charCodeAt(i) & 0xfc00) === 0xdc00 && (s.charCodeAt(i - 1) & 0xfc00) === 0xd800;

/** The match in the original text with up to `SNIPPET_PAD` characters each side, and `…` where the page goes on. */
function snippetOf(page: PageText, first: number, last: number): string {
  const s = page.shown;
  const from = page.shownStart[first];
  const to = last + 1 < page.shownStart.length ? page.shownStart[last + 1] : s.length;
  // A cut that would split a surrogate pair moves inwards by one unit.
  if (to - from > SNIPPET_MAX_MATCH) {
    const cut = from + SNIPPET_MAX_MATCH;
    return `${s.slice(from, isLowSurrogate(s, cut) ? cut - 1 : cut).trimEnd()}…`;
  }
  let a = Math.max(0, from - SNIPPET_PAD), b = Math.min(s.length, to + SNIPPET_PAD);
  if (isLowSurrogate(s, a)) a++;
  if (isLowSurrogate(s, b)) b--;
  return `${a > 0 ? "…" : ""}${s.slice(a, b).trim()}${b < s.length ? "…" : ""}`;
}

/**
 * Every match of `query` on the page, in text order and not overlapping. Items are joined with nothing between them
 * and one space after an item that ends a line; any white space run matches one space. Unless `matchCase`, both
 * sides are folded (lower case, accents stripped). With `wholeWord`, the chars just outside the match must each be
 * off the page or neither a letter nor a digit. Matching is literal: the query never becomes a pattern.
 */
export function findInItems(items: PageItems, query: string, opts: FindOptions): PageMatch[] {
  const matchCase = opts?.matchCase === true, wholeWord = opts?.wholeWord === true;
  const q = searchQuery(query, matchCase);
  if (!q) return [];
  const page = readPage(items, matchCase);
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
