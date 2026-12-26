// Finds a highlighted passage again in a text that may have changed: by its own words, with a little of what stood around it to tell
// two equal passages apart. Never by position alone. Articles keeps its highlights this way, and the Agent those in its answers, so a
// highlight holds in the same way in both. Imported as `@mini/sdk/passage`. Pure, no DOM.
//
// Two texts are compared as letters: white space, the ends of paragraphs, invisible characters, case and the shape of quotes and accents
// do not count. So a passage is the same one across a bold span, over two paragraphs, and in the copy the page itself sends.

export interface Anchor {
  /** The words as they were marked, a line break between paragraphs. */
  text: string;
  /** The letters just before and just after them. */
  before: string;
  after: string;
  /** How many letters stood before the passage: orders the list, and settles a tie. */
  place: number;
}
/** A text as letters only, with the way back: letter `i` came from `text[from[i]]` up to `text[to[i]]`. */
export interface Letters { text: string; letters: string; from: number[]; to: number[] }
export interface Place { from: number; to: number; /** False: the words are not quite the ones that were marked. */ same: boolean }

const CONTEXT = 40;
/** Fewer letters than this must be there just as they were: a short passage that changed is another passage. */
const LOOSE_FROM = 14;
/** The part of the letters that may differ. */
const LOOSE = 0.3;

const NOTHING = /[\s\ufffc\u00ad\u200b-\u200f\u2060\ufeff]/;
const ALIKE: Record<string, string> = { "\u2018": "'", "\u2019": "'", "\u02bc": "'", "\u201c": '"', "\u201d": '"', "\u201e": '"', "\u2010": "-", "\u2011": "-", "\u2013": "-", "\u2014": "-" };

export function lettersOf(text: string): Letters {
  const out: string[] = [], from: number[] = [], to: number[] = [];
  for (let i = 0; i < text.length;) {
    const code = text.charCodeAt(i), size = code >= 0xd800 && code < 0xdc00 && i + 1 < text.length ? 2 : 1, c = text.slice(i, i + size);
    if (!NOTHING.test(c)) {
      const small = c.toLowerCase(), one = code < 128 ? small : (ALIKE[c] ?? small.normalize("NFD"));
      for (const unit of one.split("")) { out.push(unit); from.push(i); to.push(i + size); }
    }
    i += size;
  }
  return { text, letters: out.join(""), from, to };
}

/** The first letter at or after a place in the text. */
function letterAt(page: Letters, at: number): number {
  let low = 0, high = page.from.length;
  while (low < high) { const mid = (low + high) >> 1; if ((page.from[mid] ?? 0) >= at) high = mid; else low = mid + 1; }
  return low;
}

/** What to keep of the passage from `from` to `to`, at most `max` characters of it. Null when there is no letter in it. */
export function anchorOf(page: Letters, from: number, to: number, max: number): (Anchor & { cut?: true }) | null {
  const a = letterAt(page, from);
  let b = letterAt(page, to);
  if (b <= a) return null;
  let cut = false;
  const words = () => page.text.slice(page.from[a], page.to[b - 1]).split("\ufffc").map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
  if (words().length > max) {
    cut = true;
    b = Math.max(a + 1, letterAt(page, (page.from[a] ?? 0) + max));
    while (b > a + 1 && words().length > max) b--;
    // Not in the middle of a word, where the script has spaces between them.
    const space = page.text.slice(page.from[a], page.to[b - 1]).search(/\s\S*$/);
    if (space > max * 0.8) b = letterAt(page, (page.from[a] ?? 0) + space);
  }
  return { text: words(), before: page.letters.slice(Math.max(0, a - CONTEXT), a), after: page.letters.slice(b, b + CONTEXT), place: a, ...(cut ? { cut: true as const } : {}) };
}

/** How many letters around a place are the ones that were around the passage. */
function around(letters: string, a: number, b: number, mark: Anchor): number {
  let n = 0, m = 0;
  while (n < mark.before.length && a - 1 - n >= 0 && letters[a - 1 - n] === mark.before[mark.before.length - 1 - n]) n++;
  while (m < mark.after.length && letters[b + m] === mark.after[m]) m++;
  return n + m;
}

const back = (page: Letters, a: number, b: number, same: boolean): Place => ({ from: page.from[a] ?? 0, to: page.to[b - 1] ?? 0, same });

/** Where the passage stands in this text. Null when it is not there any more. */
export function locate(page: Letters, mark: Anchor): Place | null {
  const words = lettersOf(mark.text).letters, all = page.letters;
  if (!words) return null;
  let best = -1, most = -1;
  for (let i = all.indexOf(words), n = 0; i >= 0 && n < 5000; i = all.indexOf(words, i + 1), n++) {
    const fit = around(all, i, i + words.length, mark);
    if (fit > most || (fit === most && Math.abs(i - mark.place) < Math.abs(best - mark.place))) { best = i; most = fit; }
  }
  if (best >= 0) return back(page, best, best + words.length, true);
  return words.length < LOOSE_FROM ? null : nearly(page, words, mark);
}

/** The passage with some of its words changed: pieces of it say about where, and there it is compared letter by letter. */
function nearly(page: Letters, words: string, mark: Anchor): Place | null {
  const all = page.letters, size = 5, wide = Math.max(8, Math.ceil(words.length / 3)), step = Math.max(1, Math.floor(words.length / 160));
  const votes = new Map<number, number>();
  let asked = 0;
  for (let i = 0; i + size <= words.length; i += step) {
    const piece = words.slice(i, i + size);
    asked++;
    const seen = new Set<number>();
    for (let at = all.indexOf(piece), n = 0; at >= 0 && n < 60; at = all.indexOf(piece, at + 1), n++) {
      const slot = Math.floor((at - i) / wide);
      for (const s of [slot, slot + 1]) if (!seen.has(s)) { seen.add(s); votes.set(s, (votes.get(s) ?? 0) + 1); }
    }
  }
  const likely = [...votes].filter(([, n]) => n >= asked * 0.2).sort((a, b) => b[1] - a[1]).slice(0, 4);
  let best: { a: number; b: number; wrong: number; fit: number } | null = null;
  for (const [slot] of likely) {
    const start = Math.max(0, (slot - 1) * wide - 8), end = Math.min(all.length, (slot + 1) * wide + words.length + wide);
    const hit = closest(words, all.slice(start, end));
    if (hit.wrong > words.length * LOOSE) continue;
    const a = start + hit.a, b = start + hit.b, fit = around(all, a, b, mark);
    if (!best || hit.wrong < best.wrong || (hit.wrong === best.wrong && fit > best.fit)) best = { a, b, wrong: hit.wrong, fit };
  }
  if (!best || best.b <= best.a) return null;
  const place = back(page, best.a, best.b, false);
  return { ...place, ...wholeWords(page.text, place) };
}

/** The stretch of `text` that is closest to `words`, and by how many letters it differs. */
function closest(words: string, text: string): { a: number; b: number; wrong: number } {
  const w = text.length;
  let cost = new Uint16Array(w + 1), from = new Uint32Array(w + 1), nextCost = new Uint16Array(w + 1), nextFrom = new Uint32Array(w + 1);
  for (let j = 0; j <= w; j++) from[j] = j;
  for (let i = 1; i <= words.length; i++) {
    const c = words.charCodeAt(i - 1);
    nextCost[0] = i; nextFrom[0] = 0;
    for (let j = 1; j <= w; j++) {
      const swap = (cost[j - 1] ?? 0) + (text.charCodeAt(j - 1) === c ? 0 : 1), gone = (cost[j] ?? 0) + 1, more = (nextCost[j - 1] ?? 0) + 1;
      if (swap <= gone && swap <= more) { nextCost[j] = swap; nextFrom[j] = from[j - 1] ?? 0; }
      else if (gone <= more) { nextCost[j] = gone; nextFrom[j] = from[j] ?? 0; }
      else { nextCost[j] = more; nextFrom[j] = nextFrom[j - 1] ?? 0; }
    }
    [cost, nextCost] = [nextCost, cost]; [from, nextFrom] = [nextFrom, from];
  }
  let b = 0;
  for (let j = 1; j <= w; j++) if ((cost[j] ?? 0) < (cost[b] ?? 0)) b = j;
  return { a: from[b] ?? 0, b, wrong: cost[b] ?? words.length };
}

const LETTER = /[\p{L}\p{M}\p{N}]/u;
/** Scripts that put no space between words: there is no end of a word to go to. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** The passage with the words it cuts taken whole: chosen a little short, or changed at its ends since. */
export function wholeWords(text: string, { from, to }: { from: number; to: number }): { from: number; to: number } {
  const inside = (i: number) => { const a = text[i - 1] ?? "", b = text[i] ?? ""; return LETTER.test(a) && LETTER.test(b) && !NO_SPACES.test(a) && !NO_SPACES.test(b); };
  for (let n = 0; n < 24 && from > 0 && inside(from); n++) from--;
  for (let n = 0; n < 24 && to < text.length && inside(to); n++) to++;
  return { from, to };
}
