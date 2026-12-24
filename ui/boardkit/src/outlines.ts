// The line round a named group of parts. It is worked out from where the cards stand, so a moved card is never left outside a line that
// says it is inside. A group whose cards cannot be ringed without another card in the ring gets no line.
import { esc } from "./art";
import type { Measure } from "./card";
import { PAPER } from "./palette";
import type { Point } from "./route";
import type { Rect } from "./types";

/** `at` is where the name stands on the line: its left end, its width, and on which edge. */
export interface Outline extends Rect { name: string; at: { x: number; w: number; low: boolean } }

const SIDE = 13, TOP = 13, BOTTOM = 17, SIZE = 13, WEIGHT = 600, ROUND = 20;
const over = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** Whether a cable passes through `b`. */
const passes = (pts: readonly Point[], b: Rect): boolean => pts.some((q, i) => {
  if (!i) return false;
  const p = pts[i - 1], n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 6));
  return Array.from({ length: n + 1 }, (_, k) => k / n).some((t) => { const x = p[0] + (q[0] - p[0]) * t, y = p[1] + (q[1] - p[1]) * t; return x > b.x - 6 && x < b.x + b.w + 6 && y > b.y - 6 && y < b.y + b.h + 6; });
});

/** `cards` are all that stand in one frame. `lines` are the cables there: the name keeps clear of them where it can. */
export function outlines(cards: readonly { group?: string; box: Rect }[], lines: readonly (readonly Point[])[], measure: Measure): Outline[] {
  const out: Outline[] = [];
  for (const name of new Set(cards.flatMap((c) => c.group || []))) {
    const own = cards.filter((c) => c.group === name).map((c) => c.box), x = Math.min(...own.map((b) => b.x)) - SIDE, y = Math.min(...own.map((b) => b.y)) - TOP;
    const box: Rect = { x, y, w: Math.max(...own.map((b) => b.x + b.w)) + SIDE - x, h: Math.max(...own.map((b) => b.y + b.h)) + BOTTOM - y };
    if (cards.some((c) => c.group !== name && over(box, c.box)) || out.some((o) => over(box, o))) continue;
    const w = Math.min(box.w - 2 * ROUND, measure(name, SIZE, WEIGHT) + 14), left = x + ROUND, right = x + box.w - ROUND - w;
    const spots = [[left, false], [right, false], [left, true], [right, true]].map(([at, low]) => ({ x: at as number, w, low: low as boolean }));
    const at = spots.find((s) => !lines.some((l) => passes(l, { x: s.x, y: (s.low ? y + box.h : y) - 8, w, h: 16 }))) ?? spots[0];
    out.push({ ...box, name, at });
  }
  return out;
}

export function outlineSvg(o: Outline, look: { font: string; dark?: boolean }): string {
  const theme = PAPER[look.dark ? "dark" : "light"], n = (v: number): string => v.toFixed(1), r = ROUND, { x, y, w, h, at } = o, right = x + w, foot = y + h, from = at.x, to = at.x + at.w;
  const line = at.low // once round, from one end of the name to the other
    ? `M${n(from)} ${n(foot)}H${n(x + r)}Q${n(x)} ${n(foot)} ${n(x)} ${n(foot - r)}V${n(y + r)}Q${n(x)} ${n(y)} ${n(x + r)} ${n(y)}H${n(right - r)}Q${n(right)} ${n(y)} ${n(right)} ${n(y + r)}V${n(foot - r)}Q${n(right)} ${n(foot)} ${n(right - r)} ${n(foot)}H${n(to)}`
    : `M${n(to)} ${n(y)}H${n(right - r)}Q${n(right)} ${n(y)} ${n(right)} ${n(y + r)}V${n(foot - r)}Q${n(right)} ${n(foot)} ${n(right - r)} ${n(foot)}H${n(x + r)}Q${n(x)} ${n(foot)} ${n(x)} ${n(foot - r)}V${n(y + r)}Q${n(x)} ${n(y)} ${n(x + r)} ${n(y)}H${n(from)}`;
  return `<path d="${line}" fill="none" stroke="${theme.dash}" stroke-width="2" stroke-linecap="round" stroke-dasharray="5 7"/>`
    + `<text x="${n(at.x + 7)}" y="${n((at.low ? foot : y) + SIZE * 0.35)}" font-family="${esc(look.font)}" font-size="${SIZE}" font-weight="${WEIGHT}" fill="${theme.quiet}">${esc(o.name)}</text>`;
}
