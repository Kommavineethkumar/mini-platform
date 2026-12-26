// The shape the menu bar window has while it comes out of Mini's icon (unfold.tsx), as numbers, so it is tested without a screen.
// It is one rounded box from the first frame to the last, always with the window's own corner radius: at the start as small as its
// corners allow, which is a drop. Its four edges go to the window's edges on a course of their own. Every part of it (corners, edges,
// middle) is put in place by a transform worked out here, sixty times a second, so the outline is never stretched, cut or drawn twice.

/** The window, the icon's place along its edge, and where Mini's face belongs in it; in px. `below`: the icon is under the window. */
export interface UnfoldGeo { w: number; h: number; x: number; below: boolean; r: number; face: { x: number; y: number; size: number } | null }
export interface Box { l: number; t: number; r: number; b: number }

/** The motion in ms at its normal length; everything below is a part of it. */
export const LENGTH = 560;
/** From here on the shape is the window, to the pixel, and what is under it may show. */
export const LANDED = 300;
/** Closing is the same motion backwards, this many times as fast: under a fifth of a second, since the window keeps the keyboard until
 *  it is gone. */
export const FOLD_RATE = 3;
/** How many pictures a second are worked out; between two of them the browser goes in a straight line. */
const RATE = 60;
/** The face as it is drawn, and how much of the drop it fills. */
export const FACE = 64;
const IN_DROP = .74;
/** The parts that are stretched are drawn this long, and lie this far under their neighbours, so no gap shows between two of them. */
export const PART = 100, LAP = 1;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, p: number) => a * (1 - p) + b * p;
/** Gathers way, and comes to rest slowly: 0 to 1 between `from` and `to` ms. */
const glide = (ms: number, from: number, to: number) => 1 - (1 - clamp((ms - from) / (to - from), 0, 1) ** 1.35) ** 3;
/** Up and down again, softly at both ends. */
const wave = (ms: number, from: number, to: number) => (ms > from && ms < to ? Math.sin(Math.PI * (ms - from) / (to - from)) ** 2 : 0);

/** The shape's four edges at `ms`, with the icon above the window. */
export function boxAt(ms: number, { w, h, x, r }: UnfoldGeo): Box {
  const at = clamp(x, r, w - r);
  // The far edge leads, as a drop's does; the sides follow. The near edge comes off the window's for a moment.
  return { l: lerp(at - r, 0, glide(ms, 70, LANDED)), t: 9 * wave(ms, 10, 230), r: lerp(at + r, w, glide(ms, 70, LANDED)), b: lerp(2 * r + 4, h, glide(ms, 30, LANDED - 10)) };
}

/** How large the drop is while it comes out, before its edges set off. */
export const bornAt = (ms: number) => lerp(.2, 1, glide(ms, 0, 90));

/** Mini's face: its middle and its size, which gives a little as it goes and when it lands. */
export function faceAt(ms: number, geo: UnfoldGeo): { x: number; y: number; sx: number; sy: number } {
  const { r, w, h, x } = geo, to = geo.face ?? { x: w / 2, y: h * .36, size: 2 * r };
  const side = glide(ms, 80, 340), size = lerp(2 * r * IN_DROP * bornAt(ms), to.size, glide(ms, 40, 250)) / FACE;
  const give = .13 * wave(ms, 40, 200) - .1 * wave(ms, 270, 380) + .04 * wave(ms, 370, 470);
  return { x: lerp(clamp(x, r, w - r), to.x, side), y: lerp(r + 2, to.y, glide(ms, 40, 320)) + Math.min(26, h * .08) * wave(ms, 40, 330), sx: size * (1 - give), sy: size * (1 + give) };
}

const px = (n: number) => `${Math.round(n * 100) / 100}px`;
const num = (n: number) => String(Math.round(n * 1e5) / 1e5);

export const PARTS = ["mid", "top", "bottom", "left", "right", "tl", "tr", "bl", "br"] as const;
export type Part = typeof PARTS[number];

/** Where each part of the shape goes for a box. The corners only move; an edge gets longer along itself, so its line keeps its width. */
export function partsOf({ l, t, r: right, b }: Box, r: number): Record<Part, string> {
  const at = (x: number, y: number, sx = 1, sy = 1) => `translate(${px(x)}, ${px(y)}) scale(${num(sx)}, ${num(sy)})`;
  const long = Math.max(0, right - l - 2 * r + 2 * LAP) / PART, high = Math.max(0, b - t - 2 * r + 2 * LAP) / PART;
  const x = l + r - LAP, y = t + r - LAP;
  return {
    mid: at(x, y, long, high), top: at(x, t, long), bottom: at(x, b - r, long), left: at(l, y, 1, high), right: at(right - r, y, 1, high),
    tl: at(l, t), tr: at(right - r, t), bl: at(l, b - r), br: at(right - r, b - r),
  };
}

/** The keyframes of every part, of the light in the shape, and of the face, for the whole motion. */
export function unfoldFrames(geo: UnfoldGeo): Record<Part | "drop" | "light" | "face", Keyframe[]> {
  const n = Math.round(LENGTH / 1000 * RATE);
  const out: Record<string, Keyframe[]> = { drop: [], light: [], face: [] };
  for (const p of PARTS) out[p] = [];
  const turn = (y: number) => (geo.below ? geo.h - y : y);
  // The face's place is the window's own; for an icon under the window the whole course is worked out upside down.
  const course: UnfoldGeo = geo.below && geo.face ? { ...geo, face: { ...geo.face, y: geo.h - geo.face.y } } : geo;
  for (let i = 0; i <= n; i++) {
    const offset = i / n, ms = offset * LENGTH;
    const up = boxAt(ms, course), box = geo.below ? { ...up, t: turn(up.b), b: turn(up.t) } : up;
    const parts = partsOf(box, geo.r);
    for (const p of PARTS) out[p]?.push({ offset, transform: parts[p] });
    out.drop?.push({ offset, transform: `scale(${num(bornAt(ms))})` });
    out.light?.push({ offset, transform: `translate(${px(box.l)}, ${px(box.t)}) scale(${num((box.r - box.l) / PART)}, ${num((box.b - box.t) / PART)})` });
    const f = faceAt(ms, course);
    out.face?.push({ offset, transform: `translate(${px(f.x)}, ${px(turn(f.y))}) scale(${num(f.sx)}, ${num(f.sy)})` });
  }
  return out as Record<Part | "drop" | "light" | "face", Keyframe[]>;
}
