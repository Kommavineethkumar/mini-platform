// A theme shown as what it is: a small Mini window painted with it, side bar, cards, a list, a search field and the one button that carries
// the accent. The person sees it in the theme maker, and the model that made the theme is shown the same picture, light beside dark, before
// the theme is offered. Pure: no DOM.
import { blank, type Pixels, place, rasterise } from "./raster";
import { readShapes, type Shape, writeShapes } from "./shapes";

/** One mode's colours, by token name (themeMake.ts). `side` is the bar at the side. */
export type Painted = Readonly<Record<string, string>>;
export const WINDOW = [320, 200] as const;
const TOKENS = ["ground", "side", "raised", "field", "wash", "hair", "ink", "muted", "faint", "accent", "on-accent"] as const;

/** Lines of text as bars: a word's length and weight, not letters, so the picture is the same everywhere. */
const bar = (x: number, y: number, w: number, tone: string, h = 5) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${tone}"/>`;
function windowParts(radius: number): string[] {
  const r = (n: number) => Math.round(n * Math.max(0, Math.min(2, radius)) * 10) / 10;
  const card = (x: number, y: number, w: number, h: number) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r(9)}" fill="raised" stroke="hair" stroke-width="1"/>`;
  const row = (y: number, w: number, mark: string) => `<circle cx="122" cy="${y}" r="4" fill="${mark}"/>${bar(132, y - 5, w, "ink", 4)}${bar(132, y + 2, w * 0.62, "muted", 3)}${bar(276, y - 2, 18, "faint", 4)}`;
  return [
    '<rect x="0" y="0" width="320" height="200" fill="ground"/><rect x="0" y="0" width="92" height="200" fill="side"/><rect x="92" y="0" width="1" height="200" fill="hair"/>',
    `<rect x="12" y="14" width="14" height="14" rx="${r(4)}" fill="accent"/>${bar(32, 18, 36, "ink", 6)}`,
    `<rect x="8" y="40" width="76" height="20" rx="${r(6)}" fill="wash"/><rect x="8" y="40" width="76" height="20" rx="${r(6)}" fill="ink" fill-opacity="0.06"/><circle cx="20" cy="50" r="4" fill="accent"/>${bar(30, 47, 38, "ink")}`,
    ...[74, 96, 118].map((y, i) => `<circle cx="20" cy="${y}" r="4" fill="faint"/>${bar(30, y - 3, [44, 30, 40][i], "muted")}`),
    bar(12, 140, 26, "faint", 4), ...[158, 176].map((y, i) => `<circle cx="20" cy="${y}" r="4" fill="faint"/>${bar(30, y - 3, [34, 46][i], "muted")}`),
    `${bar(108, 18, 84, "ink", 8)}${bar(108, 32, 60, "muted", 4)}`,
    `<rect x="228" y="14" width="80" height="22" rx="${r(8)}" fill="field" stroke="hair" stroke-width="1"/><circle cx="240" cy="25" r="3.5" fill="none" stroke="faint" stroke-width="1.5"/>${bar(249, 23, 34, "faint", 4)}`,
    card(108, 48, 96, 62), bar(118, 58, 34, "muted", 4), bar(118, 69, 46, "ink", 11), bar(118, 88, 76, "wash", 6), bar(118, 88, 48, "accent", 6), bar(118, 99, 40, "faint", 3),
    card(212, 48, 96, 62), `${bar(222, 58, 44, "ink", 5)}${bar(222, 68, 70, "muted", 3)}${bar(222, 74, 56, "muted", 3)}<rect x="222" y="84" width="54" height="18" rx="${r(7)}" fill="accent"/>${bar(234, 91, 30, "on-accent", 4)}`,
    card(108, 118, 200, 72), row(133, 74, "accent"), '<rect x="118" y="144" width="180" height="1" fill="hair"/>', row(154, 92, "faint"), '<rect x="118" y="165" width="180" height="1" fill="hair"/>', row(176, 60, "faint"),
  ];
}
const shapesOf = (radius: number): Shape[] => windowParts(radius).flatMap((part) => { const r = readShapes(part, TOKENS); if (!r.ok) throw new Error(r.problems.join(" ")); return r.shapes; });

/** The window as an SVG file. Every colour is one of the theme's own, already read as a hex value. */
export const windowSvg = (t: Painted, radius: number): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WINDOW[0]} ${WINDOW[1]}">${writeShapes(shapesOf(radius), (tone) => t[tone] ?? "none")}</svg>`;
export const windowUrl = (t: Painted, radius: number): string => `data:image/svg+xml,${encodeURIComponent(windowSvg(t, radius))}`;

/** Light on the left, dark on the right, for a model's eyes. */
export function themeSheet(light: Painted, dark: Painted, radius: number): Pixels {
  const sheet = blank(864, 288, "#808080"), shapes = shapesOf(radius); // style-ok: the space between two pictures, not Builder's look
  [light, dark].forEach((t, i) => { place(sheet, rasterise(shapes, WINDOW, 420, (tone) => t[tone] ?? "#000000"), 8 + i * 428, 12); }); // style-ok: a token the theme lacks, which cannot happen
  return sheet;
}
