// Typeset Reader, pages (Labs, Browser setting `labsTypeset`): the typeset article shown as pages instead of one scroll, one page
// in a narrow pane and a two-page book spread in a wide one. This file is the pure part: how big a page is and how many fit
// side by side, which page a point of the laid-out text falls on, what each key does, and how the reader keeps their place in
// the text (not the page number) when the pane is resized or the text size changes. No DOM; the view is ui/Typeset.tsx, which
// lays the article out in CSS columns, one column a page, and measures where each block landed.

import { CH_EM, GUTTER_EM, MARGIN_EM, MEASURE_CH, MIN_MEASURE_CH, PAGE_PAD, type Scale } from "./typeset";
import type { Block } from "./reader";

/** The fewest characters a line keeps on each page of a spread; narrower than this and the pane shows one page. */
export const SPREAD_MIN_CH = 50;
/** The gap between the two pages of a spread (and between one page and the next, off screen), in px. */
export const SPREAD_GAP = PAGE_PAD * 2;
/** The page bar under the pages ("Page 3 of 11", the arrows and the jump box), in px (`--sp-10` in styles.css). */
export const PAGER_H = 40;
/** The fewest lines a page holds, however short the pane. */
export const MIN_LINES = 4;

/** Where the pages sit in a pane, all in px. */
export interface PageGeom {
  /** One page (one CSS column) and its height, a whole number of lines so every page ends on the rhythm. */
  pageW: number;
  height: number;
  lines: number;
  /** Pages side by side: 2 for a book spread, 1 otherwise. */
  perView: 1 | 2;
  gap: number;
  /** From one page's left edge to the next: `pageW + gap`. */
  pitch: number;
  /** The width of what is on screen at once: one page, or two and the gap between them. */
  viewW: number;
  /** Whether each page keeps a margin for the notes beside its text (as the scrolling page does in a wide pane). */
  margin: boolean;
}

const chPx = (ch: number, s: Pick<Scale, "base">) => ch * CH_EM * s.base;

/**
 * The pages for a pane `width` by `height` px at this scale. Two pages side by side when each still keeps `SPREAD_MIN_CH`
 * characters a line; one page otherwise. A page is never wider than the measure (and the margin, when it fits), so a very wide
 * pane centres its spread rather than stretching the lines. Null until the pane has been measured.
 */
export function pageGeom(width: number, height: number, s: Pick<Scale, "base" | "unit">): PageGeom | null {
  if (!(width > 0) || !(height > 0)) return null;
  const inner = width - PAGE_PAD * 2;
  const marginW = (MARGIN_EM + GUTTER_EM) * s.base;
  const perView: 1 | 2 = (inner - SPREAD_GAP) / 2 >= chPx(SPREAD_MIN_CH, s) ? 2 : 1;
  const avail = Math.max(1, (inner - (perView - 1) * SPREAD_GAP) / perView);
  const margin = avail >= chPx(MIN_MEASURE_CH, s) + marginW;
  const pageW = Math.floor(Math.min(avail, chPx(MEASURE_CH, s) + (margin ? marginW : 0)));
  const lines = Math.max(MIN_LINES, Math.floor((height - PAGER_H - s.unit * 2) / s.unit));
  const gap = SPREAD_GAP;
  return { pageW, height: Math.round(lines * s.unit * 100) / 100, lines, perView, gap, pitch: pageW + gap, viewW: perView * pageW + (perView - 1) * gap, margin };
}

/** How many pages the laid-out article fills, from its full width (`scrollWidth` of the columns): n pages are n·pitch − gap wide. */
export function pageCount(scrollWidth: number, g: Pick<PageGeom, "pitch" | "gap">): number {
  if (!(scrollWidth > 0) || !(g.pitch > 0)) return 1;
  return Math.max(1, Math.ceil((scrollWidth + g.gap) / g.pitch - 0.01));
}

/** The page a point `x` px from the left edge of the first page falls on (a point in a gap belongs to the page before it). */
export function pageAtX(x: number, g: Pick<PageGeom, "pitch">): number {
  if (!(g.pitch > 0) || !Number.isFinite(x)) return 0;
  return Math.max(0, Math.floor((x + 0.5) / g.pitch));
}

/** The first page of the view that shows `page`: a spread always starts on an even page (0-based), like a book's left page. */
export function viewStart(page: number, perView: number, count = Number.POSITIVE_INFINITY): number {
  const last = Math.max(0, Math.min(count, Number.MAX_SAFE_INTEGER) - 1);
  const p = Math.max(0, Math.min(Number.isFinite(page) ? Math.floor(page) : 0, last));
  return perView > 1 ? p - (p % perView) : p;
}

/** The first page of the last view. */
export const lastView = (count: number, perView: number): number => viewStart(count - 1, perView, count);

/**
 * What a key does to the view that starts at `page`: the new first page, or null when the key isn't one that turns pages.
 * Right, Down, Page Down and Space turn forward; Left, Up, Page Up and Shift+Space turn back; Home and End go to the ends.
 * A spread turns two pages at a time. At either end the view stays where it is.
 */
export function keyTurn(key: string, shift: boolean, page: number, count: number, perView: number): number | null {
  const at = viewStart(page, perView, count);
  switch (key) {
    case "ArrowRight": case "ArrowDown": case "PageDown": return Math.min(lastView(count, perView), at + perView);
    case "ArrowLeft": case "ArrowUp": case "PageUp": return Math.max(0, at - perView);
    case " ": case "Spacebar": return shift ? Math.max(0, at - perView) : Math.min(lastView(count, perView), at + perView);
    case "Home": return 0;
    case "End": return lastView(count, perView);
    default: return null;
  }
}

/** "Page 3 of 11", or "Pages 3–4 of 11" for a spread (the last spread may hold one page). Pages count from 1 for people. */
export function pageLabel(page: number, count: number, perView: number): string {
  const first = viewStart(page, perView, count) + 1;
  const second = Math.min(count, first + perView - 1);
  return second > first ? `Pages ${first}–${second} of ${count}` : `Page ${first} of ${count}`;
}

// Match PDF Reader's Arabic-Indic, Persian, Devanagari and fullwidth page digits.
const PAGE_ZEROES = [0x660, 0x6f0, 0x966, 0xff10];

/** The page someone typed into the jump box (from 1), as the first page of its view; null when it is not a page number. */
export function jumpPage(typed: string, count: number, perView: number): number | null {
  const digits = typed.trim().replace(/[^0-9]/gu, (digit) => {
    const code = digit.codePointAt(0) ?? 0;
    const zero = PAGE_ZEROES.find(base => code >= base && code < base + 10);
    return zero === undefined ? digit : String(code - zero);
  });
  const canonical = digits.replace(/^0+(?=[0-9])/, "");
  const n = Number.parseInt(canonical, 10);
  if (!Number.isFinite(n) || String(n) !== canonical) return null;
  return viewStart(Math.max(1, Math.min(count, n)) - 1, perView, count);
}

/** A piece of a laid-out block: a block can break across pages, and each piece is one column box (`getClientRects`). */
export interface Fragment { block: number; page: number; h: number }

/** Where the reader is in the text: a block, and how far into it (0 to 1, by the height of its pieces) the page starts. */
export interface Anchor { block: number; frac: number }

/**
 * The place in the text at the top of the view that starts at `page`: the first piece of a block on that page, and how much of
 * its block came before it. Null when nothing has been laid out.
 */
export function anchorAt(frags: readonly Fragment[], page: number): Anchor | null {
  const on = frags.find((f) => f.page >= page) ?? frags.at(-1);
  if (!on) return null;
  const mine = frags.filter((f) => f.block === on.block);
  const total = mine.reduce((n, f) => n + f.h, 0);
  const before = mine.filter((f) => f.page < on.page).reduce((n, f) => n + f.h, 0);
  return { block: on.block, frac: total > 0 ? Math.min(1, before / total) : 0 };
}

/**
 * The page that now holds an anchor taken before the layout changed: the piece of its block where that much of the block has
 * been read. A block that is gone (shortened away) leaves the page to the nearest block still there.
 */
export function pageOfAnchor(frags: readonly Fragment[], a: Anchor): number | null {
  const last = frags.at(-1);
  if (!last) return null;
  let mine = frags.filter((f) => f.block === a.block);
  if (!mine.length) mine = [frags.find((f) => f.block > a.block) ?? last];
  const total = mine.reduce((n, f) => n + f.h, 0);
  const want = a.frac * total;
  let seen = 0;
  let page = last.page;
  for (const f of mine) {
    page = f.page;
    if (seen + f.h > want + 0.5) return page;
    seen += f.h;
  }
  return page;
}

/** A match for find in page: a block and where in its text. */
export interface Match { block: number; start: number; end: number }

/** Every place `query` appears in the article's text, in reading order, ignoring case. Code blocks are searched too. */
export function findMatches(blocks: readonly Pick<Block, "text">[], query: string): Match[] {
  const q = query.toLocaleLowerCase();
  if (!q.trim()) return [];
  const out: Match[] = [];
  blocks.forEach((b, block) => {
    const text = b.text.toLocaleLowerCase();
    // Lower-casing can change a string's length (İ); only search text whose offsets it keeps.
    if (text.length !== b.text.length) return;
    for (let at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + q.length)) out.push({ block, start: at, end: at + q.length });
  });
  return out;
}

/**
 * The next match to show: forward from the current one (or back, with `backwards`), wrapping at the ends. A new search starts
 * at the first match on or after `fromBlock` (the place the reader is), so find never throws them back to the start.
 */
export function nextMatch(count: number, current: number, backwards: boolean, fresh: boolean, matches: readonly Match[] = [], fromBlock = 0): number {
  if (count <= 0) return -1;
  if (fresh || current < 0 || current >= count) {
    const i = matches.findIndex((m) => m.block >= fromBlock);
    const first = Math.max(0, i);
    return backwards ? (first - 1 + count) % count : first;
  }
  return backwards ? (current - 1 + count) % count : (current + 1) % count;
}
