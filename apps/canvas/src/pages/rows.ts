// "Lay out pages" (docs/design/canvas-pages.md, "Laid out in rows"): how a person's open tabs, or the pages of a site, become named rows,
// and where the rows and their pages stand. Pure: siteMap.ts reads a site, useLayPages.tsx asks and puts them down.
import type { CopiedShapes } from "../boardClipboard";
import { between } from "../fractional";
import { linkSource, siteOf, type Link } from "../linkCards";
import type { Shape, ShapeId } from "../model";
import { PAGE_CARD, PAGES_MAX, pageShape, smaller } from "./page";

export interface Row { name: string; pages: Link[] }
export const ROWS_MAX = 24, NAME_MAX = 60;
const CONTROL = /[\p{C}\p{Z}]+/gu;
export const rowName = (v: unknown): string => (typeof v === "string" ? [...v.replace(CONTROL, " ").trim()].slice(0, NAME_MAX).join("") : "");

/** Each page once, by its cleaned address: the first row that has it keeps it. Rows left with none go, and no more than fit come in. */
export function tidyRows(rows: readonly Row[], max = PAGES_MAX): { rows: Row[]; /** How many were left out for want of room. */ over: number } {
  const seen = new Set<string>(), all: Row[] = [];
  for (const r of rows) {
    const pages = r.pages.flatMap((p) => { const s = linkSource(p); if (s?.kind !== "page" || seen.has(s.url)) return []; seen.add(s.url); return [{ url: s.url, ...(s.title ? { title: s.title } : {}) }]; });
    if (pages.length) all.push({ name: rowName(r.name) || siteOf((pages[0] as Link).url), pages });
  }
  const head = all.slice(0, ROWS_MAX), tail = all.slice(ROWS_MAX).flatMap((r) => r.pages);
  if (tail.length) head.push({ name: "More pages", pages: tail });
  let room = max, over = 0;
  // Every row keeps its share, so one long row does not push the others off the board.
  const total = head.reduce((n, r) => n + r.pages.length, 0);
  const out = head.map((r) => { const n = total <= max ? r.pages.length : Math.max(1, Math.floor((r.pages.length * max) / total)), pages = r.pages.slice(0, Math.min(n, room)); room -= pages.length; over += r.pages.length - pages.length; return { name: r.name, pages }; });
  return { rows: out.filter((r) => r.pages.length), over };
}

/** What the Browser says of a tab (`browser.tabs.list.v1`), as far as a row needs it. Private tabs are never in that list. */
export interface TabLike { url?: unknown; title?: unknown; group?: unknown; agent?: unknown; snoozedUntil?: unknown; profile?: unknown }
/** Open tabs in rows: one for each group by its name, then one for each site with two or more, then the rest. */
export function tabRows(tabs: readonly TabLike[]): Row[] {
  const groups = new Map<string, Link[]>(), sites = new Map<string, Link[]>();
  for (const t of tabs) {
    if (!t || typeof t.url !== "string" || !/^https?:/i.test(t.url) || t.agent === true || t.snoozedUntil) continue;
    const link: Link = { url: t.url, ...(typeof t.title === "string" && t.title.trim() && !/^https?:\/\//i.test(t.title.trim()) ? { title: t.title } : {}) }, name = rowName(t.group) || rowName(t.profile), into = name ? groups : sites, key = name || siteOf(t.url);
    const had = into.get(key);
    if (had) had.push(link); else into.set(key, [link]);
  }
  const alone = [...sites].filter(([, p]) => p.length === 1).flatMap(([, p]) => p), many = [...sites].filter(([, p]) => p.length > 1).sort((a, b) => b[1].length - a[1].length);
  return [...[...groups].map(([name, pages]) => ({ name, pages })), ...many.map(([name, pages]) => ({ name, pages })), ...(alone.length ? [{ name: groups.size || many.length ? "Other tabs" : "Open tabs", pages: alone }] : [])];
}

const words = (s: string): string => { let t = s; try { t = decodeURIComponent(s); } catch { /* as it is */ } t = t.replace(/\.(html?|php|aspx?)$/i, "").replace(/[-_+]+/g, " ").trim(); return t ? t[0]?.toUpperCase() + t.slice(1) : ""; };
const LANG = /^[a-z]{2}(-[a-z]{2})?$/i;
/** The pages of one site in rows, by the first part of their address: "Docs", "Blog". The way in stands first, with what has no row of its own. */
export function siteRows(home: string, pages: readonly Link[], /** What its first page calls itself. */ name = ""): Row[] {
  let at: URL;
  try { at = new URL(home); } catch { return []; }
  const first: Link[] = [{ url: home, title: rowName(name) || siteOf(home) }], by = new Map<string, Link[]>();
  for (const p of pages) {
    let u: URL;
    try { u = new URL(p.url); } catch { continue; }
    if (u.host.replace(/^www\./, "") !== at.host.replace(/^www\./, "")) continue;
    const parts = u.pathname.split("/").filter(Boolean), i = parts.length > 1 && LANG.test(parts[0] as string) ? 1 : 0, key = parts[i] ?? "";
    // A name for a page nobody gave one: the last part of its address.
    const link: Link = p.title ? p : { url: p.url, ...(words(parts[parts.length - 1] ?? "") ? { title: words(parts[parts.length - 1] as string) } : {}) };
    if (u.href === at.href) continue;
    if (!key) { first.push(link); continue; }
    const had = by.get(key);
    if (had) had.push(link); else by.set(key, [link]);
  }
  const own = ([key, p]: [string, Link[]]) => p.length > 1 && words(key).length > 1, rows = [...by].filter(own).sort((a, b) => b[1].length - a[1].length).map(([key, p]) => ({ name: words(key), pages: p }));
  return [{ name: "Start here", pages: [...first, ...[...by].filter((e) => !own(e)).flatMap(([, p]) => p)] }, ...rows];
}

// ------------------------------------------------------------------ where they stand

/** `BETWEEN` holds a row's name, which is as large on the screen from far away as from near: it is never made smaller. */
export const PAD = 48, BETWEEN = 180;
const DX = PAGE_CARD.w + PAGE_CARD.apart, DY = PAGE_CARD.h + PAGE_CARD.over;
const high = (rows: readonly Row[], cols: number): number => rows.reduce((sum, r) => sum + 2 * PAD + Math.ceil(r.pages.length / cols) * DY, 0);
/** How many pages go side by side: the same for every row, so the whole is about as wide as a screen is to its height. */
export function columnsFor(rows: readonly Row[], ratio = 1.6): number {
  const longest = Math.max(1, ...rows.map((r) => r.pages.length));
  let best = 1, least = Infinity;
  for (let cols = 1; cols <= Math.min(longest, 40); cols++) {
    const far = Math.abs(Math.log((2 * PAD + cols * DX) / (high(rows, cols) + rows.length * BETWEEN) / ratio));
    if (far < least) { least = far; best = cols; }
  }
  return best;
}
/** A frame for each row, named for it, one under the other, with its pages from left to right. */
export function rowShapes(rows: readonly Row[]): CopiedShapes {
  const doc = new Map<ShapeId, Shape>(), top: ShapeId[] = [], cols = columnsFor(rows), by = smaller(2 * PAD + cols * DX, high(rows, cols), rows.length * BETWEEN), of = (v: number) => Math.round(v * by), size = { w: of(PAGE_CARD.w), h: of(PAGE_CARD.h) };
  let y = 0, n = 0, pos: string | null = null;
  for (const r of rows) {
    const id: ShapeId = `c:${++n}`, across = Math.min(cols, r.pages.length), h = 2 * PAD + Math.ceil(r.pages.length / cols) * DY;
    pos = between(pos, null);
    doc.set(id, { kind: "frame", parent: { id: "root", pos }, x: 0, y, w: of(2 * PAD + across * DX - PAGE_CARD.apart), h: of(h), rot: 0, fill: "none", stroke: "none", text: r.name });
    top.push(id);
    let at: string | null = null;
    for (const [i, p] of r.pages.entries()) {
      at = between(at, null);
      const s = pageShape(p, { x: of(PAD + (i % cols) * DX), y: of(PAD + PAGE_CARD.over / 2 + Math.floor(i / cols) * DY) }, { id, pos: at }, size);
      if (s) doc.set(`c:${++n}`, s);
    }
    y += of(h) + BETWEEN;
  }
  return { doc, top };
}
export const rowsWords = (rows: readonly Row[]): string => { const n = rows.reduce((sum, r) => sum + r.pages.length, 0); return `${n === 1 ? "1 page" : `${n} pages`} in ${rows.length === 1 ? "1 row" : `${rows.length} rows`}`; };
