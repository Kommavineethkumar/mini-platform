// What a person remembers, against a text: every word they wrote is there, as the start of a word, or in quotes as it stands. The worker
// finds articles with it and the view marks the words with it, so both always agree on what was found. Pure, no imports.
//
// Case, accents, wide letters and the way an accent is typed make no difference (`fold`). Scripts written without spaces (Japanese,
// Chinese, Thai and others) have no word starts to go by: there, what was typed is found anywhere. Both texts are a stranger's or a
// person's own words: nothing here makes a pattern of them, and every loop is linear in them.

// ------------------------------------------------------------------ one way of writing

/** Accents over Latin, Greek and Cyrillic, the vowel points of Hebrew and Arabic, and characters that draw nothing. The vowel signs of
 * Tamil, Hindi or Thai are letters of their own and stay, and so does the short sign of \u0439. */
// biome-ignore lint/suspicious/noMisleadingCharacterClass: single code points that are left out, none of them part of a joined character
const ACCENTS = /(?<!\u0438)\u0306|[\u0300-\u0305\u0307-\u036f\u0483-\u0487\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06dc\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\u00ad\u200b-\u200f\u2060\ufe00-\ufe0f\ufe20-\ufe2f\ufeff]/g;
/** Letters with a stroke, and two letters written as one: what a person without that key types. */
const AS_TYPED: Readonly<Record<string, string>> = { "\u00f8": "o", "\u0142": "l", "\u0111": "d", "\u0127": "h", "\u0131": "i", "\u00df": "ss", "\u00e6": "ae", "\u0153": "oe", "\u03c2": "\u03c3" };
const PLAIN = /^[\0-\x7f]*$/;

export function fold(s: string): string {
  if (PLAIN.test(s)) return s.toLowerCase();
  return s.toLowerCase().normalize("NFKD").toLowerCase().replace(ACCENTS, "").replace(/[\u00df\u00e6\u00f8\u0111\u0127\u0131\u0142\u0153\u03c2]/g, (c) => AS_TYPED[c] ?? c).normalize("NFC");
}

/** A text as it is compared, and the way back from a place in it to the text itself. */
export interface Folded { text: string; /** Where the character at `i` begins. */ start: (i: number) => number; /** Where the one before `i` ends, with the signs that belong to it. */ end: (i: number) => number }

const ASCII_RUN = /[\0-\x7f]+/y;
/** One character with its signs; the later parts of a Korean syllable written in pieces belong to its first. */
const CLUSTER = /[^\p{M}](?:\p{M}|[\u1160-\u11ff]|\u200c|\u200d|\uff9e|\uff9f)*|\p{M}+/uy;
const SIGN = /^\p{M}/u;

/** `upTo`: no more of the text than its first so many folded characters. */
export function foldWithPlaces(s: string, upTo = Number.POSITIVE_INFINITY): Folded {
  if (PLAIN.test(s)) return { text: s.toLowerCase(), start: (i) => i, end: (i) => i };
  // Pieces: runs of plain letters, where a place is a place, and single characters, which may become more or fewer.
  const out: number[] = [], from: number[] = [], one: boolean[] = [];
  let text = "", at = 0;
  while (at < s.length && text.length <= upTo) {
    const plain = s.charCodeAt(at) < 128, look = plain ? ASCII_RUN : CLUSTER;
    look.lastIndex = at;
    const piece = look.exec(s)?.[0] ?? s.charAt(at);
    out.push(text.length); from.push(at); one.push(!plain);
    text += plain ? piece.toLowerCase() : fold(piece);
    at += piece.length;
  }
  from.push(at);
  /** The last piece that begins at or before `i`. */
  const piece = (i: number): number => { let low = 0, high = out.length; while (high - low > 1) { const mid = (low + high) >> 1; if ((out[mid] ?? 0) <= i) low = mid; else high = mid; } return low; };
  return {
    text,
    start: (i) => { const p = piece(i); return one[p] ? (from[p] ?? 0) : (from[p] ?? 0) + i - (out[p] ?? 0); },
    end: (i) => {
      if (i <= 0) return 0;
      const p = piece(i - 1);
      let e = one[p] ? (from[p + 1] ?? s.length) : (from[p] ?? 0) + i - (out[p] ?? 0);
      while (e < s.length && s.charCodeAt(e) > 127 && SIGN.test(s.slice(e, e + 2))) e++;
      return e;
    },
  };
}

// ------------------------------------------------------------------ words

/** Written without spaces: Thai, Lao, Burmese, Khmer, Japanese, Chinese. */
const DENSE = "\\u0e00-\\u0eff\\u1000-\\u109f\\u1780-\\u17ff\\u3005-\\u3007\\u3040-\\u30ff\\u31f0-\\u31ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\u{20000}-\\u{323af}";
const HAS_DENSE = new RegExp(`[${DENSE}]`, "u");
const RUNS = new RegExp(`[${DENSE}]+|[^${DENSE}]+`, "gu");
const WORD = /[\p{L}\p{M}\p{N}]+/gu, PLAIN_WORD = /[a-z0-9]+/g;
const WORD_CHAR = /^[\p{L}\p{M}\p{N}]/u;

/** One run of letters and digits of one kind. `dense`: of a script without spaces. */
export interface Piece { text: string; dense: boolean }

/** Calls `see` for every word of a folded text, or run of a script without spaces. */
export function eachWord(folded: string, see: (text: string, dense: boolean) => void): void {
  if (PLAIN.test(folded)) { for (const w of folded.match(PLAIN_WORD) ?? []) see(w, false); return; }
  const words = folded.match(WORD) ?? [];
  if (!HAS_DENSE.test(folded)) { for (const w of words) see(w, false); return; }
  for (const w of words) {
    if (!HAS_DENSE.test(w)) see(w, false);
    else for (const run of w.match(RUNS) ?? []) see(run, HAS_DENSE.test(run));
  }
}

/** Is the character at `i` a letter, a digit or a sign that belongs to one, of a script with spaces? */
function inWord(s: string, i: number): boolean {
  if (i < 0 || i >= s.length) return false;
  const c = s.charCodeAt(i);
  if (c < 128) return (c > 96 && c < 123) || (c > 47 && c < 58);
  const at = c >= 0xdc00 && c < 0xe000 ? i - 1 : i, ch = s.slice(at, at + 2);
  return WORD_CHAR.test(ch) && !HAS_DENSE.test(ch.slice(0, c >= 0xd800 && c < 0xe000 ? 2 : 1));
}

// ------------------------------------------------------------------ what was asked

/** One thing that has to be there: a word, or words in the order they were written in quotes. */
export interface Wanted { pieces: Piece[] }
export interface Asked { all: Wanted[] }

/** What a person may write; the rest of it is not looked at. */
export const ASKED_MAX = 200;
const WANTED_MAX = 12, PIECES_MAX = 24;

function piecesOf(words: string): Piece[] {
  const out: Piece[] = [];
  eachWord(fold(words), (text, dense) => { if (out.length < PIECES_MAX) out.push({ text, dense }); });
  return out;
}

/** Nothing in `all`: there is no word in it yet. A quotation that is still open goes on to the end. */
export function askedFor(typed: string): Asked {
  const all: Wanted[] = [], seen = new Set<string>();
  const add = (words: string) => {
    const pieces = piecesOf(words), same = pieces.map((p) => p.text).join(" ");
    if (pieces.length && all.length < WANTED_MAX && !seen.has(same)) { seen.add(same); all.push({ pieces }); }
  };
  typed.slice(0, ASKED_MAX).split(/["\u201c\u201d\u201e\u201f\u00ab\u00bb\u300c\u300d\u300e\u300f\uff02]/).forEach((part, i) => {
    if (i % 2) add(part); else for (const word of part.split(/\s+/)) add(word);
  });
  return { all };
}

// ------------------------------------------------------------------ where it stands

export interface Place { from: number; to: number; /** Which of the wanted. */ of: number; /** It ends where the word ends. */ whole: boolean }

/** Between two words in quotes: anything that is no letter, but not the end of a paragraph. */
const GAP_MAX = 12;

/** Where `want` ends when it begins at `at`, or -1. */
function endOf(text: string, at: number, { pieces }: Wanted): number {
  let i = at;
  for (let k = 0; k < pieces.length; k++) {
    const p = pieces[k] as Piece;
    if (k > 0) {
      const last = i + GAP_MAX;
      while (i < last && i < text.length && !text.startsWith(p.text, i)) {
        const c = text.charCodeAt(i);
        if (c === 10 || c === 0xfffc || WORD_CHAR.test(text.slice(i, i + 2))) return -1;
        i++;
      }
    }
    if (!text.startsWith(p.text, i)) return -1;
    i += p.text.length;
    // Only the last word may go on: "home sc" is on its way to "home scar".
    if (k < pieces.length - 1 && !p.dense && inWord(text, i)) return -1;
  }
  return i;
}

/** Every place of one wanted thing in a folded text, front to back, at most `most`. */
export function placesOf(text: string, want: Wanted, of: number, most = Number.POSITIVE_INFINITY): Place[] {
  const first = want.pieces[0], out: Place[] = [];
  if (!first) return out;
  for (let at = text.indexOf(first.text); at >= 0 && out.length < most;) {
    const to = first.dense || !inWord(text, at - 1) ? endOf(text, at, want) : -1;
    if (to >= 0) out.push({ from: at, to, of, whole: !inWord(text, to) });
    at = text.indexOf(first.text, to >= 0 ? to : at + 1);
  }
  return out;
}

/** How far apart words may stand and still be read together. */
export const NEAR = 160;
/** The stretch of a text that says it best: the most of what was asked, closest together, the first of its like. */
export interface Passage { from: number; to: number; /** How many of the wanted are in it. */ has: number }

export function bestPassage(places: readonly Place[]): Passage | null {
  const all = [...places].sort((a, b) => a.from - b.from || b.to - a.to);
  const count = new Map<number, number>();
  let best: Passage | null = null, low = 0;
  for (const p of all) {
    count.set(p.of, (count.get(p.of) ?? 0) + 1);
    for (let q = all[low]; q && q !== p; q = all[low]) {
      const n = count.get(q.of) ?? 0;
      // Out of reach, or the same is there again further on.
      if (p.to - q.from <= NEAR && n < 2) break;
      if (n < 2) count.delete(q.of); else count.set(q.of, n - 1);
      low++;
    }
    const from = all[low]?.from ?? p.from, has = count.size;
    if (!best || has > best.has || (has === best.has && p.to - from < best.to - best.from)) best = { from, to: p.to, has };
  }
  return best;
}

/** The words asked for, as they stand in a text on the page, never overlapping: what is marked. */
export function marksIn(text: string, typed: string): { from: number; to: number }[] {
  const { all } = askedFor(typed);
  if (!all.length) return [];
  const f = foldWithPlaces(text), out: { from: number; to: number }[] = [];
  for (const p of all.flatMap((w, i) => placesOf(f.text, w, i)).sort((a, b) => a.from - b.from || b.to - a.to)) {
    const from = f.start(p.from), to = f.end(p.to), last = out[out.length - 1];
    if (last && from < last.to) { if (to > last.to) last.to = to; } else out.push({ from, to });
  }
  return out;
}

/** Where a reader is taken: the best passage of the text after `skip` (its title), or the first place of any. -1 with none. */
export function passageIn(text: string, typed: string, skip = 0): number {
  const { all } = askedFor(typed), f = foldWithPlaces(text);
  const places = all.flatMap((w, i) => placesOf(f.text, w, i)).filter((p) => f.start(p.from) >= skip);
  const best = bestPassage(places);
  return best ? f.start(best.from) : skip > 0 ? passageIn(text, typed) : -1;
}

// ------------------------------------------------------------------ the line to show

const LINE = 190;
/** Kept in front of the first word, so that it stands in the first line of a narrow list. */
const BEFORE = 38;
const SPACE = /[\s\ufffc]/;

/** The line of a text around a place in it. Cut between words, with "…" where something was left out. */
export function lineAround(text: string, from: number, to: number): string {
  // A character of Chinese or Japanese takes the room of two letters.
  const wide = /[\u3000-\u9fff\uac00-\ud7af]/.test(text.slice(from, to)) ? 2 : 1;
  const before = Math.round(BEFORE / wide), length = Math.max(Math.round(LINE / wide), to - from + 20);
  let start = Math.max(0, from - before), end = Math.min(text.length, start + length);
  if (start > 0) {
    // From the start of the sentence when that is near, else from the next word.
    const lead = text.slice(start, from), cut = Math.max(...[...lead.matchAll(/[.!?\u0964]\s+|\n|[\u3002\uff01\uff1f]/g)].map((m) => m.index + m[0].length), -1);
    if (cut >= 0) start += cut;
    else { const space = lead.search(SPACE); if (space >= 0) start += space + 1; else if (/^[\udc00-\udfff\p{M}]/u.test(lead)) start++; }
  }
  // A paragraph that ends a little further on ends the line too.
  const over = text.slice(to, end).search(/\S\s*\n/);
  if (over >= Math.round(BEFORE / wide)) end = to + over + 1;
  else if (end < text.length) { const back = text.slice(to, end).search(/\s\S*$/); if (back > 0) end = to + back; else if (/[\ud800-\udbff]$/.test(text.slice(0, end))) end--; }
  const open = start > 0 && !/[.!?\u0964\u3002\uff01\uff1f\n]\s*$/.test(text.slice(Math.max(0, start - 3), start));
  const line = text.slice(start, end).replace(/\s+/g, " ").trim();
  return `${open ? "\u2026" : ""}${line}${end < text.length && !/[.!?\u0964\u3002\uff01\uff1f\u2026]$/.test(line) ? "\u2026" : ""}`;
}
