// Laser (Labs, `labsLaser`, off by default): press K on the board and drag, and a bright trail in your colour follows
// the pointer for everyone on the board, fading behind it within a second. It changes nothing, so it works on a board
// you can only read and while a teammate presents. Draw a loop round some shapes and they glow for everyone for a
// moment: "these ones". While K is held the pointer draws by itself, and all of it stays until K is let go (`hold`).
// Nothing is stored: the trail travels in presence (`live.laser`) and is gone when it fades.
import type { CollabPeer } from "@mini/types";

/** The Canvas app's own Labs switch (manifest setting `labsLaser`): only an explicit `true` turns it on. */
export const laserLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsLaser === true;

/** How long a point of the trail stays before it has faded away. */
export const LASER_FADE_MS = 1000;
/** How long shapes ringed by a loop glow for. */
export const RING_MS = 1600;
/** Most recent points one presence update carries: enough to cover a throttled gap, small enough to stay cheap. */
export const LASER_SEND = 16;
/** Most shapes one loop can ring: past this it is the whole board, which says nothing. */
export const RING_MAX = 40;
/** Most points a stroke keeps for finding a loop; older ones are thinned out. */
const STROKE_KEEP = 400;

type Pt = { x: number; y: number };
type Rect = { x: number; y: number; w: number; h: number };

/** What travels in presence: the stroke's number, the index of the first point carried, the latest points (board
 * units, rounded), and, once a stroke closes round shapes, the shapes it ringed. Readers number points themselves by
 * when they arrive, so they need no clock of the writer's: clocks differ between machines. `hold` while K is held: what is
 * drawn stays until an update comes without it. */
export interface LiveLaser { s: number; from: number; pts: [number, number][]; ring?: string[]; hold?: true }

/** A peer's laser, when their presence carries a well-formed one. Points that are not finite numbers end the list. */
export function liveLaser(peer: Pick<CollabPeer, "live">): LiveLaser | null {
  const l = (peer.live as { laser?: unknown } | undefined)?.laser as Partial<LiveLaser> | null | undefined;
  if (!l || typeof l !== "object" || !Number.isInteger(l.s) || !Number.isInteger(l.from) || (l.from as number) < 0 || !Array.isArray(l.pts)) return null;
  const pts: [number, number][] = [];
  for (const p of l.pts.slice(0, LASER_SEND)) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) break;
    pts.push([p[0] as number, p[1] as number]);
  }
  const ring = Array.isArray(l.ring) ? l.ring.filter((id): id is string => typeof id === "string").slice(0, RING_MAX) : undefined;
  return { s: l.s as number, from: l.from as number, pts, ...(ring ? { ring } : {}), ...(l.hold === true ? { hold: true as const } : {}) };
}

/** One point of a trail as this machine saw it: where, in which stroke, and when it arrived here. */
export interface TrailPt { x: number; y: number; s: number; t: number }
/** A stroke drawn while K is held: `t` is when it was let go, null until then. */
export interface KeptStroke { s: number; pts: Pt[]; t: number | null }
/** Most points a kept stroke has: past this its oldest half is thinned out. */
export const KEPT_MAX = 2000;
/** Most strokes kept at once, the latest ones. */
const KEPT_STROKES = 60;
/** A trail and its rings, per person, kept on this machine only. */
export interface Trail { pts: TrailPt[]; kept: KeptStroke[]; last: { s: number; n: number }; lastRingStroke: number; rings: { s: number; ids: string[]; t: number }[] }

export const emptyTrail = (): Trail => ({ pts: [], kept: [], last: { s: -1, n: -1 }, lastRingStroke: -1, rings: [] });

/** Takes in what a person's presence says now: new points are stamped `now`, points already seen are skipped, and a
 * ring is taken once per stroke. Returns whether anything new arrived. */
export function ingest(trail: Trail, l: LiveLaser, now: number): boolean {
  let fresh = false;
  const sameStroke = l.s === trail.last.s;
  l.pts.forEach(([x, y], i) => {
    const n = l.from + i;
    if (sameStroke && n <= trail.last.n) return;
    if (l.s < trail.last.s) return;
    let k = trail.kept.find((v) => v.s === l.s);
    if (!k && l.hold) {
      k = { s: l.s, pts: [], t: null };
      trail.kept.push(k);
      if (trail.kept.length > KEPT_STROKES) trail.kept.shift();
    }
    if (k) {
      k.pts.push({ x, y });
      if (k.pts.length > KEPT_MAX) k.pts = k.pts.filter((_, j) => j % 2 === 0 || j >= KEPT_MAX / 2);
    } else trail.pts.push({ x, y, s: l.s, t: now });
    trail.last = { s: l.s, n };
    fresh = true;
  });
  // Fading an outline must not forget that its stroke was already shown: a peer's clear may still be in flight.
  if (l.ring?.length && l.s >= trail.last.s && l.s > trail.lastRingStroke) {
    trail.lastRingStroke = l.s;
    trail.rings.push({ s: l.s, ids: l.ring, t: now });
    fresh = true;
  }
  if (!l.hold && release(trail, now)) fresh = true;
  return fresh;
}

/** K was let go, or its person's laser is gone: what was kept starts to fade. Returns whether anything was. */
export function release(trail: Trail, now: number): boolean {
  let any = false;
  for (const k of trail.kept) if (k.t === null) { k.t = now; any = true; }
  return any;
}

/** Drops what has faded; returns whether anything is still fading. What is held does not change, so it needs no frames. */
export function prune(trail: Trail, now: number): boolean {
  while (trail.pts.length && now - (trail.pts[0] as TrailPt).t >= LASER_FADE_MS) trail.pts.shift();
  trail.rings = trail.rings.filter((r) => now - r.t < RING_MS);
  trail.kept = trail.kept.filter((k) => k.t === null || now - k.t < LASER_FADE_MS);
  return trail.pts.length > 0 || trail.rings.length > 0 || trail.kept.some((k) => k.t !== null);
}

/** How strongly a point shows, from 1 as it arrives to 0 once faded: eased so the tip stays bright. */
export const glow = (age: number): number => {
  const f = 1 - Math.min(1, Math.max(0, age / LASER_FADE_MS));
  return f * f;
};

/** The trail as segments to draw, each with its two ends and how strongly it shows; strokes are never joined. */
export function segments(trail: Trail, now: number): { a: Pt; b: Pt; o: number }[] {
  const out: { a: Pt; b: Pt; o: number }[] = [];
  for (let i = 1; i < trail.pts.length; i++) {
    const a = trail.pts[i - 1] as TrailPt, b = trail.pts[i] as TrailPt;
    if (a.s !== b.s) continue;
    const o = glow(now - b.t);
    if (o > 0.01) out.push({ a, b, o });
  }
  return out;
}

/** My own stroke while I draw: its number, how many points it has sent, and the points so far for finding a loop. */
export interface Stroke { s: number; n: number; pts: Pt[] }

/** Adds a point to my stroke, thinning the oldest half once it holds too many, so a long scribble stays cheap. */
export function strokeAdd(stroke: Stroke, at: Pt): void {
  stroke.pts.push(at);
  stroke.n++;
  if (stroke.pts.length > STROKE_KEEP) stroke.pts = stroke.pts.filter((_, i) => i % 2 === 0 || i >= STROKE_KEEP / 2);
}

/** What my presence says about the stroke: its latest points, rounded. */
export function sendOf(stroke: Stroke, ring?: string[]): LiveLaser {
  const tail = stroke.pts.slice(-LASER_SEND);
  return { s: stroke.s, from: stroke.n - tail.length, pts: tail.map((p) => [Math.round(p.x), Math.round(p.y)]), ...(ring?.length ? { ring } : {}) };
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Whether a stroke closes on itself: long enough to mean it (in screen pixels, `zoom` given), and ending near where it
 * began, near meaning within a fifth of its size or a finger's width, whichever is more. */
export function closesLoop(pts: readonly Pt[], zoom: number): boolean {
  if (pts.length < 8) return false;
  let len = 0;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i] as Pt;
    if (i) len += dist(pts[i - 1] as Pt, p);
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  const size = Math.hypot(x1 - x0, y1 - y0);
  if (len * zoom < 120 || size * zoom < 40) return false;
  return dist(pts[0] as Pt, pts[pts.length - 1] as Pt) <= Math.max(size / 5, 24 / zoom);
}

/** Whether a point is inside a closed path (even-odd rule). */
export function inside(p: Pt, poly: readonly Pt[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as Pt, b = poly[j] as Pt;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

/** The shapes a loop rings: those whose middle is inside it and that fit, near enough, in the loop's box, so a frame
 * round the shapes I circled is not ringed with them. From the candidates given, at most RING_MAX. */
export function ringed(poly: readonly Pt[], candidates: Iterable<string>, boundsOf: (id: string) => Rect | undefined): string[] {
  const out: string[] = [];
  const box = boxOf(poly), slackX = box.w / 4, slackY = box.h / 4;
  for (const id of candidates) {
    const b = boundsOf(id);
    if (!b || !inside({ x: b.x + b.w / 2, y: b.y + b.h / 2 }, poly)) continue;
    if (b.x < box.x - slackX || b.y < box.y - slackY || b.x + b.w > box.x + box.w + slackX || b.y + b.h > box.y + box.h + slackY) continue;
    out.push(id);
    if (out.length >= RING_MAX) break;
  }
  return out;
}

/** The box round a set of points, for asking the board which shapes might be inside. */
export function boxOf(pts: readonly Pt[]): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
