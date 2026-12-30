// Zoom and board map (Labs): the pure part. With the lab on, a session's board is one plane you can zoom and pan, like a
// map: pinch or Ctrl/⌘ + scroll zooms at the pointer, a drag on the board's empty space pans (and can be thrown), and a
// small map in the corner shows the whole board, the part on screen, where each person is and where things are
// happening. Pressing a face on the map flies there; "Busiest" flies to the warmest spot. BoardZoom.tsx draws it.
//
// Everything here is plain numbers and words, so the feel can be tested without a screen: the zoom steps, fitting the
// board, the map's scale, the "heat" a card gets when something happens to it (and how it cools), the busiest spot, and
// the arc a flight takes (it rises a little when the trip is long, as a map does, so you see where you are going).
import type { Board, CardView } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const BOARD_MAP_SETTING = "labsBoardMap";
/** The lab is on only when the setting is exactly `true`. */
export function boardMapLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[BOARD_MAP_SETTING] === true;
}

/** How far the board zooms out and in. */
export const ZOOM_MIN = 0.3;
export const ZOOM_MAX = 2;
/** The levels the buttons and keys step through; a pinch can stop anywhere between. */
export const ZOOM_STEPS = [0.3, 0.4, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2] as const;

export const clampZoom = (z: number): number => (Number.isFinite(z) ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) : 1);

/** The next level up (`dir` 1) or down (-1) from `z`; a zoom between two levels goes to the nearer one that way. */
export function stepZoom(z: number, dir: 1 | -1): number {
  const e = 0.001;
  if (dir > 0) return ZOOM_STEPS.find((s) => s > z + e) ?? ZOOM_MAX;
  return [...ZOOM_STEPS].reverse().find((s) => s < z - e) ?? ZOOM_MIN;
}

/** The zoom in words, as the button says it: "80%". */
export const zoomText = (z: number): string => `${Math.round(clampZoom(z) * 100)}%`;
/** What the screen reader hears after a zoom. */
export const zoomSaid = (z: number): string => `Zoom ${zoomText(z)}`;

export interface Size { w: number; h: number }
export interface Rect { x: number; y: number; w: number; h: number }

/** The zoom that shows the whole board in the view with `pad` pixels to spare, never larger than 100%. */
export function fitZoom(world: Size, view: Size, pad = 24): number {
  if (world.w <= 0 || world.h <= 0 || view.w <= 0 || view.h <= 0) return 1;
  return clampZoom(Math.min(1, (view.w - pad) / world.w, (view.h - pad) / world.h));
}

/** The part of the view's own size that may be out of sight before a map helps: less is a short scroll away, and the map would only cover cards. */
export const BEYOND = 0.1;
/** Whether enough of a `world` drawn at `z` is out of a `view` for a map to help. */
export function beyondView(world: Size, view: Size, z: number): boolean {
  return world.w * z > view.w * (1 + BEYOND) || world.h * z > view.h * (1 + BEYOND);
}

/** From world to map pixels: `p * scale + offset`, centred in the map's box. */
export interface MapScale { scale: number; ox: number; oy: number }
export function mapScale(world: Size, box: Size, pad = 4): MapScale {
  const iw = Math.max(1, box.w - 2 * pad), ih = Math.max(1, box.h - 2 * pad);
  const scale = world.w > 0 && world.h > 0 ? Math.min(iw / world.w, ih / world.h) : 1;
  return { scale, ox: (box.w - world.w * scale) / 2, oy: (box.h - world.h * scale) / 2 };
}
/** A point in the map's box, back in world coordinates. */
export const fromMap = (m: MapScale, x: number, y: number): { x: number; y: number } => ({ x: (x - m.ox) / m.scale, y: (y - m.oy) / m.scale });

/** Keep a view rectangle of `view` size centred near `c` inside the world, as far as it fits. */
export function clampCentre(c: { x: number; y: number }, view: Size, world: Size): { x: number; y: number } {
  const keep = (v: number, half: number, max: number) => (max <= 2 * half ? max / 2 : Math.min(max - half, Math.max(half, v)));
  return { x: keep(c.x, view.w / 2, world.w), y: keep(c.y, view.h / 2, world.h) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Heat: where things are happening. A card warms when it is added, edited, moved, voted on or labelled, and cools by half
// every HEAT_HALF_LIFE. People looking at a card warm it while they look. Only this screen keeps it: it is a picture of
// the last minutes, not a record.

export const HEAT_HALF_LIFE = 45_000;
/** Below this the map draws nothing and "Busiest" is not offered. */
export const HEAT_FLOOR = 0.35;
/** How much each kind of change warms a card. */
export const WARMTH = { added: 1.5, changed: 1, look: 0.6 } as const;

export interface HeatMark { h: number; t: number }

/** How warm a mark is at `now`. */
export function heatNow(mark: HeatMark | undefined, now: number): number {
  if (!mark) return 0;
  const age = Math.max(0, now - mark.t);
  return mark.h * 0.5 ** (age / HEAT_HALF_LIFE);
}

/** Warm `id` by `amount` at `now`, on top of what is left of its earlier warmth. */
export function warm(heat: Map<string, HeatMark>, id: string, amount: number, now: number): void {
  heat.set(id, { h: heatNow(heat.get(id), now) + amount, t: now });
}

/** What, about a card, counts as a change worth noticing: its words, its lane, its votes and its label. */
export const cardSign = (c: CardView, lane: string): string => `${lane}\u0001${c.votes}\u0001${c.card.label ?? ""}\u0001${c.card.text}`;

/**
 * Compare the board with what was last seen and warm what changed. The first look (`seen` null) warms only cards written
 * in the last few minutes, by how long ago, so opening a busy session shows where it has been busy. Cards that are gone
 * lose their warmth. Returns what is seen now, for next time.
 */
export function trackHeat(seen: ReadonlyMap<string, string> | null, board: Board, heat: Map<string, HeatMark>, now: number): Map<string, string> {
  const next = new Map<string, string>();
  for (const l of board.lanes) for (const c of l.cards) {
    const sign = cardSign(c, l.lane.id);
    next.set(c.id, sign);
    if (!seen) {
      const at = c.card.at;
      if (Number.isFinite(at) && at <= now && now - at < 4 * HEAT_HALF_LIFE) heat.set(c.id, { h: WARMTH.added, t: at });
      continue;
    }
    const was = seen.get(c.id);
    if (was === undefined) warm(heat, c.id, WARMTH.added, now);
    else if (was !== sign) warm(heat, c.id, WARMTH.changed, now);
  }
  for (const id of [...heat.keys()]) if (!next.has(id)) heat.delete(id);
  return next;
}

/** Each card's warmth now, with people looking at it counted in, and nothing below the floor. */
export function warmthOf(heat: ReadonlyMap<string, HeatMark>, looking: ReadonlyMap<string, number>, now: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, m] of heat) { const h = heatNow(m, now); if (h > 0.05) out.set(id, h); }
  for (const [id, n] of looking) out.set(id, (out.get(id) ?? 0) + n * WARMTH.look);
  for (const [id, h] of out) if (h < HEAT_FLOOR / 2) out.delete(id);
  return out;
}

export interface Spot { id: string; score: number }

const centre = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/**
 * The busiest place on the board: the card whose neighbourhood (within `radius`, nearer counting more) is warmest. Ties
 * go to the card that is itself warmest, then to the first in the board's order. Null when nothing is warm enough.
 */
export function busiest(places: ReadonlyMap<string, Rect>, warmth: ReadonlyMap<string, number>, radius = 320): Spot | null {
  let best: Spot | null = null, bestOwn = 0;
  for (const [id, r] of places) {
    const own = warmth.get(id) ?? 0;
    if (own <= 0) continue;
    const c = centre(r);
    let score = 0;
    for (const [other, h] of warmth) {
      const o = places.get(other);
      if (!o) continue;
      const oc = centre(o);
      const d = Math.hypot(oc.x - c.x, oc.y - c.y);
      if (d < radius) score += h * (1 - d / radius);
    }
    if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) <= 1e-9 && own > bestOwn)) { best = { id, score }; bestOwn = own; }
  }
  return best && best.score >= HEAT_FLOOR ? best : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Flights: going to a person or a spot. A short trip glides straight there; a long one rises (zooms out) a little in the
// middle and comes back down, so the board passes under you rather than whipping past.

/** How far a trip of `dist` world pixels rises, for a view `diag` pixels across: 0 for a short hop, at most 0.35. */
export function flyRise(dist: number, diag: number): number {
  if (!(diag > 0) || !(dist > diag * 0.6)) return 0;
  return Math.min(0.35, 0.12 * Math.log2(dist / (diag * 0.6)) + 0.08);
}
/** The zoom `t` of the way through a flight from `z0` to `z1` that rises by `rise`. */
export function flyZoom(z0: number, z1: number, t: number, rise: number): number {
  const u = Math.min(1, Math.max(0, t));
  return clampZoom((z0 + (z1 - z0) * u) * (1 - rise * Math.sin(Math.PI * u)));
}
/** The zoom to arrive at: where you are, unless that is too far out to read a card, then close enough to read it. */
export const arriveZoom = (z: number): number => (z < 0.8 ? 1 : z);

/** What the screen reader hears on arrival. */
export function arrivedSaid(who: string | null, text: string): string {
  const card = text.trim().replace(/\s+/g, " ");
  const short = card.length > 60 ? `${card.slice(0, 59)}…` : card;
  return who ? `${who} is looking at: ${short}` : `Busiest spot: ${short}`;
}

/** The people to offer on the map: everyone else here who is looking at a card on this board, by name. */
export interface MapPerson { id: string; name: string; hue: number | null; card: string }
export function peopleOnBoard(people: readonly { id: string; name: string; hue: number | null; me: boolean; focus: string | null }[], onBoard: (id: string) => boolean): MapPerson[] {
  const out: MapPerson[] = [];
  for (const p of people) if (!p.me && p.focus && onBoard(p.focus)) out.push({ id: p.id, name: p.name, hue: p.hue, card: p.focus });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** How many people look at each card. */
export function lookingAt(people: readonly MapPerson[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of people) out.set(p.card, (out.get(p.card) ?? 0) + 1);
  return out;
}
