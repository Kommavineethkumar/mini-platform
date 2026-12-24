// Turn words into a task, event or card (Labs: `labsPassOn`): the pen. A loop round a few words, a loose line under each line of
// a longer passage, and a tick when the thing is done, drawn as if by hand. The unevenness comes from the mark's own id, so the
// same mark looks the same each time and two marks never quite match. Pure: boxes in, SVG paths out, in the boxes' own units.
import type { UnitBox } from "../labs/passage";

/** The same numbers for the same words, from 0 up to 1. */
export function rolls(seed: string): () => number {
  let a = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) a = Math.imul(a ^ seed.charCodeAt(i), 0x01000193) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Point = readonly [x: number, y: number];
const n = (v: number): string => String(Math.round(v * 10) / 10);
/** One smooth stroke through the points. */
function stroke(points: readonly Point[]): string {
  const at = (i: number) => points[Math.min(points.length - 1, Math.max(0, i))] as Point;
  let d = `M${n(at(0)[0])} ${n(at(0)[1])}`;
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b, c, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    d += `C${n(b[0] + (c[0] - a[0]) / 6)} ${n(b[1] + (c[1] - a[1]) / 6)} ${n(c[0] - (e[0] - b[0]) / 6)} ${n(c[1] - (e[1] - b[1]) / 6)} ${n(c[0])} ${n(c[1])}`;
  }
  return d;
}
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The loop stays this far off the words, more at their sides than over and under them, where the next lines are. */
export const roomRound = (h: number): { x: number; y: number } => ({ x: clamp(h * 0.4, 4, 9), y: clamp(h * 0.16, 2, 5) });
const POINTS = 18;
/** The pen starts at the upper left, goes round, and runs on past where it began. */
const FROM = -2.55, PAST = 0.6;

export function ring(id: string, box: UnitBox): string {
  const roll = rolls(id), room = roomRound(box.h), shake = clamp(box.h * 0.07, 0.6, 1.8);
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2, rx = box.w / 2 + room.x, ry = box.h / 2 + room.y;
  // Squarer than an oval, so a loop round a whole line stays clear of its first and last words.
  const round = (v: number) => Math.sign(v) * Math.abs(v) ** 0.62;
  return stroke(Array.from({ length: POINTS + 1 }, (_, i) => {
    const t = FROM + ((2 * Math.PI + PAST) * i) / POINTS, out = i === 0 || i >= POINTS - 1 ? shake * 1.6 : 0;
    return [cx + (rx + out) * round(Math.cos(t)) + (roll() - 0.5) * 2 * shake, cy + (ry + out) * round(Math.sin(t)) + (roll() - 0.5) * 2 * shake] as const;
  }));
}

/** A loose line under one line of words, or beside it where a turned page has its lines running up or down (`down`). */
export function under(id: string, line: UnitBox, down?: "left" | "right"): string {
  const roll = rolls(id), long = down ? line.h : line.w, from = (down ? line.y : line.x) - 2 - roll() * 2, to = from + long + 4 + roll() * 3;
  const thick = down ? line.w : line.h, off = clamp(thick * 0.08, 0.5, 2), steps = clamp(Math.round(long / 90), 2, 8);
  const base = down === "left" ? line.x - off : (down ? line.x + line.w : line.y + line.h) + off;
  return stroke(Array.from({ length: steps + 1 }, (_, i) => {
    const along = from + ((to - from) * i) / steps, across = base + (roll() - 0.5) * 2.4;
    return down ? [across, along] as const : [along, across] as const;
  }));
}

/** A tick, its foot at `x, y`. */
export function tick(id: string, x: number, y: number): string {
  const roll = rolls(`${id}/tick`), w = () => (roll() - 0.5) * 1.2;
  return `M${n(x - 3 + w())} ${n(y - 4 + w())}L${n(x)} ${n(y)}L${n(x + 7 + w())} ${n(y - 10 + w())}`;
}

/** The lines a passage is marked under at most: past these it is a page, not a passage. */
const LINES_MAX = 60;

/** Everything drawn for one mark. */
export function penOf(id: string, lines: readonly UnitBox[], o: { done?: boolean; down?: "left" | "right" } = {}): { strokes: string[]; tick?: string } {
  const [first] = lines, last = lines[Math.min(lines.length, LINES_MAX) - 1];
  if (!first || !last) return { strokes: [] };
  const one = lines.length === 1 && !o.down, room = roomRound(first.h);
  return {
    strokes: one ? [ring(id, first)] : lines.slice(0, LINES_MAX).map((l, i) => under(`${id}/${i}`, l, o.down)),
    ...(o.done ? { tick: tick(id, last.x + last.w + (one ? room.x : 4), last.y + last.h + (one ? 1 : 2)) } : {}),
  };
}
