// The line of an arrow: through its points, straight up or down at each of them, so it bends only between the rows. Canvas draws the
// same line on its own side (apps/canvas/src/codemap/way.ts), where a card that was moved takes its end of the line along.
import type { Arrow, Box, Card, Drawing } from "./model";

/** Where an arrow leaves and arrives: the middle of the side that looks the other's way. */
export function endsOf(a: Arrow, cards: readonly Card[]): { from: [number, number]; to: [number, number]; down: boolean } {
  const none: Box = { x: 0, y: 0, w: 0, h: 0 }, f: Box = cards[a.from] ?? none, t: Box = cards[a.to] ?? none, down = f.y + f.h / 2 <= t.y + t.h / 2;
  return { from: [f.x + f.w / 2, down ? f.y + f.h : f.y], to: [t.x + t.w / 2, down ? t.y : t.y + t.h], down };
}
export function wayOf(points: readonly (readonly [number, number])[]): string {
  let d = "";
  points.forEach(([x, y], i) => {
    const p = points[i - 1];
    if (!p) { d = `M${x} ${y}`; return; }
    const m = (p[1] + y) / 2;
    d += Math.abs(p[0] - x) < 1 ? `L${x} ${y}` : `C${p[0]} ${m} ${x} ${m} ${x} ${y}`;
  });
  return d;
}
export const arrowPath = (a: Arrow, d: Drawing): string => { const e = endsOf(a, d.cards); return wayOf([e.from, ...a.via, e.to]); };
