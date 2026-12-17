// Small motions on the live board that confirm what just happened: the view easing to where a zoom button or key
// sends it, a shape just placed settling in, a selection outline fading in instead of popping, a shape taken off the
// board fading away, a snap guide fading once the drag lets go, shapes gliding to where Align, Distribute or Tidy put
// them, a freshly drawn connector growing from its start to its end, a shape being drawn easing to a square (or a line
// to 45 degrees) as Shift is held, and its size fading once it is let go; a resize handle growing under the pointer,
// and the box around several selected shapes moving to its new place when the selection changes. All of it is
// pure arithmetic over elapsed time, so the draw loop and the viewport stay in charge of when frames are asked for,
// and pictures and exports never see any of it.
import type { Rect } from "./model";
import type { Viewport } from "./tools";

/** How long the view takes to ease to a zoom button's, a zoom key's or Zoom to fit's destination. */
export const ZOOM_EASE_MS = 220;
/** How long the view takes to glide from one slide to the next while presenting. */
export const SLIDE_EASE_MS = 320;
/** How long a shape just placed takes to settle in. */
export const ARRIVE_MS = 140;
/** How long a selection outline and its handles take to fade in. */
export const SELECT_FADE_MS = 120;
/** A placed shape starts this much smaller and grows to its size. */
export const ARRIVE_FROM_SCALE = 0.9;

const unit = (t: number): number => (Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 1);

/** Fast at first and gentle at the end: 0 at 0, 1 at 1, never outside 0..1. */
export const easeOutCubic = (t: number): number => { const u = 1 - unit(t); return 1 - u * u * u; };

/** Gentle at both ends: 0 at 0, 1 at 1, never outside 0..1. The slide glide uses it. */
export const easeInOutCubic = (t: number): number => {
  const k = unit(t);
  return k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
};

/**
 * The viewport `t` (0..1, already eased) of the way from `from` to `to` in a `w` by `h` stage. The zoom moves by equal
 * ratios, so zooming in and out feel alike, and the world point in the middle of the stage moves in a straight line, so
 * a zoom about the middle keeps that point still the whole way.
 */
export function tweenViewport(from: Viewport, to: Viewport, t: number, w: number, h: number): Viewport {
  const k = unit(t);
  if (k >= 1) return to;
  if (k <= 0) return from;
  const zoom = from.zoom * (to.zoom / from.zoom) ** k;
  const fx = from.x + w / 2 / from.zoom, fy = from.y + h / 2 / from.zoom;
  const tx = to.x + w / 2 / to.zoom, ty = to.y + h / 2 / to.zoom;
  const cx = fx + (tx - fx) * k, cy = fy + (ty - fy) * k;
  return { zoom, x: cx - w / 2 / zoom, y: cy - h / 2 / zoom };
}

/** Whether two viewports are the same picture, give or take less than a pixel. */
export function sameView(a: Viewport, b: Viewport): boolean {
  return Math.abs(a.zoom - b.zoom) < 1e-6 && Math.abs((a.x - b.x) * b.zoom) < 0.5 && Math.abs((a.y - b.y) * b.zoom) < 0.5;
}

/** How a shape placed `elapsed` ms ago is drawn: a little smaller and fainter at first; null once it has settled. */
export function arrival(elapsed: number): { scale: number; alpha: number } | null {
  if (!(elapsed < ARRIVE_MS)) return null;
  const e = easeOutCubic(Math.max(0, elapsed) / ARRIVE_MS);
  return { scale: ARRIVE_FROM_SCALE + (1 - ARRIVE_FROM_SCALE) * e, alpha: e };
}

/** How opaque a selection outline shown `elapsed` ms ago is; null once it is fully shown. */
export function selectionFade(elapsed: number): number | null {
  if (!(elapsed < SELECT_FADE_MS)) return null;
  return easeOutCubic(Math.max(0, elapsed) / SELECT_FADE_MS);
}

/** How long a shape taken off the board takes to fade and shrink away. */
export const LEAVE_MS = 120;
/** A shape taken off the board shrinks to this much of its size as it fades. */
export const LEAVE_TO_SCALE = 0.92;
/** How long a snap guide takes to fade once the drag that showed it lets go. */
export const GUIDE_FADE_MS = 150;

/** How a shape taken off the board `elapsed` ms ago is drawn: shrinking a little and fading; null once it has gone. */
export function leaving(elapsed: number): { scale: number; alpha: number } | null {
  if (!(elapsed < LEAVE_MS)) return null;
  const e = easeOutCubic(Math.max(0, elapsed) / LEAVE_MS);
  return { scale: 1 - (1 - LEAVE_TO_SCALE) * e, alpha: 1 - e };
}

/** How opaque a snap guide let go of `elapsed` ms ago is; null once it has faded out. */
export function guideFade(elapsed: number): number | null {
  if (!(elapsed < GUIDE_FADE_MS)) return null;
  return 1 - easeOutCubic(Math.max(0, elapsed) / GUIDE_FADE_MS);
}

/** How long shapes take to glide to where Align, Distribute or Tidy put them. */
export const GLIDE_MS = 200;
/** How long a freshly drawn connector takes to grow from its start to its end. */
export const GROW_MS = 160;

/**
 * How far from its new place a shape that Align, Distribute or Tidy moved is drawn `elapsed` ms after the move, when it
 * was `dx`, `dy` away from it: all of the way at first, none at the end; null once it has arrived.
 */
export function glideOffset(elapsed: number, dx: number, dy: number): { dx: number; dy: number } | null {
  if (!(elapsed < GLIDE_MS)) return null;
  const left = 1 - easeOutCubic(Math.max(0, elapsed) / GLIDE_MS);
  return { dx: dx * left, dy: dy * left };
}

/** How much of a freshly drawn connector shows `elapsed` ms after it was drawn, 0..1; null once it shows in full. */
export function growth(elapsed: number): number | null {
  if (!(elapsed < GROW_MS)) return null;
  return easeOutCubic(Math.max(0, elapsed) / GROW_MS);
}

/** The first `part` (0..1) of a line through `points`, measured along its length: always at least its first point. */
export function partLine(points: readonly { x: number; y: number }[], part: number): { x: number; y: number }[] {
  const k = unit(part), first = points[0];
  if (!first) return [];
  if (k >= 1) return points.slice();
  let total = 0, prev = first;
  for (let i = 1; i < points.length; i++) {
    const next = points[i];
    if (!next) continue;
    total += Math.hypot(next.x - prev.x, next.y - prev.y);
    prev = next;
  }
  let left = total * k;
  const out = [first];
  prev = first;
  for (let i = 1; i < points.length; i++) {
    const a = prev, b = points[i];
    if (!b) continue;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len >= left) {
      const f = len > 0 ? left / len : 0;
      if (f > 0) out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
      return out;
    }
    out.push(b);
    prev = b;
    left -= len;
  }
  return out;
}

/** How long a shape being drawn takes to ease to a square (or a line to an eighth of a turn) as Shift goes down or up. */
export const CONSTRAIN_MS = 100;
/** How long the size shown beside a shape being drawn takes to fade once the drag lets go. */
export const READOUT_FADE_MS = 120;

/**
 * How far along (0..1) a shape being drawn is drawn from as dragged to held square, `elapsed` ms after Shift went down
 * (`to` 1) or up (`to` 0), when it was `from` of the way then; null once it is there.
 */
export function constrainEase(from: number, to: number, elapsed: number): number | null {
  return easeBetween(from, to, elapsed, CONSTRAIN_MS);
}

/** `from` eased towards `to` over `ms`, `elapsed` ms in; null once it is there (or when there is nowhere to go). */
function easeBetween(from: number, to: number, elapsed: number, ms: number): number | null {
  if (!(elapsed < ms) || from === to) return null;
  return from + (to - from) * easeOutCubic(Math.max(0, elapsed) / ms);
}

/** How opaque the size of a shape let go of `elapsed` ms ago is; null once it has faded out. */
export function readoutFade(elapsed: number): number | null {
  if (!(elapsed < READOUT_FADE_MS)) return null;
  return 1 - easeOutCubic(Math.max(0, elapsed) / READOUT_FADE_MS);
}

/** The size shown beside a shape being drawn: whole canvas units, wide by tall. */
export const sizeText = (w: number, h: number): string => `${Math.round(Math.abs(w))} \u00d7 ${Math.round(Math.abs(h))}`;

/** The point `k` (0..1) of the way from `a` to `b`. */
export const between = (a: { x: number; y: number }, b: { x: number; y: number }, k: number): { x: number; y: number } =>
  k <= 0 ? a : k >= 1 ? b : { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };

/** How long a resize handle takes to grow as the pointer comes over it, or to shrink back once it leaves. */
export const HANDLE_HOVER_MS = 100;
/** A resize handle under the pointer, or in hand, is drawn this much larger. */
export const HANDLE_HOVER_SCALE = 1.5;
/** While one handle is dragged, the others are drawn this opaque, so the one in hand is clear. */
export const HANDLE_IDLE_ALPHA = 0.4;

/**
 * How large a resize handle is drawn, as a share of its plain size: growing to `HANDLE_HOVER_SCALE` over
 * `HANDLE_HOVER_MS` after the pointer came over it (`over` true), or shrinking back after it left; null once it is there.
 */
export function handleGrow(elapsed: number, over: boolean): number | null {
  if (!(elapsed < HANDLE_HOVER_MS)) return null;
  const e = easeOutCubic(Math.max(0, elapsed) / HANDLE_HOVER_MS), grown = HANDLE_HOVER_SCALE - 1;
  return 1 + grown * (over ? e : 1 - e);
}

/** How long the box around several selected shapes takes to move to its new place when the selection changes. */
export const SELECT_BOX_MS = 120;

/** How far (0..1) the box around a selection has moved from where it was to where it goes, `elapsed` ms after the selection changed; null once it is there. */
export function selectionBoxEase(elapsed: number): number | null {
  if (!(elapsed < SELECT_BOX_MS)) return null;
  return easeOutCubic(Math.max(0, elapsed) / SELECT_BOX_MS);
}

/** The box `k` (0..1) of the way from `a` to `b`. */
export const betweenRects = (a: Rect, b: Rect, k: number): Rect =>
  k <= 0 ? a : k >= 1 ? b : { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, w: a.w + (b.w - a.w) * k, h: a.h + (b.h - a.h) * k };

/** How long a sticky or text box takes to grow to fit what is typed into it. */
export const FIT_MS = 120;

/** The height of a box growing from `from` to `to`, `elapsed` ms after it started; null once it has got there. */
export function fitEase(from: number, to: number, elapsed: number): number | null {
  return easeBetween(from, to, elapsed, FIT_MS);
}

/** How long a shape takes to lift as it is picked up, or to settle back down once it is let go. */
export const LIFT_MS = 150;

/** How far a picked-up shape is lifted (0 resting, 1 in hand), `elapsed` ms after it was picked up (`up`) or let go; null once it is there. */
export function liftEase(elapsed: number, up: boolean): number | null {
  if (!(elapsed < LIFT_MS)) return null;
  const e = easeOutCubic(Math.max(0, elapsed) / LIFT_MS);
  return up ? e : 1 - e;
}

/** The most a sticky in hand leans with the drag, in radians (about 2.5 degrees): paper swinging a little, never a spin. */
export const SWAY_MAX = (2.5 * Math.PI) / 180;
/** How much a sticky leans for each screen pixel per millisecond the hand moves sideways, in radians. */
export const SWAY_PER_SPEED = (1.6 * Math.PI) / 180;
/** How quickly the lean follows the hand, and settles once the hand stops: a time constant in ms. */
export const SWAY_SETTLE_MS = 70;

/**
 * The next lean of a sticky in hand, `dt` ms after the last, for a hand moving sideways at `speed` screen pixels per ms:
 * it leans the way it is pulled, its foot trailing like paper held from above, up to `SWAY_MAX`, and eases there instead of jumping. A hand at rest
 * (speed 0) lets it settle back upright.
 */
export function sway(angle: number, speed: number, dt: number): number {
  const want = Math.max(-SWAY_MAX, Math.min(SWAY_MAX, speed * SWAY_PER_SPEED));
  if (!(dt > 0)) return angle;
  return want + (angle - want) * Math.exp(-dt / SWAY_SETTLE_MS);
}
