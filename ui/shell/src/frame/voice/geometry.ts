// Where the Voice Island iframe sits (pure: no DOM). The shell lays out like this (styles.css):
//   sidebar: left 0, width `sbw`   ·   top band: left `sbw` .. right 0, height 48   ·   panes below the band.
// bar   = the top band (after the sidebar), full width to the window's right edge.
// stage = everything right of the sidebar, from the window's top to its bottom: the bar is the stage's top strip.
import { BAND_H, TRAFFIC_LIGHTS_W } from "../../state/island";

export interface Rect { x: number; y: number; w: number; h: number }
export interface Geometry { bar: Rect; stage: Rect; safeLeft: number }

export interface GeometryInput {
  winW: number;
  winH: number;
  /** Sidebar column width in px (0 when hidden). */
  sbw: number;
  /** The native window draws traffic lights over the top left. */
  desktop: boolean;
  /** The full sidebar covers the traffic lights, so the band starts clear of them. */
  sidebarFull: boolean;
}

export function geometry(i: GeometryInput): Geometry {
  const x = Math.max(0, Math.min(i.sbw, i.winW));
  const w = Math.max(0, i.winW - x);
  return {
    bar: { x, y: 0, w, h: BAND_H },
    stage: { x, y: 0, w, h: Math.max(BAND_H, i.winH) },
    safeLeft: i.desktop && !i.sidebarFull ? TRAFFIC_LIGHTS_W : 14,
  };
}

/** Insets (px) of the visible part of the stage's box. `s` = 1 shows the whole stage, 0 only the bar strip. */
export function clipInsets(s: number, g: Geometry): { top: number; right: number; bottom: number; left: number } {
  const k = Math.max(0, Math.min(1, s));
  const strip = { top: g.bar.y - g.stage.y, left: g.bar.x - g.stage.x, right: g.stage.x + g.stage.w - (g.bar.x + g.bar.w), bottom: g.stage.y + g.stage.h - (g.bar.y + g.bar.h) };
  return { top: strip.top * (1 - k), left: strip.left * (1 - k), right: strip.right * (1 - k), bottom: strip.bottom * (1 - k) };
}

const px = (n: number) => `${Math.round(n * 100) / 100}px`;
/** CSS `clip-path` for the stage amount `s`. */
export function clipPath(s: number, g: Geometry): string {
  const c = clipInsets(s, g);
  return `inset(${px(c.top)} ${px(c.right)} ${px(c.bottom)} ${px(c.left)})`;
}

export const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
