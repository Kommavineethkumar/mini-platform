// Comments on the text (labs, `labsNoteComments`): which words of a note a comment is about, and where they are now. The
// comment keeps the words, a little of what stood around them and where they were; the note's text holds nothing of it.
// Everybody works the place out from the same two things, the text and this, so everybody sees it on the same words. A
// comment on the wrong words is worse than one on none: without enough to go by it is said to be on words that were removed.
// Pure logic, no imports. docs/design/note-text-comments.md.

export interface Anchor {
  /** The words themselves, as they stand in the note's Markdown. */
  quote: string;
  /** What stood right before and right after them, empty at the note's own start or end. */
  before: string;
  after: string;
  /** Where they began. Only settles which of several equal places is meant. */
  at: number;
  /** They stood nowhere else in the note. */
  alone: boolean;
}
export interface Place { from: number; to: number; /** The words were edited since: something else stands between the same neighbours. */ changed: boolean }

/** The longest passage one comment can be about. */
export const MAX_QUOTE = 1000;
export const NEAR = 48;
/** Places looked at for one comment: a word that is everywhere must not slow the note down. */
const MOST = 400;
/** Neighbours that agree over this many characters settle it. */
const SURE = 8;
/** Words shorter than this turn up again by chance. */
const SHORT = 12;

const WORD = /[\p{L}\p{N}_]/u;
const isWord = (c: string | undefined): boolean => c !== undefined && c !== "" && WORD.test(c);
const low = (c: number): boolean => c >= 0xdc00 && c <= 0xdfff, high = (c: number): boolean => c >= 0xd800 && c <= 0xdbff;

function every(text: string, words: string, most = MOST): number[] {
  const out: number[] = [];
  if (words) for (let i = text.indexOf(words); i >= 0 && out.length < most; i = text.indexOf(words, i + 1)) out.push(i);
  return out;
}

/** What a comment on `from`–`to` keeps; null when no words are chosen there, or too many. Spaces at the ends are left out. */
export function capture(text: string, from: number, to: number): Anchor | null {
  let a = Math.max(0, Math.min(from, to)), b = Math.min(text.length, Math.max(from, to));
  while (a < b && /\s/.test(text.charAt(a))) a++;
  while (b > a && /\s/.test(text.charAt(b - 1))) b--;
  if (a === b || b - a > MAX_QUOTE) return null;
  let start = Math.max(0, a - NEAR), end = Math.min(text.length, b + NEAR);
  // Never half of a letter that takes two.
  if (start > 0 && low(text.charCodeAt(start))) start++;
  if (end < text.length && high(text.charCodeAt(end - 1))) end--;
  const quote = text.slice(a, b);
  return { quote, before: text.slice(start, a), after: text.slice(b, end), at: a, alone: every(text, quote, 2).length === 1 };
}

/** How many characters before `at` still read as they did. The start of the note counts as a neighbour too. */
function agreesBefore(text: string, at: number, before: string): number {
  let n = 0;
  while (n < before.length && n < at && text.charCodeAt(at - 1 - n) === before.charCodeAt(before.length - 1 - n)) n++;
  return n === before.length && n === at ? n + SURE : n;
}
function agreesAfter(text: string, at: number, after: string): number {
  let n = 0;
  while (n < after.length && at + n < text.length && text.charCodeAt(at + n) === after.charCodeAt(n)) n++;
  return n === after.length && at + n === text.length ? n + SURE : n;
}

/** How much of what stood around the words of `a` stands around `from`–`to`: before it, and after it. */
export const around = (text: string, from: number, to: number, a: Anchor): { before: number; after: number } => ({ before: agreesBefore(text, from, a.before), after: agreesAfter(text, to, a.after) });

/** The words as they were written, on the place that was meant. `twice`: another place has as much for it, so it is a guess. */
function same(text: string, a: Anchor): (Place & { twice: boolean }) | null {
  const { quote } = a, found = every(text, quote).map((from) => {
    const to = from + quote.length;
    // "art" on its own does not become the one in "party", unless its neighbours say so.
    const cut = (isWord(quote[0]) && !isWord(a.before.slice(-1)) && isWord(text[from - 1])) || (isWord(quote[quote.length - 1]) && !isWord(a.after[0]) && isWord(text[to]));
    const above = agreesBefore(text, from, a.before), below = agreesAfter(text, to, a.after);
    // Words that stood in the note twice: one neighbour is not enough, as it is left behind when the place itself is deleted.
    return { from, to, cut: cut || (!a.alone && Math.min(above, below) < SURE / 2), near: above + below };
  }).sort((x, y) => y.near - x.near || Math.abs(x.from - a.at) - Math.abs(y.from - a.at));
  const [best, next] = found;
  if (!best) return null;
  const clear = (best.near >= SURE && (a.alone || !best.cut)) || (!best.cut && (next ? best.near >= SURE / 2 && best.near > next.near : a.alone && (quote.length >= SHORT || best.near >= SURE / 4)));
  return clear ? { from: best.from, to: best.to, changed: false, twice: !!next && next.near >= best.near } : null;
}

const wordsOf = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
/** How much of `was` is still in `now`, from 0 to 1: the share of its words, or for a word or two of its letters. */
function left(was: string, now: string): number {
  const have = new Map<string, number>(), all = wordsOf(was);
  for (const w of wordsOf(now)) have.set(w, (have.get(w) ?? 0) + 1);
  let kept = 0;
  for (const w of all) { const n = have.get(w) ?? 0; if (n) { kept++; have.set(w, n - 1); } }
  const short = Math.min(was.length, now.length);
  let head = 0, tail = 0;
  while (head < short && was[head] === now[head]) head++;
  while (tail < short - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  return Math.max(all.length ? kept / all.length : 0, (head + tail) / Math.max(was.length, now.length));
}

/** The words were edited: what stands now between the same neighbours, or between their own first and last letters. */
function edited(text: string, a: Anchor): Place | null {
  const { quote } = a, own = Math.min(12, Math.floor(quote.length / 2)), near = 16;
  const starts = new Set<number>(), ends = new Set<number>();
  if (a.before.length >= SURE) for (const i of every(text, a.before.slice(-near), 40)) starts.add(i + Math.min(near, a.before.length));
  else if (text.startsWith(a.before)) starts.add(a.before.length);
  if (a.after.length >= SURE) for (const i of every(text, a.after.slice(0, near), 40)) ends.add(i);
  else if (text.endsWith(a.after)) ends.add(text.length - a.after.length);
  if (own >= SURE) {
    for (const i of every(text, quote.slice(0, own), 40)) starts.add(i);
    for (const i of every(text, quote.slice(-own), 40)) ends.add(i + own);
  }
  const most = quote.length * 3 + 80, found: { from: number; to: number; left: number }[] = [];
  for (const from of starts) for (const to of ends) {
    if (to <= from || to - from > most) continue;
    const now = text.slice(from, to);
    // The very words: looked at above, and found to be others like them.
    if (now.trim() === quote) continue;
    const kept = left(quote, now);
    // Another word that only ends alike ("Friday", "Monday") is not the same one edited.
    if (kept > 0.5 || (kept === 0.5 && wordsOf(quote).length > 1)) found.push({ from, to, left: kept });
  }
  found.sort((x, y) => y.left - x.left || (x.to - x.from) - (y.to - y.from) || Math.abs(x.from - a.at) - Math.abs(y.from - a.at));
  const best = found[0];
  if (!best) return null;
  // Two places as good as each other: it is not known which.
  if (found.some((f) => f.left === best.left && (f.from >= best.to || f.to <= best.from))) return null;
  const at = capture(text, best.from, Math.min(best.to, best.from + MAX_QUOTE));
  return at ? { from: at.at, to: at.at + at.quote.length, changed: true } : null;
}

/** Where the words of `a` are in `text` now; null when they are gone, or cannot be told from others like them. */
export function locate(text: string, a: Anchor): Place | null {
  const found = same(text, a);
  return found ? { from: found.from, to: found.to, changed: false } : edited(text, a);
}

/** Why the words cannot be changed as they stand: they read otherwise now, are gone, or could be one of several alike. */
export type Unsure = "changed" | "gone" | "twice";
/** Where the words of `a` are, to change them. Stricter than `locate`: word for word, and in no second place just as well. */
export function exactly(text: string, a: Anchor): Place | Unsure {
  const found = same(text, a);
  if (found) return found.twice ? "twice" : { from: found.from, to: found.to, changed: false };
  return edited(text, a) ? "changed" : text.includes(a.quote) ? "twice" : "gone";
}

// ---------------------------------------------------------------- the note as it is read

const LEAD = /^\s*(?:(?:>|[-*+]|\d+[.)]|#{1,6})\s+|\[[ xX]\]\s+)*/;
/** One line of Markdown as Preview shows it, near enough to look its words up there. */
export const plain = (line: string): string => line.replace(LEAD, "")
  .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1").replace(/\[\[([^\]|\n]+\|)?([^\]\n]+)\]\]/g, "$2")
  .replace(/(\*\*|__|~~|`)(.+?)\1/g, "$2").replace(/(^|[^\w*])[*_](\S(?:.*?\S)?)[*_](?![\w*])/g, "$1$2")
  .replace(/\*\*|~~|`/g, "").trim();

/**
 * The passage in Preview's own words (`page`), a stretch for each line of it. A line that stands there more than once is left
 * unmarked unless Preview has it as often as the note does, so it is known which one is meant.
 */
export function onPage(page: string, text: string, at: Pick<Place, "from" | "to">): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  let from = at.from;
  for (const line of text.slice(at.from, at.to).split("\n")) {
    const words = plain(line), start = from;
    from += line.length + 1;
    if (!words) continue;
    const there = every(page, words, 200), here = there.length > 1 ? every(text, words, 200) : [];
    const spot = there.length === 1 ? there[0] : there.length === here.length ? there[here.findIndex((i) => i >= start && i < start + line.length)] : undefined;
    if (spot !== undefined) out.push({ from: spot, to: spot + words.length });
  }
  return out;
}
