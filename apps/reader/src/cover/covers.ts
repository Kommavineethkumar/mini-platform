// Cover details in a PDF: what is covered, and where its bars lie. A bar reaches a little into the space beside its words, so
// neither the edge of a letter nor its exact width is left to guess from. Pure.
import type { Kind } from "./finders";
import type { Glyph, Rect } from "./glyphs";
import { folded } from "./match";
import { union, type PageWords, type Word } from "./page";

export interface Cover {
  id: string; page: number;
  /** How it came to be covered: a kind that was found, a name covered everywhere, words picked, or a part of the page. */
  how: Kind | "name" | "words" | "area";
  /** What is under it, for the list; empty for a part with no words. */
  text: string;
  rects: Rect[];
}

/** Under the bar: it hides more than a sliver of it. Lines set close together overlap a little without hiding each other. */
export const under = (r: Rect, g: Rect): boolean => Math.min(r.x + r.w, g.x + g.w) - Math.max(r.x, g.x) > Math.min(0.5, g.w * 0.25) && Math.min(r.y + r.h, g.y + g.h) - Math.max(r.y, g.y) > 0.22 * Math.min(g.h, r.h);

/** The bars over these letters, one for each line they stand on. */
export function barsFor(p: PageWords, glyphs: readonly Glyph[]): Rect[] {
  const lines: Glyph[][] = [];
  for (const g of glyphs) { const line = lines.find((l) => l[0]?.angle === g.angle && Math.abs((l[0]?.v ?? 0) - g.v) < 0.5 * g.size && Math.min(...l.map((o) => Math.abs(o.u - g.u - g.along) + Math.abs(o.u + o.along - g.u))) < 40 * g.size); if (line) line.push(g); else lines.push([g]); }
  const own = new Set(glyphs);
  return lines.map((line) => {
    const box = union(line), size = Math.max(...line.map((g) => g.size));
    if (line[0]?.angle !== 0) return { x: box.x - 0.6, y: box.y - 0.6, w: box.w + 1.2, h: box.h + 1.2 };
    let left = 40, right = 40;
    for (const w of p.words) for (const g of w.glyphs) {
      if (own.has(g) || g.y + g.h * 0.7 < box.y || g.y > box.y + box.h * 0.7) continue;
      if (g.x + g.w <= box.x + 0.6) left = Math.min(left, box.x - g.x - g.w); else if (g.x >= box.x + box.w - 0.6) right = Math.min(right, g.x - box.x - box.w);
    }
    // Out to a round length where there is room; never onto the word beside it.
    const most = 0.32 * size, a = Math.max(0, Math.min(most, left * 0.55)), end = box.x + box.w + Math.max(0, Math.min(most, right * 0.55)), x = Math.max(0, box.x - a), round = Math.ceil((end - x) / 6) * 6;
    return { x, y: box.y, w: right > round + x - box.x - box.w + most ? round : end - x, h: box.h };
  });
}

export const onPage = (covers: readonly Cover[], page: number): Rect[] => covers.flatMap((c) => (c.page === page ? c.rects : []));
export const hides = (rects: readonly Rect[], g: Rect): boolean => rects.some((r) => under(r, g));
/** Words that nothing touches: only these may be in the copy's text. One covered letter takes its whole word. */
export const leftOn = (p: PageWords, rects: readonly Rect[]): Word[] => (rects.length ? p.words.filter((w) => !hides(rects, w) && !w.glyphs.some((g) => hides(rects, g))) : p.words);
export const whollyUnder = (rects: readonly Rect[], glyphs: readonly Glyph[]): boolean => glyphs.length > 0 && glyphs.every((g) => hides(rects, g));

/** A part of the page, and bars over what is left of each word it cuts through: half a letter can still be read. */
export const partBars = (p: PageWords, r: Rect): Rect[] => {
  const cut = p.words.filter((w) => hides([r], w) || w.glyphs.some((g) => hides([r], g))).filter((w) => w.x < r.x - 0.1 || w.y < r.y - 0.1 || w.x + w.w > r.x + r.w + 0.1 || w.y + w.h > r.y + r.h + 0.1);
  return cut.length ? [r, ...barsFor(p, cut.flatMap((w) => w.glyphs))] : [r];
};

/** The words under a part of a page, line by line. */
export function wordsUnder(p: PageWords, rects: readonly Rect[]): string[] {
  const lines = new Map<number, string[]>();
  for (const w of p.words) if (hides(rects, w) || w.glyphs.some((g) => hides(rects, g))) { const l = lines.get(w.piece); if (l) l.push(w.text); else lines.set(w.piece, [w.text]); }
  return [...lines.values()].map((l) => l.join(" "));
}

export interface Past { now: Cover[]; back: Cover[][]; next: Cover[][] }
export const START: Past = { now: [], back: [], next: [] };
export const changed = (p: Past, now: Cover[]): Past => ({ now, back: [...p.back.slice(-99), p.now], next: [] });
export const undone = (p: Past): Past => { const was = p.back.at(-1); return was ? { now: was, back: p.back.slice(0, -1), next: [p.now, ...p.next] } : p; };
export const redone = (p: Past): Past => { const [n, ...rest] = p.next; return n ? { now: n, back: [...p.back, p.now], next: rest } : p; };

export interface Group { key: string; text: string; how: Cover["how"]; covers: Cover[] }
/** The same words covered in many places are one row to a person. */
export function groups(covers: readonly Cover[]): Group[] {
  const out = new Map<string, Group>();
  for (const c of covers) { const key = c.how === "area" || !c.text ? c.id : folded(c.text).solid || c.id, g = out.get(key); if (g) g.covers.push(c); else out.set(key, { key, text: c.text, how: c.how, covers: [c] }); }
  for (const g of out.values()) g.covers.sort((a, b) => a.page - b.page || (a.rects[0]?.y ?? 0) - (b.rects[0]?.y ?? 0));
  return [...out.values()];
}
/** "2, 5 and 7", "2 to 6". */
export function pageList(pages: readonly number[]): string {
  const all = [...new Set(pages)].sort((a, b) => a - b), runs: string[] = [];
  for (let i = 0; i < all.length; i++) { let k = i; while (all[k + 1] === (all[k] as number) + 1) k++; if (k - i > 1) { runs.push(`${all[i]} to ${all[k]}`); i = k; } else runs.push(String(all[i])); }
  return runs.length > 1 ? `${runs.slice(0, -1).join(", ")} and ${runs.at(-1)}` : runs[0] ?? "";
}
