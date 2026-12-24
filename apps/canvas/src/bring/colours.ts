// The colours of another tool as the ones Canvas has. A board's fills are names, drawn in the theme's own colours so that it reads in
// light and dark (model.ts `FILLS`), so a colour from a file is read for its hue and becomes the nearest of them. Pure.
import { CONNECTOR_STROKE, type Fill } from "../model";

const NAMED: ReadonlyMap<string, string> = new Map([
  ["black", "#000000"], ["white", "#ffffff"], ["gray", "#808080"], ["grey", "#808080"], ["red", "#ff0000"], ["orange", "#ffa500"], ["yellow", "#ffff00"], // style-ok: the names a file may use, read and never drawn
  ["green", "#008000"], ["lime", "#00ff00"], ["blue", "#0000ff"], ["cyan", "#00ffff"], ["purple", "#800080"], ["violet", "#ee82ee"], ["pink", "#ffc0cb"], ["magenta", "#ff00ff"], // style-ok: the names a file may use, read and never drawn
]);

/** Red, green, blue from 0 to 255, or null for a colour that is not drawn. Undefined: not a colour this reads. */
function rgbOf(raw: string): readonly [number, number, number] | null | undefined {
  let c = raw.trim().toLowerCase();
  // draw.io writes a pair for its light and dark look: the light one is what the file was drawn in.
  const pair = /^light-dark\(\s*(#[0-9a-f]{3,8}|rgba?\([^)]*\)|[a-z]+)/.exec(c);
  if (pair?.[1]) c = pair[1];
  if (!c || c === "none" || c === "transparent") return null;
  c = NAMED.get(c) ?? c;
  const hex = /^#([0-9a-f]{3,8})$/.exec(c)?.[1];
  if (hex) {
    if (hex.length === 5 || hex.length === 7) return undefined;
    const wide = hex.length < 6 ? [...hex].map((d) => d + d).join("") : hex, part = (at: number): number => Number.parseInt(wide.slice(at, at + 2), 16);
    return wide.length === 8 && part(6) < 13 ? null : [part(0), part(2), part(4)];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+)(%?))?/.exec(c);
  if (!rgb) return undefined;
  if (rgb[4] !== undefined && Number(rgb[4]) / (rgb[5] ? 100 : 1) < 0.05) return null;
  return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
}

/** How far apart the three must be before a grey counts as a colour: the palest of draw.io's and Excalidraw's are a little over it. */
const GREY = 13;

/** The nearest of Canvas's colours. `otherwise` is for no colour at all, or one that cannot be read. */
export function fillFor(raw: unknown, otherwise: Fill): Fill {
  const rgb = typeof raw === "string" && raw.length <= 200 ? rgbOf(raw) : undefined;
  if (rgb === undefined) return otherwise;
  if (rgb === null) return "none";
  const [r, g, b] = rgb, max = Math.max(r, g, b), spread = max - Math.min(r, g, b);
  if (!(spread > GREY)) return "neutral";
  const turn = max === r ? ((g - b) / spread) % 6 : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4, hue = (turn * 60 + 360) % 360;
  if (hue < 18 || hue >= 325) return "danger";
  // Canvas has no yellow or orange. They take the colour of its own kind, so that they still stand apart from blue.
  if (hue < 70) return "accent";
  if (hue < 172) return "ok";
  return hue < 250 ? "progress" : "private";
}

/** A line's colour: a black or grey one is Canvas's usual line, which can be seen on either ground. */
export const strokeFor = (raw: unknown): Fill => { const f = fillFor(raw, CONNECTOR_STROKE); return f === "neutral" || f === "none" ? CONNECTOR_STROKE : f; };
/** The same colour as a plain `#rrggbb`, for a line drawn into a picture. */
export function plainColour(raw: unknown, otherwise: string): string {
  const rgb = typeof raw === "string" && raw.length <= 200 ? rgbOf(raw) : undefined;
  return rgb ? `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}` : otherwise;
}
