// The few words on a cable: a small paper pill, put where it hides no card and no other words, and where it can no other cable's arrow.
import type { Measure } from "./card";
import type { Cable, Point } from "./route";
import type { Rect } from "./types";
import { wrap } from "./wrap";

export interface Label extends Rect { lines: string[] }
/** The letters of a pill, how far its lines are apart, and the room round them. */
export const PILL = { size: 12.5, weight: 600, line: 15, side: 9, top: 4 } as const;
/** Lines this wide fit in the gap between two columns, which is made wider for them. */
export const NARROW = 78;
/** Clear of a card's edge and shadow. */
const AIR = 5;

/** The words in lines of at most `w`, and the pill that holds them. */
export function pillOf(words: string, w: number, measure: Measure): { w: number; h: number; lines: string[] } {
  const wide = (t: string): number => measure(t, PILL.size, PILL.weight), lines = wrap(words, w, wide);
  return { w: Math.max(...lines.map(wide), 8) + 2 * PILL.side, h: lines.length * PILL.line + 2 * PILL.top, lines };
}
const near = (a: Rect, b: Rect, by: number): boolean => a.x < b.x + b.w + by && b.x < a.x + a.w + by && a.y < b.y + b.h + by && b.y < a.y + a.h + by;
/** Points along a cable, eight apart, each with how far it is from the start. */
function walk(pts: readonly Point[]): { x: number; y: number; at: number }[] {
  const out: { x: number; y: number; at: number }[] = [];
  let at = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], length = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(length / 8));
    for (let k = 0; k < n; k++) out.push({ x: ax + ((bx - ax) * k) / n, y: ay + ((by - ay) * k) / n, at: at + (length * k) / n });
    at += length;
  }
  return out;
}

/** The arrow at the end of a cable. */
function tipOf(pts: readonly Point[]): Rect {
  const [x, y] = pts[pts.length - 1] ?? [0, 0], [fx, fy] = pts[pts.length - 2] ?? [x, y], far = Math.hypot(x - fx, y - fy) || 1, bx = x - ((x - fx) / far) * 18, by = y - ((y - fy) / far) * 18;
  return { x: Math.min(x, bx) - 5, y: Math.min(y, by) - 5, w: Math.abs(x - bx) + 10, h: Math.abs(y - by) + 10 };
}

/** The pill of each cable that has words, by the cable's `i`. One that finds no clear place is left out: its words are still in the text. */
export function labels(cables: readonly Cable[], words: (i: number) => string | undefined, cards: readonly Rect[], measure: Measure): Map<number, Label> {
  const out = new Map<number, Label>(), ways = cables.map((c) => ({ c, on: walk(c.pts) })), tips = cables.map((c) => ({ c, box: tipOf(c.pts) }));
  for (const { c, on } of ways) {
    const text = words(c.i)?.trim();
    if (!text || !on.length) continue;
    const total = on[on.length - 1].at, one = pillOf(text, Number.POSITIVE_INFINITY, measure), pills = [one, pillOf(text, NARROW, measure)].filter((p, i, all) => !i || p.lines.length > all[0].lines.length);
    let best: Label | undefined, low = Number.POSITIVE_INFINITY;
    for (const p of pills) for (const spot of on) {
      if (total > 60 && (spot.at < 14 || spot.at > total - 24)) continue; // the arrow stays in sight
      const box: Label = { ...p, x: spot.x - p.w / 2, y: spot.y - p.h / 2 };
      let sum = Math.abs(spot.at - total / 2) * 0.2 + p.lines.length * 3;
      if (sum >= low || cards.some((b) => near(box, b, AIR)) || [...out.values()].some((b) => near(box, b, 4))) continue;
      for (const t of tips) if (t.c !== c && near(box, t.box, 1)) sum += 150; // better elsewhere, but words are worth more than a clear arrow
      for (const o of ways) if (o.c !== c && o.on.some((q) => near(box, { x: q.x, y: q.y, w: 0, h: 0 }, 4))) sum += 60; // words over two cables could belong to either
      if (sum < low) { low = sum; best = box; }
    }
    if (best) out.set(c.i, { ...best, x: Number(best.x.toFixed(1)), y: Number(best.y.toFixed(1)), w: Number(best.w.toFixed(1)) });
  }
  return out;
}
