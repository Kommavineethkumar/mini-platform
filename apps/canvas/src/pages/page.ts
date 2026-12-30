// Real web pages on a board (Labs `labsPages`; docs/design/canvas-pages.md): what a page's card stores, where it stands on the screen,
// which one the person is at, and how the board goes to one. Pure: useBoardPages.tsx opens the pages, shots.ts keeps their pictures.
//
// A page is an ordinary rectangle with one more field, `page` (model.ts). Its address is the shape's `source` (shapeSource.ts), cleaned
// as every address on a board is, and its text the title and the site: a build that does not know the field draws a box with those
// words and still opens the address. Nothing about how the page looked, where it was scrolled to or who was signed in is on the board.
import type { CopiedShapes } from "../boardClipboard";
import { between } from "../fractional";
import { linkSource, linkText, siteOf, type Link } from "../linkCards";
import { isBox, type BoxShape, type Rect, type Shape, type ShapeId } from "../model";
import { sourceOf } from "../shapeSource";
import type { Viewport } from "../tools";

export interface BoardPage { url: string; title: string; site: string; /** How wide the page is laid out, in its own pixels, whatever size its card has. */ wide: number }

/** A new card: half of a page as wide as most are made for. */
export const PAGE_CARD = { w: 640, h: 400, apart: 40, /** Room for its name above it. */ over: 56 } as const;
export const PAGE_WIDE = 1280;

const read = new WeakMap<object, BoardPage | null>();
/** The page a shape is, or null. A field that does not read is no page, and the rest of the shape stands. */
export function pageOf(s: Shape | undefined): BoardPage | null {
  if (!isBox(s) || s.page === undefined) return null;
  const known = read.get(s);
  if (known !== undefined) return known;
  const p = s.page as { v?: unknown; wide?: unknown } | null, from = sourceOf(s, true);
  const ok = !!p && typeof p === "object" && p.v === 1 && s.kind === "rect" && from?.kind === "page";
  const wide = ok && typeof p.wide === "number" && p.wide >= 320 && p.wide <= 2560 ? Math.round(p.wide) : PAGE_WIDE;
  const out = ok && from.kind === "page" ? { url: from.url, title: from.title ?? siteOf(from.url), site: siteOf(from.url), wide } : null;
  read.set(s, out);
  return out;
}

export const pageShape = (l: Link, at: { x: number; y: number }, parent: { id: string; pos: string }, size: { w: number; h: number } = PAGE_CARD): BoxShape | null => {
  const source = linkSource(l);
  return source ? { kind: "rect", parent: parent as BoxShape["parent"], x: at.x, y: at.y, w: size.w, h: size.h, rot: 0, fill: "neutral", stroke: "none", text: linkText(l.url, source.title), source, page: { v: 1 } } : null;
};

/** The board is seen whole at its smallest zoom, a tenth, in a window of a usual size: many pages come in with smaller cards, so that they fit. */
export const smaller = (w: number, h: number, /** What is as tall however small the cards are. */ kept = 0): number => Math.max(.35, Math.min(1, 8600 / Math.max(1, w), Math.max(1, 5600 - kept) / Math.max(1, h)));

/** How many come in at once. */
export const PAGES_MAX = 300;
const COLUMNS = 4;
/** A page per link, in rows of up to four, as shapes a paste puts down (boardClipboard.ts `pasteOps`). */
export function pageCards(links: readonly Link[]): CopiedShapes {
  const doc = new Map<ShapeId, Shape>(), top: ShapeId[] = [], cols = links.length <= COLUMNS ? Math.min(links.length, 2) : Math.max(COLUMNS, Math.ceil(Math.sqrt(links.length)));
  const dx = PAGE_CARD.w + PAGE_CARD.apart, dy = PAGE_CARD.h + PAGE_CARD.over, by = smaller(cols * dx, Math.ceil(links.length / Math.max(1, cols)) * dy), size = { w: Math.round(PAGE_CARD.w * by), h: Math.round(PAGE_CARD.h * by) };
  let pos: string | null = null;
  for (const l of links) {
    const i = top.length, id: ShapeId = `c:${i + 1}`;
    pos = between(pos, null);
    const s = pageShape(l, { x: Math.round((i % cols) * dx * by), y: Math.round(Math.floor(i / cols) * dy * by) }, { id: "root", pos }, size);
    if (s) { doc.set(id, s); top.push(id); }
  }
  return { doc, top };
}
export const pagesWords = (n: number): string => (n === 1 ? "1 page is on the board." : `${n} pages are on the board.`);

// ------------------------------------------------------------------ on the screen

/** The board as it is seen: its size in screen pixels. */
export interface Stage { w: number; h: number }
/** Room a working page keeps to the edges of the view. Above it stands its bar. */
export const EDGE = { top: 44, side: 4, bottom: 4 } as const;
/** Under this on the screen a page is a picture: nobody reads it there. */
const LEAST = 360;

export const onScreen = (b: Rect, v: Viewport): Rect => ({ x: (b.x - v.x) * v.zoom, y: (b.y - v.y) * v.zoom, w: b.w * v.zoom, h: b.h * v.zoom });
export const big = (on: Rect, stage: Stage): boolean => on.w >= Math.max(LEAST, Math.min(stage.w * 0.42, 560));
export const wholly = (on: Rect, stage: Stage): boolean => on.x > EDGE.side - 1 && on.y > EDGE.top - 1 && on.x + on.w < stage.w - EDGE.side + 1 && on.y + on.h < stage.h - EDGE.bottom + 1;

export interface Near { id: ShapeId; on: Rect; /** All of it is in the view, so it can be the working page. */ whole: boolean }
/** The page the person is at: large enough to read, and the nearest to the middle of the view of those that are at least half in it. */
export function nearPage(cards: Iterable<{ id: ShapeId; box: Rect }>, v: Viewport, stage: Stage): Near | null {
  let best: Near | null = null, least = Infinity;
  for (const { id, box } of cards) {
    const on = onScreen(box, v);
    if (!big(on, stage)) continue;
    const seenW = Math.min(on.x + on.w, stage.w) - Math.max(on.x, 0), seenH = Math.min(on.y + on.h, stage.h) - Math.max(on.y, 0);
    if (seenW <= 0 || seenH <= 0 || seenW * seenH < Math.min(on.w * on.h, stage.w * stage.h) * 0.5) continue;
    const far = Math.hypot(on.x + on.w / 2 - stage.w / 2, on.y + on.h / 2 - stage.h / 2);
    if (far < least) { least = far; best = { id, on, whole: wholly(on, stage) }; }
  }
  return best;
}

/** The view that has this page as large as it can work: all of it in sight under its bar, and never larger than the page is made for. */
export function viewAt(box: Rect, wide: number, stage: Stage): Viewport {
  const side = 16, zoom = Math.max(0.1, Math.min((stage.w - side * 2) / box.w, (stage.h - EDGE.top - side) / box.h, Math.max(1, wide / box.w)));
  return { zoom, x: box.x + box.w / 2 - stage.w / 2 / zoom, y: box.y + box.h / 2 - (EDGE.top + (stage.h - EDGE.top - side) / 2) / zoom };
}
/** Where a step back goes when the person came to the page by themselves: far enough that its neighbours are in sight. */
export function viewOut(box: Rect, stage: Stage): Viewport {
  const zoom = Math.max(0.1, (stage.w * 0.3) / box.w);
  return { zoom, x: box.x + box.w / 2 - stage.w / 2 / zoom, y: box.y + box.h / 2 - stage.h / 2 / zoom };
}

/** The pages in the same row as this one, left to right: what stands at the same height, in the same frame. */
export function rowOf(id: ShapeId, cards: ReadonlyMap<ShapeId, { box: Rect; parent: string }>): ShapeId[] {
  const at = cards.get(id);
  if (!at) return [];
  const mid = (r: Rect) => r.y + r.h / 2;
  return [...cards].filter(([, c]) => c.parent === at.parent && Math.abs(mid(c.box) - mid(at.box)) < Math.min(c.box.h, at.box.h) / 2).sort((a, b) => a[1].box.x - b[1].box.x).map(([k]) => k);
}

/** What an address reads as in the bar: no scheme, no "www.", and no trailing slash. */
export function addressWords(url: string): string {
  try { const u = new URL(url), path = decodeURI(u.pathname).replace(/\/$/, ""); return `${siteOf(url)}${path}${u.search}`; } catch { return url; }
}
