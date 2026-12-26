// Open at the passage: another app (Notes, the Agent, a Canvas card) hands the Reader a PDF, a page and the words that were
// quoted, and the Reader finds those words again so they can be lit. A quote is a hint, not a promise (docs/design/sources.md):
// the PDF may have a new version, so the words are looked for on the page named, then on the pages beside it, then in the rest
// of the PDF from there outward. The text of a long PDF arrives page by page, so the search waits for the pages it needs, stops
// as soon as `live` says no, and gives way to the page between batches. Pure: no DOM, no SDK.
import { locatePassage, squash, squashedText } from "./labs/passage";
import type { PageItems } from "./pdf";

/** Where the words are: the page, the part of them that stands there, and the part that runs on to the next page. */
export interface Placed { page: number; text: string; tail?: { page: number; text: string } }

/** The PDF's text as it arrives. */
export interface SeekPages {
  pages(): number;
  /** The page's text items, or undefined while it has not been read. */
  items(page: number): PageItems | undefined;
  /** Every page that will be read has been. */
  done(): boolean;
  /** Resolves when something above may have changed. */
  changed(): Promise<void>;
  /** The person still waits for this: the same PDF, no newer request, and they have not gone on reading elsewhere. */
  live(): boolean;
}

/** `none`: the words are not in the PDF. `textless`: it has no text to look in. `stopped`: nobody waits for the answer. */
export type Sought = Placed | "none" | "textless" | "stopped";

/** Fewer letters than this say too little to look for anywhere but on the page they were said to be on. */
const MIN_ELSEWHERE = 6;
/** The least of a passage taken as one side of a page break. */
const EDGE = 4;
/** How much of the words must stand on the page they were quoted from, and on one beside it, when some have changed. */
const NEAR_ENOUGH = 0.4, BESIDE_ENOUGH = 0.7;
/** Pages looked through before giving way to the page. */
const BATCH = 25;

/** The largest n in 0..max for which `has` holds, given that it holds for every smaller one. */
function longest(max: number, has: (n: number) => boolean): number {
  let lo = 0, hi = max;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (has(mid)) lo = mid; else hi = mid - 1; }
  return lo;
}

/** The letters of a page, once per page. */
const LETTERS = new WeakMap<PageItems, string>();
function lettersOf(items: PageItems | undefined): string | undefined {
  if (!items) return undefined;
  let s = LETTERS.get(items);
  if (s === undefined) { s = squashedText(items.strs.join(" ")); LETTERS.set(items, s); }
  return s;
}

/** The words as they were written on `page`, or running on from it to the next one. */
export function placeOn(quote: string, page: number, items: (page: number) => PageItems | undefined): Placed | null {
  const q = squash(quote), len = q.s.length, here = lettersOf(items(page));
  if (!len || !here) return null;
  if (here.includes(q.s)) return { page, text: quote };
  const head = longest(len, (n) => here.includes(q.s.slice(0, n)));
  if (head < EDGE) return null;
  const headWords = quote.slice(0, q.end[head - 1]);
  // All but a letter or two at the end (a footnote mark, a cut word).
  if (head >= len * 0.9 && len >= MIN_ELSEWHERE) return { page, text: headWords };
  const next = lettersOf(items(page + 1));
  if (!next) return null;
  const tail = Math.min(len - head, longest(len, (n) => next.includes(q.s.slice(len - n))));
  if (tail < EDGE || head + tail < len * 0.9) return null;
  return { page, text: headWords, tail: { page: page + 1, text: quote.slice(q.start[len - tail]) } };
}

/** Most of the words, some of them changed: at least `least` of their letters are on the page. */
function mostlyOn(quote: string, page: number, items: (page: number) => PageItems | undefined, least: number): Placed | null {
  const on = items(page), len = squashedText(quote).length;
  if (!on || !len) return null;
  const there = locatePassage(on, { text: quote }).text.reduce((n, r) => n + squashedText((on.strs[r.item] ?? "").slice(r.start, r.end)).length, 0);
  return there >= len * least ? { page, text: quote } : null;
}

const breathe = () => new Promise<void>((r) => { setTimeout(r, 0); });

/** Find `quote`, starting at page `near`. */
export async function seekPassage(src: SeekPages, quote: string, near: number): Promise<Sought> {
  const inside = (p: number) => p >= 1 && p <= src.pages();
  /** Wait for these pages' text; false when nobody waits any more. */
  const read = async (...pages: number[]): Promise<boolean> => {
    while (src.live() && !src.done() && pages.some((p) => inside(p) && !src.items(p))) await src.changed();
    return src.live();
  };
  if (!squashedText(quote)) return "none";
  if (!(await read(near))) return "stopped";
  const first = placeOn(quote, near, src.items);
  if (first) return first;
  if (!(await read(near - 1, near + 1, near + 2))) return "stopped";
  for (const p of [near, near + 1, near - 1]) { const at = placeOn(quote, p, src.items); if (at) return at; }
  const changed = mostlyOn(quote, near, src.items, NEAR_ENOUGH) ?? mostlyOn(quote, near + 1, src.items, BESIDE_ENOUGH) ?? mostlyOn(quote, near - 1, src.items, BESIDE_ENOUGH);
  if (changed) return changed;
  let looked = 0;
  if (squashedText(quote).length >= MIN_ELSEWHERE) {
    for (let d = 2; d < src.pages(); d++) {
      for (const p of [near + d, near - d]) {
        if (!inside(p)) continue;
        if (!(await read(p, p + 1))) return "stopped";
        const at = placeOn(quote, p, src.items);
        if (at) return at;
        if (++looked % BATCH === 0) { await breathe(); if (!src.live()) return "stopped"; }
      }
    }
  }
  // "No text" is said only once every page has been read.
  for (;;) {
    for (let p = 1; p <= src.pages(); p++) if (lettersOf(src.items(p))) return "none";
    if (src.done()) return "textless";
    await src.changed();
    if (!src.live()) return "stopped";
  }
}

/** The paragraph of the reading view that holds the words, or the one they start in. Null when none does. */
export function blockWith(blocks: readonly { id: string; text: string }[], text: string): string | null {
  const q = squashedText(text);
  if (!q) return null;
  const all = blocks.map((b) => ({ id: b.id, s: squashedText(b.text) }));
  const whole = all.find((b) => b.s.includes(q));
  if (whole) return whole.id;
  // Words over several paragraphs: the first one whose end, or whole, they begin with.
  const start = q.slice(0, Math.min(14, q.length));
  return (all.find((b) => b.s.includes(start)) ?? all.find((b) => b.s.length >= MIN_ELSEWHERE && q.includes(b.s)))?.id ?? null;
}
