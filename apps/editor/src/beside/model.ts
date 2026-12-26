// Write beside the preview (Labs, `labsBeside`): the rules, without a view. Which source line sits at which height of the
// laid-out page, how one side's scroll says where the other goes, where in the source a pressed word is, and a task's tick.

/** A height in the laid-out page that a source line has. `line` may be a fraction: 4.5 is half way down line 4. */
export interface Spot { line: number; y: number }

/** Lines and heights that both only grow, from the blocks as laid out (`top` and `bottom` in page pixels, in source order). */
export function spotsOf(rows: readonly { line: number; end: number; top: number; bottom: number }[], lines: number, height: number): Spot[] {
  const out: Spot[] = [{ line: 1, y: 0 }];
  const add = (line: number, y: number) => {
    const last = out[out.length - 1];
    if (last && (line < last.line || y < last.y)) return;
    if (last && line === last.line && y === last.y) return;
    out.push({ line, y });
  };
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    add(r.line, r.top);
    const next = rows[i + 1];
    // A block that holds the next one (a list, a quote) ends after it, so its end is left to what it holds.
    if (!next || next.line > r.end) add(r.end + 1, r.bottom);
  }
  add(Math.max(lines + 1, out[out.length - 1]?.line ?? 0), Math.max(height, out[out.length - 1]?.y ?? 0));
  return out;
}

/** `spots` read from one measure to the other: between two spots the way is even. */
function across(spots: readonly Spot[], from: "line" | "y", value: number): number {
  const to = from === "line" ? "y" : "line";
  let lo = 0, hi = spots.length - 1;
  const first = spots[lo], last = spots[hi];
  if (!first || !last) return 0;
  if (value <= first[from]) return first[to];
  if (value >= last[from]) return last[to];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((spots[mid]?.[from] ?? 0) <= value) lo = mid; else hi = mid;
  }
  const a = spots[lo], b = spots[hi];
  if (!a || !b) return 0;
  const span = b[from] - a[from];
  return span > 0 ? a[to] + ((value - a[from]) / span) * (b[to] - a[to]) : a[to];
}
export const heightOfLine = (spots: readonly Spot[], line: number): number => across(spots, "line", line);
export const lineAtHeight = (spots: readonly Spot[], y: number): number => across(spots, "y", y);

/** A side that scrolls: how far it is down, how much of it shows, and how tall all of it is. */
export interface Scroller { top: number; view: number; all: number }

/**
 * The height the two sides are lined up at. At the top it is the first line that shows, at the end the last one, and in
 * between it moves down with the scroll, so both sides reach their top and their end together.
 */
export function readingPoint(s: Scroller): { y: number; part: number } {
  const room = s.all - s.view;
  const part = room > 0 ? Math.min(1, Math.max(0, s.top / room)) : 0;
  return { y: s.top + part * s.view, part };
}

/** How far the other side must be scrolled for its height `y` to sit at the same part of its view. */
export function scrollFor(y: number, part: number, other: Pick<Scroller, "view" | "all">): number {
  return Math.min(Math.max(0, other.all - other.view), Math.max(0, y - part * other.view));
}

/** The task line with its box ticked or cleared, or null when it holds no box in the state it was pressed from. */
export function tickLine(text: string, checked: boolean): string | null {
  const m = /^((?:[\s>]|[-*+]\s|\d{1,9}[.)]\s)*)\[([ xX])\](?=\s)/.exec(text);
  if (!m || (m[2] !== " ") === checked) return null;
  const at = (m[1] ?? "").length + 1;
  return `${text.slice(0, at)}${checked ? "x" : " "}${text.slice(at + 1)}`;
}

const WORD = /[\p{L}\p{N}]/u;
/** The word of `text` around `at` and how many times it was there before that, in `ahead` (what comes before `text`) too. */
export function wordAt(text: string, at: number, ahead = ""): { word: string; before: number; into: number } | null {
  let a = Math.min(at, text.length), b = a;
  while (a > 0 && WORD.test(text.charAt(a - 1))) a--;
  while (b < text.length && WORD.test(text.charAt(b))) b++;
  if (a === b) return null;
  const word = text.slice(a, b);
  let before = 0;
  for (const s of [ahead, text.slice(0, a)]) for (let k = s.indexOf(word); k >= 0; k = s.indexOf(word, k + word.length)) before++;
  return { word, before, into: Math.min(at, b) - a };
}

/** Where in the block's `source` the pressed spot is: the same word, counted the same way, or the start of the block's words. */
export function placeInSource(source: string, pressed: { word: string; before: number; into: number } | null): number {
  if (pressed) {
    let k = source.indexOf(pressed.word);
    for (let n = 0; n < pressed.before && k >= 0; n++) {
      const next = source.indexOf(pressed.word, k + pressed.word.length);
      if (next < 0) break;
      k = next;
    }
    if (k >= 0) return k + pressed.into;
  }
  return /^(?:[\s>]|#{1,6}\s|[-*+]\s|\d{1,9}[.)]\s|\[[ xX]\]\s)*/.exec(source)?.[0].length ?? 0;
}

/** The narrowest the editor's column may be for the two sides, and the narrowest either side may get (px). */
export const BESIDE_MIN = 760;
export const SIDE_MIN = 300;
/** One arrow press, in parts of the whole. */
export const STEP = 0.02;

/** The text's part of the width, held so that neither side gets too narrow in a column `width` wide. */
export function heldPart(part: number, width: number): number {
  const least = width > 0 ? Math.min(0.5, SIDE_MIN / width) : 0.3;
  return Math.min(1 - least, Math.max(least, Number.isFinite(part) ? part : 0.5));
}

/** What is kept on this device: whether Both was chosen, and the text's part of the width. */
export interface BesideKept { on: boolean; part: number }
export function readKept(v: unknown): BesideKept {
  const k = (v ?? {}) as { on?: unknown; part?: unknown };
  return { on: k.on === true, part: typeof k.part === "number" && k.part > 0 && k.part < 1 ? k.part : 0.5 };
}
