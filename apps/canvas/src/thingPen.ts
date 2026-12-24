// What a card of another app's thing is written with (thingDraw.ts, thingBody.ts): words, boxes and icons as SVG text that the board
// kit's `readSvg` paints on the canvas and an exported picture keeps as it is.
import { ICONS } from "@mini/kit";
import type { Palette } from "./render";
import { wrapLines } from "./textLayout";

export type Measure = (text: string, px: number, weight: number) => number;

export const esc = (s: string): string => s.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
export const n = (v: number): string => String(Math.round(v * 100) / 100);
/** A colour as a `fill` or `stroke`, at a share of its strength: an older viewer reads no colour with its opacity in it. */
export function ink(attr: "fill" | "stroke", color: string, share = 1): string {
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})$/i.exec(color), alpha = share * (hex ? Number.parseInt(hex[2] as string, 16) / 255 : 1);
  return `${attr}="${hex ? `#${hex[1]}` : esc(color)}"${alpha < 1 ? ` ${attr}-opacity="${n(alpha)}"` : ""}`;
}
/** The longest start of a text that fits with "…" after it, or all of it. `more`: something follows it, so it ends in "…" even when it fits. */
export function fitted(text: string, width: number, measure: (t: string) => number, more = false): string {
  if (!more && measure(text) <= width) return text;
  const chars = [...text];
  let lo = 0, hi = chars.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (measure(`${chars.slice(0, mid).join("")}…`) <= width) lo = mid; else hi = mid - 1; }
  return lo ? `${chars.slice(0, lo).join("").trimEnd()}…` : "";
}
/** An icon of the kit with its corner at x, y: its lines carry their own colour, as nothing round them can. */
export const icon = (name: string, x: number, y: number, size: number, color: string, thick = 2): string =>
  `<g transform="translate(${n(x)} ${n(y)}) scale(${n(size / 24)})">${(ICONS[name] ?? "").replace(/<(path|rect|circle|ellipse)\b/g, `<$1 fill="none" ${ink("stroke", color)} stroke-width="${thick}" stroke-linecap="round" stroke-linejoin="round"`)}</g>`;
export const box = (x: number, y: number, w: number, h: number, r: number, paint: string): string => `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(Math.min(r, w / 2, h / 2))}" ${paint}/>`;
export const textAt = (pal: Pick<Palette, "font">, t: string, x: number, base: number, px: number, color: string, weight = 400, font = pal.font): string =>
  `<text x="${n(x)}" y="${n(base)}" font-family="${esc(font)}" font-size="${px}" font-weight="${weight}" ${ink("fill", color)} xml:space="preserve">${esc(t)}</text>`;

/** A text in at most `most` lines, the last one ending in "…" when there is more. */
export function cutLines(text: string, most: number, width: number, wide: (t: string) => number): string[] {
  if (most < 1) return [];
  const wrapped = wrapLines(text, width, wide, width), lines = wrapped.slice(0, most);
  if (wrapped.length > most) lines[most - 1] = wrapped.slice(most - 1).join(" ");
  return lines.map((l) => fitted(l, width, wide)).filter(Boolean);
}
