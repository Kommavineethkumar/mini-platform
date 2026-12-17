// Pour, the model: the shape a new piece takes as it pours out of the Add pill (and is drunk back in), how near the
// pointer is to the top edge, how far the pill leans toward it, how the arrow keys move through the sheet, and the small
// lists the sheet keeps (Recent, the pocket). Pure and clock-free, so the motion in pour.tsx and its keys are tested here.
//
// The pour is a genie, not a slide. The new piece leaves the pill through a narrow neck and widens as it falls: its far
// edge (the one away from the pill) leads and reaches its place first, its near edge lags and stays narrow, so for most
// of the flight the piece is a bottle that is still being poured. Drinking in plays the same shape backwards, so the
// near edge is pulled into the neck first and the rest follows, stretched.

/** A box on screen, in CSS pixels. */
export interface PourRect { x: number; y: number; w: number; h: number }

/** Anything with a box: a `DOMRect`, a plain `{ left, top, width, height }`, or a `PourRect`. */
export type RectLike = PourRect | { left: number; top: number; width: number; height: number };

export const rectOf = (r: RectLike): PourRect =>
  "w" in r ? { x: r.x, y: r.y, w: r.w, h: r.h } : { x: r.left, y: r.top, w: r.width, h: r.height };

/** The numbers the motion and the sheet share, in one place. */
export const POUR = {
  /** How far below the top edge the pill starts to rise toward the pointer (px). */
  nearZone: 88,
  /** How far from the pill the pointer is felt by its magnet (px), and the most it leans (px). */
  magnetReach: 150,
  magnetMax: 6,
  /** The neck: how wide the stream is where it leaves the pill, as a share of the pill's width. */
  neck: 0.55,
  /** Tiles the sheet shows before "More", and per row. */
  tiles: 6,
  columns: 3,
  /** How many recent choices and pocket pieces the sheet keeps. */
  recent: 3,
  pocket: 6,
  /** Points along each side of the stream's outline: more is smoother, fewer is cheaper. */
  steps: 6,
} as const;

const clamp = (v: number, lo: number, hi: number): number => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (t: number): number => { const k = clamp(t, 0, 1); return k * k * (3 - 2 * k); };
/** Fast at first, gentle at the end. */
const easeOut = (t: number): number => { const k = clamp(t, 0, 1); return 1 - (1 - k) ** 3; };

/**
 * How far along each edge is at progress `p` (0 = in the pill, 1 = landed; a spring may overshoot a little past 1).
 * The far edge leads, the near edge lags: that difference is the whole genie.
 */
export function pourEdges(p: number): { lead: number; lag: number } {
  const k = clamp(p, 0, 1.15);
  const over = Math.max(0, k - 1);
  return { lead: easeOut(Math.min(1, k * 1.4)) + over, lag: Math.min(1, k) ** 2 + over };
}

export interface PourShape {
  /** The outline of the stream, clockwise from the near-left corner, in screen pixels. */
  points: [number, number][];
  /** The box around the outline. */
  box: PourRect;
}

/**
 * The stream at progress `p`, from the pill (`neck`) into the place the piece lands (`body`). It flows downward when the
 * body is below the pill, upward when it is above. At `p` = 1 it is exactly the body's box.
 */
export function pourShape(neck: PourRect, body: PourRect, p: number, steps: number = POUR.steps): PourShape {
  const down = body.y + body.h / 2 >= neck.y + neck.h / 2;
  // Work as if it flows down: flip the y axis for an upward flow, and flip the answer back.
  const fy = (y: number) => (down ? y : -y);
  const mouth = down ? neck.y + neck.h : neck.y;
  const near = down ? body.y : body.y + body.h, far = down ? body.y + body.h : body.y;
  const { lead, lag } = pourEdges(p);
  const neckW = Math.max(2, neck.w * POUR.neck), ncx = neck.x + neck.w / 2, bcx = body.x + body.w / 2;
  // The near edge leaves the mouth last; the far edge falls first. A thin sliver at the start, never a point.
  const nearY = lerp(fy(mouth), fy(near), lag);
  const farY = Math.max(nearY + 2, lerp(fy(mouth) + 2, fy(far), lead));
  const nearW = Math.max(2, lerp(neckW, body.w, Math.min(1, lag) ** 1.3 + Math.max(0, lag - 1)));
  const farW = Math.max(2, lerp(neckW, body.w, lead));
  const nearCx = lerp(ncx, bcx, lag), farCx = lerp(ncx, bcx, lead);
  const n = Math.max(1, Math.round(steps));
  const left: [number, number][] = [], right: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    // The width swells like a bottle below its neck: narrow for the first part of the way, then quickly full.
    const w = lerp(nearW, farW, smooth(t));
    const cx = lerp(nearCx, farCx, t), y = fy(lerp(nearY, farY, t));
    left.push([cx - w / 2, y]);
    right.push([cx + w / 2, y]);
  }
  const points = [...left, ...right.reverse()];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { points, box: { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) } };
}

const pc = (v: number): string => `${Math.round(v * 100) / 100}%`;

/**
 * What to put on an element the size of `body` (placed at the layer's top left, `transform-origin: 0 0`) so it draws the
 * stream at progress `p`: a translate and scale to the stream's box, and a clip-path polygon of its outline. Transform
 * and clip-path only, so a frame never lays anything out. `origin` is where the layer itself sits on screen.
 */
export function pourStyle(neck: PourRect, body: PourRect, p: number, origin: { x: number; y: number } = { x: 0, y: 0 }): { transform: string; clipPath: string } {
  const { points, box } = pourShape(neck, body, p);
  const sx = box.w / Math.max(1, body.w), sy = box.h / Math.max(1, body.h);
  const poly = points.map(([x, y]) => `${pc(((x - box.x) / box.w) * 100)} ${pc(((y - box.y) / box.h) * 100)}`).join(", ");
  const r = (v: number) => Math.round(v * 100) / 100;
  return {
    transform: `translate(${r(box.x - origin.x)}px, ${r(box.y - origin.y)}px) scale(${r(sx * 1000) / 1000}, ${r(sy * 1000) / 1000})`,
    clipPath: `polygon(${poly})`,
  };
}

/** Drinking in is pouring played backwards: at `p` = 0 the piece is where it was, at 1 it is gone into the pill. */
export const drinkStyle = (pill: PourRect, piece: PourRect, p: number, origin?: { x: number; y: number }) => pourStyle(pill, piece, 1 - clamp(p, 0, 1), origin);

/**
 * The streak behind a piece being drunk in: copies a little behind it, fainter each, so the fast move reads as blur
 * without a blur filter. Each is [progress, opacity].
 */
export function streak(p: number, copies = 2, gap = 0.09): [number, number][] {
  const k = clamp(p, 0, 1);
  // Strongest mid-flight, none at rest: a still piece has no blur.
  const speed = Math.sin(Math.PI * k);
  return Array.from({ length: copies }, (_, i) => [clamp(k - gap * (i + 1), 0, 1), Math.round(speed * (0.32 / (i + 1)) * 100) / 100] as [number, number]);
}

// ---------------------------------------------------------------- the pill at rest and awake

/** 0 when the pointer is far below the top edge, 1 at the edge: how awake the pill is. */
export function nearness(pointerY: number, top: number, zone: number = POUR.nearZone): number {
  const d = pointerY - top;
  if (!Number.isFinite(d) || d < 0) return 0;
  return Math.round(clamp(1 - d / zone, 0, 1) * 1000) / 1000;
}

/** How far the pill leans toward the pointer: a few pixels at most, fading to none at the edge of its reach. */
export function magnetLean(pointer: { x: number; y: number }, pill: PourRect, reach: number = POUR.magnetReach, max: number = POUR.magnetMax): { x: number; y: number } {
  const cx = pill.x + pill.w / 2, cy = pill.y + pill.h / 2;
  const dx = pointer.x - cx, dy = pointer.y - cy, d = Math.hypot(dx, dy);
  if (!Number.isFinite(d) || d >= reach || d === 0) return { x: 0, y: 0 };
  // Pulled hardest at middle distance: right on top of the pill it should sit still under the pointer.
  const pull = Math.sin(Math.PI * (d / reach)) * max;
  const r = (v: number) => Math.round(v * 100) / 100;
  return { x: r((dx / d) * pull), y: r((dy / d) * pull * 0.5) };
}

// ---------------------------------------------------------------- the sheet

/** Tiles up to the budget, then the rest behind "More". */
export function splitTiles<T>(tiles: readonly T[], budget: number = POUR.tiles): { shown: T[]; more: T[] } {
  const n = Math.max(0, Math.floor(budget));
  // One left over is not worth a More: show it.
  if (tiles.length <= n + 1) return { shown: [...tiles], more: [] };
  return { shown: tiles.slice(0, n), more: tiles.slice(n) };
}

/** The rows of the sheet as counts: tiles in rows of `columns`, then each other row whole. */
export function sheetRows(tiles: number, others: readonly number[], columns: number = POUR.columns): number[] {
  const rows: number[] = [];
  for (let left = tiles; left > 0; left -= columns) rows.push(Math.min(columns, left));
  for (const n of others) if (n > 0) rows.push(n);
  return rows;
}

export interface GridAt { row: number; col: number }

/**
 * Where an arrow key, Home or End goes in a sheet of `rows` (each a count of items). Left and Right go along, and on past
 * the end of a row into the next; Up and Down go between rows, keeping the column as near as the row allows, and wrap
 * at the top and bottom. Null for any other key.
 */
export function gridMove(rows: readonly number[], at: GridAt, key: string): GridAt | null {
  const live = rows.map((n, i) => [n, i] as const).filter(([n]) => n > 0);
  if (!live.length) return null;
  const flat: GridAt[] = live.flatMap(([n, row]) => Array.from({ length: n }, (_, col) => ({ row, col })));
  const i = Math.max(0, flat.findIndex((g) => g.row === at.row && g.col === at.col));
  const rowIdx = Math.max(0, live.findIndex(([, r]) => r === at.row));
  switch (key) {
    case "ArrowRight": return flat[(i + 1) % flat.length] ?? null;
    case "ArrowLeft": return flat[(i - 1 + flat.length) % flat.length] ?? null;
    case "Home": return flat[0] ?? null;
    case "End": return flat[flat.length - 1] ?? null;
    case "ArrowDown":
    case "ArrowUp": {
      const next = live[(rowIdx + (key === "ArrowDown" ? 1 : -1) + live.length) % live.length];
      if (!next) return null;
      return { row: next[1], col: Math.min(at.col, next[0] - 1) };
    }
    default: return null;
  }
}

/** The recent choices after `id` was chosen: it first, no repeats, no more than `max`. */
export function recentAfter(recent: readonly string[], id: string, max: number = POUR.recent): string[] {
  return [id, ...recent.filter((r) => r !== id)].slice(0, Math.max(0, max));
}

/** One piece kept in the pocket. `data` is the app's own; the kit only shows the label and pours it back. */
export interface PocketItem<T = unknown> {
  id: string;
  /** What it is, in a few words ("Sticky note: Launch plan"). */
  label: string;
  /** A kit icon name for its row. */
  icon?: string;
  data: T;
}

/** The pocket after keeping `item`: newest first, one per id, no more than `max` (the oldest falls out). */
export function keepInPocket<T>(items: readonly PocketItem<T>[], item: PocketItem<T>, max: number = POUR.pocket): PocketItem<T>[] {
  return [item, ...items.filter((i) => i.id !== item.id)].slice(0, Math.max(0, max));
}

/** A label cut to fit a pocket row: one line, about `max` characters, an ellipsis when cut. */
export function pocketLabel(text: string, max = 36): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length <= max ? one : `${one.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

/** The people dots on the pill: up to `max`, and how many more. */
export function presenceDots<P>(peers: readonly P[], max = 3): { dots: P[]; more: number } {
  const n = Math.max(0, Math.floor(max));
  return { dots: peers.slice(0, n), more: Math.max(0, peers.length - n) };
}

/** What the pill is called aloud: "Add", or "Add. 3 people here". */
export function pillName(label: string, people: number): string {
  if (people <= 0) return label;
  return `${label}. ${people} ${people === 1 ? "person" : "people"} here`;
}

// ---------------------------------------------------------------- the Labs switch

/** The app setting each app that offers Pour reads (Canvas, Creative, Builder): Settings › Labs, off by default. */
export const POUR_SETTING = "labsPour";

/** Whether an app's settings turn Pour on: only an explicit `true` does. */
export const pourLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>)[POUR_SETTING] === true;
