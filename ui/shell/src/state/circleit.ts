// Circle it (Labs: labs.circleit; docs/design/mini-vision/mobile.html#ink-commands), the pure part. With a pen, a stroke
// over the panes is read as one of four commands on the structure under it, never as a drawing:
//   loop      a closed stroke around a block: pick it (a paragraph or list item in Notes)
//   strike    a flat stroke through a block, staying in its pane: offer to cut it
//   arrow     a stroke that starts in one pane and ends in another, however flat or short: offer to plug the block it
//             starts on into that pane, as a patch cable (labs.cables)
//   scribble  a stroke that turns back on itself at least three times across the seam between two panes: offer to unplug
//             the cable there
// Anything else is not read, and nothing happens. The reading is small, deterministic and on this device: it first asks
// where the stroke starts and ends (which pane, whether it crosses a seam) and only then looks at its shape.
import type { Cable } from "./cables";

export type Pt = { x: number; y: number };
/** A pane on screen, in the window's coordinates: its layout item and app. */
export interface PaneBox { item: string; app: string; x: number; y: number; w: number; h: number }

export type Reading =
  | { kind: "loop"; pane: PaneBox; at: Pt }
  | { kind: "strike"; pane: PaneBox; at: Pt }
  | { kind: "arrow"; from: PaneBox; to: PaneBox; at: Pt }
  | { kind: "scribble"; a: PaneBox; b: PaneBox };

/** Shorter than this (CSS px, along the stroke) is a tap or a slip: not read. */
export const MIN_LENGTH = 30;
/** A loop's ends meet within this, or within a third of its smaller side, whichever is larger. */
export const LOOP_GAP = 26;
/** A strike is at most this tall, or a fifth of its width, whichever is larger… */
export const STRIKE_TALL = 18;
/** …and at least this wide. */
export const STRIKE_WIDE = 44;
/** A loop goes this far around its middle (radians): most of a turn, so a line out and back is not a loop. */
export const LOOP_TURN = 1.6 * Math.PI;
/** …and encloses at least this share of its box (an ellipse holds about 0.79), so a line drawn out and back is not one. */
export const LOOP_FILL = 0.4;
/** A scribble turns back at least this many times across the seam. */
export const SCRIBBLE_TURNS = 3;
/** A move shorter than this along the axis is not counted as a turn (pen jitter). */
const TURN_STEP = 3;

const inBox = (p: Pt, b: PaneBox) => p.x >= b.x && p.x < b.x + b.w && p.y >= b.y && p.y < b.y + b.h;

/** The pane under `p`, or null in a gap, on the bars or off the panes. */
export function paneAt(panes: readonly PaneBox[], p: Pt): PaneBox | null {
  return panes.find((b) => inBox(p, b)) ?? null;
}

/** Times the stroke turns back along one axis (x or y), ignoring jitter. */
export function turns(pts: readonly Pt[], axis: "x" | "y"): number {
  let n = 0, dir = 0, anchor = pts[0]?.[axis] ?? 0;
  for (const p of pts) {
    const d = p[axis] - anchor;
    if (Math.abs(d) < TURN_STEP) continue;
    const s = d > 0 ? 1 : -1;
    if (dir && s !== dir) n++;
    dir = s; anchor = p[axis];
  }
  return n;
}

/** How far the stroke goes around `c`, in radians (signed: clockwise or not). */
export function winding(pts: readonly Pt[], c: Pt): number {
  let sum = 0, prev: number | null = null;
  for (const p of pts) {
    if (Math.hypot(p.x - c.x, p.y - c.y) < 2) continue;
    const a = Math.atan2(p.y - c.y, p.x - c.x);
    if (prev !== null) { let d = a - prev; if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI; sum += d; }
    prev = a;
  }
  return sum;
}

/** The area the stroke encloses once its ends are joined (the shoelace formula), whichever way it goes round. */
export function enclosed(pts: readonly Pt[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    if (a && b) sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

/** The panes the stroke passes through, in order, each once per visit. */
export function panesVisited(pts: readonly Pt[], panes: readonly PaneBox[]): PaneBox[] {
  const out: PaneBox[] = [];
  for (const p of pts) {
    const b = paneAt(panes, p);
    if (b && out[out.length - 1]?.item !== b.item) out.push(b);
  }
  return out;
}

/** Whether `a` and `b` sit side by side (the seam between them runs up and down), rather than one above the other. */
const sideBySide = (a: PaneBox, b: PaneBox) => Math.abs(a.x + a.w / 2 - (b.x + b.w / 2)) >= Math.abs(a.y + a.h / 2 - (b.y + b.h / 2));

/** Read a stroke (window coordinates) over `panes`. Null when it is not one of the four. */
export function readStroke(pts: readonly Pt[], panes: readonly PaneBox[]): Reading | null {
  if (pts.length < 2) return null;
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (a && b) len += Math.hypot(b.x - a.x, b.y - a.y);
  }
  if (len < MIN_LENGTH) return null;
  const first = pts[0], last = pts[pts.length - 1];
  if (!first || !last) return null;
  // Where first: the pane it starts in, the pane it ends in, the panes it crosses.
  const from = paneAt(panes, first), to = paneAt(panes, last);
  if (!from) return null;
  const seen = panesVisited(pts, panes);
  const other = seen.find((b) => b.item !== from.item);
  if (other) {
    const axis = sideBySide(from, other) ? "x" : "y";
    if (turns(pts, axis) >= SCRIBBLE_TURNS) return { kind: "scribble", a: from, b: other };
  }
  if (to && to.item !== from.item) return { kind: "arrow", from, to, at: { x: first.x, y: first.y } };
  if (!to) return null;
  // Then the shape, for a stroke that stays in one pane (or comes back to it).
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  const w = x1 - x0, h = y1 - y0, at = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  // How near the second half of the stroke comes back to where it began: a loop that goes a little past its start still closes.
  let gap = Infinity;
  for (let i = Math.floor(pts.length / 2); i < pts.length; i++) { const p = pts[i]; if (p) gap = Math.min(gap, Math.hypot(p.x - first.x, p.y - first.y)); }
  // A loop goes round about once: it turns back two or three times each way, where a scribble turns back again and again.
  const roundOnce = turns(pts, "x") <= 3 && turns(pts, "y") <= 3;
  if (w >= 24 && h >= 16 && roundOnce && gap <= Math.max(LOOP_GAP, Math.min(w, h) / 3) && Math.abs(winding(pts, at)) >= LOOP_TURN && enclosed(pts) >= LOOP_FILL * w * h) return { kind: "loop", pane: from, at };
  if (h <= Math.max(STRIKE_TALL, w / 5) && w >= STRIKE_WIDE && turns(pts, "x") <= 1 && !other) return { kind: "strike", pane: from, at };
  return null;
}

/** The cables that run between panes `a` and `b`, either way. */
export function cablesAcross(list: readonly Cable[], a: string, b: string): Cable[] {
  return list.filter((c) => (c.from.item === a && c.to.item === b) || (c.from.item === b && c.to.item === a));
}

/** A point from a frame's viewport into the window, given where the frame sits. */
export const toWindow = (frame: { x: number; y: number }, p: readonly [number, number]): Pt => ({ x: frame.x + p[0], y: frame.y + p[1] });

/** A point from the window into a frame's viewport. */
export const toFrame = (frame: { x: number; y: number }, p: Pt): { x: number; y: number } => ({ x: Math.round((p.x - frame.x) * 10) / 10, y: Math.round((p.y - frame.y) * 10) / 10 });

/** Most points kept for one stroke: past this the stroke is thinned to every other point. */
export const MAX_STROKE = 2000;

/** `pts` with `more` added, thinned to stay under MAX_STROKE. */
export function addPoints(pts: readonly Pt[], more: readonly Pt[]): Pt[] {
  const all = [...pts, ...more];
  return all.length <= MAX_STROKE ? all : all.filter((_, i) => i % 2 === 0 || i === all.length - 1);
}

/** The SVG path of a stroke, for the ink trace. */
export function strokePath(pts: readonly Pt[]): string {
  return pts.map((p, i) => `${i ? "L" : "M"}${Math.round(p.x * 10) / 10} ${Math.round(p.y * 10) / 10}`).join(" ");
}

/** The words for a block in a prompt: “Line 14: review the…” in curly quotes. */
export const quoted = (label: string) => `“${label}”`;
