// Where the Voice Island iframe sits (pure: no DOM). The shell lays out like this (styles.css):
//   sidebar: left 0, width `sbw`   ·   top band: left `sbw` .. right 0, height 48   ·   panes below the band.
// bar   = the top band (after the sidebar), full width to the window's right edge.
// stage = everything right of the sidebar, from the window's top to its bottom: the bar is the stage's top strip.
import { BAND_H, TRAFFIC_LIGHTS_W } from "../../state/island";

export interface Rect { x: number; y: number; w: number; h: number }
/** `keep` is the width at the band's left edge that stays the shell's while Voice is up (the sidebar button and the title), so the window stays usable. */
export interface Geometry { bar: Rect; stage: Rect; safeLeft: number; keep: number }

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
}

export function geometry(i: GeometryInput): Geometry {
  const x = Math.max(0, Math.min(i.sbw, i.winW));
  const w = Math.max(0, i.winW - x);
  const keep = Math.max(0, Math.min(Math.round(i.keep ?? 0), Math.floor(w / 3)));
  const lights = i.desktop && !i.sidebarFull ? TRAFFIC_LIGHTS_W : 14;
  return {
    bar: { x, y: 0, w, h: BAND_H },
    stage: { x, y: 0, w, h: Math.max(BAND_H, i.winH) },
    // The app lays its bar out from `safeLeft`: past the traffic lights, and past the corner the shell keeps (the bar's clip hides
    // that corner, so anything the app drew there — its orb, the start of its words — was cut off on the left).
    safeLeft: keep > 0 ? Math.max(lights, keep + 12) : lights,
    keep,
  };
}

/** Insets (px) of the visible part of the stage's box. `s` = 1 shows the whole stage, 0 only the bar strip. */
export function clipInsets(s: number, g: Geometry): { top: number; right: number; bottom: number; left: number } {
  const k = Math.max(0, Math.min(1, s));
  const strip = { top: g.bar.y - g.stage.y, left: g.bar.x - g.stage.x + g.keep, right: g.stage.x + g.stage.w - (g.bar.x + g.bar.w), bottom: g.stage.y + g.stage.h - (g.bar.y + g.bar.h) };
  return { top: strip.top * (1 - k), left: strip.left * (1 - k), right: strip.right * (1 - k), bottom: strip.bottom * (1 - k) };
}

const px = (n: number) => `${Math.round(n * 100) / 100}px`;
/** CSS `clip-path` for the stage amount `s`. */
export function clipPath(s: number, g: Geometry): string {
  const c = clipInsets(s, g);
  return `inset(${px(c.top)} ${px(c.right)} ${px(c.bottom)} ${px(c.left)})`;
}

/** CSS `clip-path` for the settled bar: its whole box minus the corner the shell keeps. */
export const barClip = (g: Geometry): string => (g.keep > 0 ? `inset(0px 0px 0px ${px(g.keep)})` : "");

export const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** Where the docked pill / card sits: centred on the band's middle slot; the 30 px pill is centred in the 48 px band. */
export function dockRect(slot: { left: number; width: number; height?: number } | null, want: { w: number; h: number }, winWidth: number, g: Geometry): { x: number; y: number; w: number; h: number } {
  const w = Math.max(0, Math.min(want.w, winWidth - 16));
  const centre = slot ? slot.left + slot.width / 2 : g.bar.x + g.bar.w / 2;
  const x = Math.max(8, Math.min(centre - w / 2, winWidth - 8 - w));
  // The pill is centred in the band whatever its height (30 px with a mouse, 44 under a finger: --isl-h); the slot has that height.
  const pill = slot?.height && slot.height > 0 && slot.height < g.bar.h ? slot.height : 30;
  return { x: Math.round(x), y: Math.max(0, Math.round((g.bar.h - pill) / 2)), w, h: want.h };
}

