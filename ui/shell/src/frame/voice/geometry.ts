// Where the Voice Island iframe sits (pure: no DOM). The shell lays out like this (styles.css):
//   sidebar: left 0, width `sbw`   ·   top band: left `sbw` .. right 0, height 48   ·   panes below the band.
// bar   = the top band (after the sidebar), full width to the window's right edge.
// stage = everything right of the sidebar, from the window's top to its bottom: the bar is the stage's top strip.
// Under Liquid Glass the shell's panels float (liquid.css), so both are drawn `float.gap` inside their box with round corners: the
// bar as a capsule the height of the band's own, the stage with the panels' radius. The boxes do not move, only what is seen of them.
import { BAND_H, TRAFFIC_LIGHTS_W } from "../../state/island";

export interface Rect { x: number; y: number; w: number; h: number }
/** How far a floating panel sits from its neighbours, and its corner radius (px). `gap` 0: nothing floats (Classic). */
export interface Float { gap: number; radius: number }
/** Liquid Glass's values: `--lg-gap` and `--lg-r` in liquid.css (liquid.ui.test.ts holds the two together). */
export const LIQUID_FLOAT: Float = { gap: 8, radius: 18 };
/** `right` is the width at the window's top right that its own buttons cover (Windows, where the shell draws them): the bar ends before it.
 *  `keep` is the width at the band's left edge that stays the shell's while Voice is up (the sidebar button and the title), so the window stays usable. */
export interface Geometry { bar: Rect; stage: Rect; safeLeft: number; keep: number; right: number; float: Float }

export interface GeometryInput {
  winW: number;
  winH: number;
  /** Sidebar column width in px (0 when hidden). */
  sbw: number;
  /** The native window draws traffic lights over the top left. */
  desktop: boolean;
  /** The full sidebar covers the traffic lights, so the band starts clear of them. */
  sidebarFull: boolean;
  /** Width kept at the band's left for the shell's own controls (0: none). Clamped to a third of the band. */
  keep?: number;
  /** Width of the window buttons the shell draws at the top right (Windows; 0 elsewhere). Clamped like `keep`. */
  right?: number;
  /** The look's floating panels (absent: Classic, edge to edge). The gap is clamped so the bar never closes up. */
  float?: Float;
}

export function geometry(i: GeometryInput): Geometry {
  const x = Math.max(0, Math.min(i.sbw, i.winW));
  const w = Math.max(0, i.winW - x);
  const keep = Math.max(0, Math.min(Math.round(i.keep ?? 0), Math.floor(w / 3)));
  const right = Math.max(0, Math.min(Math.round(i.right ?? 0), Math.floor(w / 3)));
  const lights = i.desktop && !i.sidebarFull ? TRAFFIC_LIGHTS_W : 14;
  const finite = (n: number | undefined) => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, n) : 0);
  const gap = Math.min(finite(i.float?.gap), BAND_H / 4);
  return {
    float: { gap, radius: gap > 0 ? finite(i.float?.radius) : 0 },
    bar: { x, y: 0, w, h: BAND_H },
    stage: { x, y: 0, w, h: Math.max(BAND_H, i.winH) },
    // The app lays its bar out from `safeLeft`: past the traffic lights, and past the corner the shell keeps (the bar's clip hides
    // that corner, so anything the app drew there — its orb, the start of its words — was cut off on the left).
    safeLeft: keep > 0 ? Math.max(lights, keep + 12) : lights,
    keep,
    right,
  };
}

/** Insets (px) of the visible part of the stage's box. `s` = 1 shows the whole stage, 0 only the bar strip; a floating look keeps its gap all round at both. */
export function clipInsets(s: number, g: Geometry): { top: number; right: number; bottom: number; left: number } {
  const k = Math.max(0, Math.min(1, s));
  const gap = g.float.gap;
  const strip = { top: g.bar.y - g.stage.y, left: g.bar.x - g.stage.x + g.keep, right: g.stage.x + g.stage.w - (g.bar.x + g.bar.w) + g.right, bottom: g.stage.y + g.stage.h - (g.bar.y + g.bar.h) };
  return { top: strip.top * (1 - k) + gap, left: strip.left * (1 - k) + gap, right: strip.right * (1 - k) + gap, bottom: strip.bottom * (1 - k) + gap };
}

/** The floating bar is a capsule: half of what the gap leaves of the band's height. 0 when nothing floats. */
export const barRadius = (g: Geometry): number => (g.float.gap > 0 ? Math.max(0, (g.bar.h - 2 * g.float.gap) / 2) : 0);
/** Corner radius (px) of the visible part at stage amount `s`: the bar's capsule at 0, the panels' radius at 1. */
export function clipRadius(s: number, g: Geometry): number {
  const k = Math.max(0, Math.min(1, s));
  const r = barRadius(g);
  return r + (g.float.radius - r) * k;
}

const px = (n: number) => `${Math.round(n * 100) / 100}px`;
const inset = (c: { top: number; right: number; bottom: number; left: number }, radius: number) =>
  `inset(${px(c.top)} ${px(c.right)} ${px(c.bottom)} ${px(c.left)}${radius > 0 ? ` round ${px(radius)}` : ""})`;
/** CSS `clip-path` for the stage amount `s`. Always a shape, so two of them can be animated between. */
export const clipPath = (s: number, g: Geometry): string => inset(clipInsets(s, g), clipRadius(s, g));

/** CSS `clip-path` for the stage settled at `s`: none once all of an edge-to-edge stage shows (a floating one keeps its gap and corners). */
export const stageClip = (s: number, g: Geometry): string => (s >= 1 && g.float.gap <= 0 ? "" : clipPath(s, g));

/** CSS `clip-path` for the settled bar: its whole box minus the corner the shell keeps, and minus the gap when it floats. */
export function barClip(g: Geometry): string {
  const gap = g.float.gap;
  return g.keep > 0 || g.right > 0 || gap > 0 ? inset({ top: gap, right: gap + g.right, bottom: gap, left: gap + g.keep }, barRadius(g)) : "";
}

export const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** The width of the widest box centred on the band that stays inside its free stretch, with `gap` px to spare each side. */
export function centredRoom(band: { left: number; width: number }, free: { left: number; right: number }, gap = 4): number {
  const centre = band.left + band.width / 2;
  return Math.max(0, Math.floor(2 * (Math.min(centre - free.left, free.right - centre) - gap)));
}

/** Enough for the pill to say what it is about. Under this width it leaves the band's middle for wherever it has more room. */
export const PILL_READS = 260;
/** The width the pill may have: what is free in the middle, or, where a view's own buttons take that, what is free beside them once
 *  the title has `reads` px more for what is open. */
export function pillRoom(band: { left: number; width: number }, free: { left: number; right: number }, reads = 0, gap = 8): number {
  return Math.max(centredRoom(band, free), Math.min(PILL_READS, Math.floor(free.right - free.left - reads - 2 * gap)));
}

/** How far the pill moves off the middle of the band, in px (minus is left), so that it stands in the free stretch and not on a button.
 *  0 while it fits in the middle, and while the free stretch is too small to hold it anywhere. */
export function pillShift(centre: number, free: { left: number; right: number }, pill: number, gap = 8): number {
  if (pill <= 0 || free.right - free.left < pill + 2 * gap) return 0;
  const from = centre - pill / 2, to = centre + pill / 2;
  if (to > free.right - 4) return Math.floor(free.right - gap - to);
  if (from < free.left + 4) return Math.ceil(free.left + gap - from);
  return 0;
}

/** What stays free between the band's title group and the pill: a gap to tell them apart, and to drag the window by. */
export const TITLE_GAP = 20;
/** The pill always leaves the title this much for the view's name (its icon included), however long the pill's own text is. */
export const TITLE_NAME_MAX = 200;
/** What the title keeps for the name of what is open (a note, a file) where it shares a crowded band with the pill, and the "/" before it. */
export const TITLE_OPEN_READS = 150;
export const TITLE_SEP = 20;

/** How much of the band's left half the title may not use: what stands before it and after it (its menu), half the pill and the gap. */
export function titleTaken(o: { lead: number; after: number; pill: number }): number {
  // The pill's own width moves with a running clock: in steps of 8 px the title does not tremble beside it.
  return Math.round(o.lead + o.after + Math.ceil(o.pill / 8) * 4 + TITLE_GAP);
}

/** The least the docked pill is squeezed to: its icon, a few words and the microphone. */
export const DOCK_PILL_MIN = 120;

/**
 * Where the docked pill / card sits: centred on the band's middle slot; the 30 px pill is centred in the 48 px band.
 * `room` is the free stretch of the band between its buttons: the pill alone (no taller than the band) keeps to it, so a
 * long title is cut short instead of covering the buttons either side. The card hangs below the band and ignores it.
 */
export function dockRect(slot: { left: number; width: number; height?: number } | null, want: { w: number; h: number }, winWidth: number, g: Geometry, room?: { left: number; right: number } | null): { x: number; y: number; w: number; h: number } {
  const fit = room && want.h <= g.bar.h && room.right > room.left ? Math.max(DOCK_PILL_MIN, room.right - room.left) : Infinity;
  const w = Math.max(0, Math.min(want.w, winWidth - 16, fit));
  const centre = slot ? slot.left + slot.width / 2 : g.bar.x + g.bar.w / 2;
  // Centred where it fits; otherwise it starts where the room does (never under the buttons before it).
  const lo = room && Number.isFinite(fit) ? Math.max(8, room.left) : 8;
  const hi = room && Number.isFinite(fit) ? Math.max(lo, Math.min(room.right, winWidth - 8) - w) : winWidth - 8 - w;
  const x = Math.max(lo, Math.min(centre - w / 2, hi));
  // The pill is centred in the band whatever its height (30 px with a mouse, 44 under a finger: --isl-h); the slot has that height.
  // An app that draws its pill lower than the slot (30 px in the finger's 44) is centred by its own height, not hung from the slot's top.
  const place = slot?.height && slot.height > 0 && slot.height < g.bar.h ? slot.height : 30;
  const pill = want.h > 0 ? Math.min(want.h, place) : place;
  return { x: Math.round(x), y: Math.max(0, Math.round((g.bar.h - pill) / 2)), w, h: want.h };
}

