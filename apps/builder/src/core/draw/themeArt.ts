// A theme shown as what it is: a small Mini window painted with it, side bar, cards, a list, a search field and the one button that carries
// the accent. The person sees it in the theme maker, and the model that made the theme is shown the same picture, light beside dark, before
// the theme is offered. Pure: no DOM.
import { cornersOf, type Depth } from "../themeFinish";
import { blank, type Pixels, place, rasterise } from "./raster";
import { readShapes, type Shape, writeShapes } from "./shapes";

/** One mode's colours, by token name (themeMake.ts `paintedOf`), with those its finish adds (themeFinish.ts). */
export type Painted = Readonly<Record<string, string>>;
/** How a theme is built, beside its colours. */
export interface Built { radius: number; depth?: Depth }
export const WINDOW = [320, 200] as const;
const TOKENS = ["ground", "side", "side2", "raised", "field", "wash", "hair", "ink", "muted", "faint", "accent", "on-accent", "pick", "lift", "fill", "tile", "shade", "glow"] as const;

/** Lines of text as bars: a word's length and weight, not letters, so the picture is the same everywhere. */
const bar = (x: number, y: number, w: number, tone: string, h = 5) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${tone}"/>`;
/** A shadow as Mini would blur it: a few wide, faint copies, each a little smaller and lower. */
const SHADOW: Readonly<Record<Depth, readonly [n: number, drop: number, strength: number]>> = { flat: [0, 0, 0], soft: [3, 1.5, 0.045], lifted: [4, 3.5, 0.05] };
function windowParts({ radius, depth = "soft" }: Built): string[] {
  const c = cornersOf(radius), r = (px: number) => Math.round(px * 6) / 10; // the window is drawn at six tenths of its size on screen
  const ctl = (h: number) => (c.round ? h / 2 : Math.min(h / 2, r(c.btn)));
  const box = (x: number, y: number, w: number, h: number, rx: number, fill: string, sunk = 1) => {
    const [n, drop, strength] = SHADOW[depth];
    const dark = Array.from({ length: Math.ceil(n * sunk) }, (_, i) => { const out = (n - i) * (depth === "lifted" ? 1.6 : 1.2) * sunk; return `<rect x="${x - out}" y="${y - out + drop * sunk}" width="${w + out * 2}" height="${h + out * 2}" rx="${rx + out}" fill="shade" fill-opacity="${strength}"/>`; }).join("");
    return `${dark}<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" stroke="ink" stroke-opacity="0.1" stroke-width="0.8"/>`;
  };
  const card = (x: number, y: number, w: number, h: number) => box(x, y, w, h, r(c.card), "raised");
  const row = (y: number, w: number, mark: string) => `<circle cx="122" cy="${y}" r="4" fill="${mark}"/>${bar(132, y - 5, w, "ink", 4)}${bar(132, y + 2, w * 0.62, "muted", 3)}${bar(276, y - 2, 18, "faint", 4)}`;
  return [
    '<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="side"/><stop offset="1" stop-color="side2"/></linearGradient><radialGradient id="g" cx="0.9" cy="0" r="0.75"><stop offset="0" stop-color="glow" stop-opacity="0.2"/><stop offset="1" stop-color="glow" stop-opacity="0"/></radialGradient></defs><rect x="0" y="0" width="320" height="200" fill="url(#s)"/><rect x="92" y="4" width="224" height="192" rx="7" fill="ground"/><rect x="92" y="4" width="224" height="192" rx="7" fill="url(#g)"/><rect x="92" y="4" width="224" height="192" rx="7" fill="none" stroke="ink" stroke-opacity="0.08" stroke-width="0.8"/>',
    `<rect x="12" y="14" width="14" height="14" rx="${Math.min(7, r(c.tile))}" fill="accent"/>${bar(32, 18, 36, "ink", 6)}`,
    `${box(8, 40, 22, 20, Math.min(8, r(c.tile)), "lift", 0.5)}<circle cx="19" cy="50" r="4.5" fill="accent"/><circle cx="43" cy="50" r="4.5" fill="muted"/><circle cx="62" cy="50" r="4.5" fill="muted"/>`,
    `<rect x="8" y="70" width="76" height="19" rx="${r(c.row)}" fill="pick"/><circle cx="19" cy="79.5" r="3.5" fill="accent"/>${bar(28, 77, 40, "ink")}`,
    ...[102, 122, 142].map((y, i) => `<circle cx="19" cy="${y}" r="3.5" fill="faint"/>${bar(28, y - 2.5, [44, 30, 38][i], "muted")}`),
    `${bar(12, 160, 26, "faint", 4)}<circle cx="19" cy="180" r="3.5" fill="faint"/>${bar(28, 177.5, 46, "muted")}`,
    `${bar(108, 17, 74, "ink", 8)}${bar(108, 30, 52, "muted", 4)}`,
    `<rect x="190" y="14" width="56" height="18" rx="${ctl(18)}" fill="field"/>${box(191.5, 15.5, 27, 15, ctl(15), "lift", 0.4)}${bar(198, 21, 14, "ink", 4)}${bar(225, 21, 14, "muted", 4)}`,
    `<rect x="254" y="14" width="54" height="18" rx="${r(c.field)}" fill="field" stroke="ink" stroke-opacity="0.2" stroke-width="0.8"/><circle cx="263" cy="23" r="3" fill="none" stroke="faint" stroke-width="1.3"/>${bar(270, 21, 26, "faint", 4)}`,
    card(108, 44, 96, 64),
    `${bar(118, 54, 34, "muted", 4)}${bar(118, 65, 46, "ink", 11)}${bar(118, 84, 76, "wash", 6)}${bar(118, 84, 48, "accent", 6)}${bar(118, 97, 40, "faint", 3)}`,
    card(212, 44, 96, 64),
    `${bar(222, 54, 44, "ink", 5)}${bar(222, 64, 70, "muted", 3)}${bar(222, 70, 56, "muted", 3)}<rect x="222" y="82" width="42" height="17" rx="${ctl(17)}" fill="accent"/>${bar(231, 88.5, 24, "on-accent", 4)}`,
    `${box(269, 82, 30, 17, ctl(17), "fill", 0.4)}${bar(277, 88.5, 14, "ink", 4)}`,
    card(108, 118, 200, 72),
    `<rect x="112" y="122" width="192" height="21" rx="${r(c.row)}" fill="pick"/>${row(133, 74, "accent")}${row(155, 92, "faint")}<rect x="118" y="166" width="180" height="0.8" fill="hair"/>${row(178, 60, "faint")}`,
  ];
}
const shapesOf = (built: Built): Shape[] => windowParts(built).flatMap((part) => { const r = readShapes(part, TOKENS); if (!r.ok) throw new Error(r.problems.join(" ")); return r.shapes; });

/** The window as an SVG file. Every colour is one of the theme's own, already read as a hex value. */
export const windowSvg = (t: Painted, built: Built): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WINDOW[0]} ${WINDOW[1]}">${writeShapes(shapesOf(built), (tone) => t[tone] ?? "none")}</svg>`;
export const windowUrl = (t: Painted, built: Built): string => `data:image/svg+xml,${encodeURIComponent(windowSvg(t, built))}`;

/** Light on the left, dark on the right, for a model's eyes. */
export function themeSheet(light: Painted, dark: Painted, built: Built): Pixels {
  const sheet = blank(944, 312, "#808080"), shapes = shapesOf(built); // style-ok: the space between two pictures, not Builder's look
  [light, dark].forEach((t, i) => { place(sheet, rasterise(shapes, WINDOW, 456, (tone) => t[tone] ?? "#000000"), 8 + i * 472, 13); }); // style-ok: a token the theme lacks, which cannot happen
  return sheet;
}
