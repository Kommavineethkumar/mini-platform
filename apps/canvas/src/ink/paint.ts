// How a stroke looks: on the board, on its way there, half rubbed out, and in an exported SVG, all by the same line (ink.ts `trace`).
//
// A highlighter goes behind words without being moved behind anything: it darkens what is under it as ink on paper does (it lightens
// it in the dark theme), so dark words on a light board keep their full strength while the ground, a sticky's paper or a shape's fill
// takes the colour.
import type { BoxShape, Fill, Rect } from "../model";
import type { Palette } from "../render";
import { fitInk, trace, varies, type FitInk, type InkPt, type Pen } from "./ink";

/** How much of its colour a highlighter leaves. */
export const MARKER_ALPHA = 0.36;
/** How strongly a drawing shows that goes once the eraser is let go. */
export const GOING_ALPHA = 0.18;
/** A line is never thinner than this on screen, so a drawing seen from far away does not break up. */
const LEAST = 0.6;

/** A stroke on its way: where its points are measured from, and how it is drawn. */
export interface HeldStroke extends FitInk { x: number; y: number; stroke: Fill }

type Colours = Pick<Palette, "fills" | "ink">;
/** The colour of a drawing: neutral is the ink words are in, not the faint line of a neutral shape. */
export const inkColour = (stroke: Fill, pal: Colours): string | undefined => (stroke === "neutral" ? pal.ink : stroke === "none" ? undefined : pal.fills[stroke]?.stroke);
const blend = (pal: Pick<Palette, "dark">) => (pal.dark ? "screen" : "multiply");

const penOn = (g: Pick<CanvasRenderingContext2D, "moveTo" | "lineTo" | "bezierCurveTo" | "arc" | "closePath">): Pen => ({
  moveTo: (x, y) => g.moveTo(x, y), lineTo: (x, y) => g.lineTo(x, y), bezierCurveTo: (ax, ay, bx, by, x, y) => g.bezierCurveTo(ax, ay, bx, by, x, y),
  dot: (x, y, r) => { g.moveTo(x + r, y); g.arc(x, y, r, 0, Math.PI * 2); g.closePath(); }, closePath: () => g.closePath(),
});

/** The path of a stroke that does not change is worked out once: a board of writing is drawn many times over. */
const paths = new WeakMap<FitInk, Path2D>();

function paintLine(g: CanvasRenderingContext2D, fit: FitInk, colour: string, pal: Palette, zoom: number, keep: boolean) {
  g.save();
  if (fit.marker) { g.globalAlpha = (typeof g.globalAlpha === "number" ? g.globalAlpha : 1) * MARKER_ALPHA; g.globalCompositeOperation = blend(pal); }
  g.lineCap = fit.marker ? "square" : "round"; g.lineJoin = "round"; g.lineWidth = Math.max(fit.nib, LEAST / zoom);
  g.strokeStyle = g.fillStyle = colour;
  let path = keep ? paths.get(fit) : undefined;
  if (!path && keep && typeof Path2D === "function") { path = new Path2D(); trace(penOn(path), fit); paths.set(fit, path); }
  if (path) { if (varies(fit.pts)) g.fill(path); else g.stroke(path); }
  else { g.beginPath(); trace(penOn(g), fit); if (varies(fit.pts)) g.fill(); else g.stroke(); }
  g.restore();
}

/** A drawing on the board, from its own top-left corner. One whose ink does not read is a faint box, so it can still be found and deleted. */
export function drawInk(g: CanvasRenderingContext2D, s: BoxShape, pal: Palette, zoom: number): void {
  const fit = fitInk(s), colour = inkColour(s.stroke, pal);
  if (fit && colour) { paintLine(g, fit, colour, pal, zoom, true); return; }
  if (fit) return;
  g.lineWidth = 1 / zoom; g.strokeStyle = pal.muted;
  g.setLineDash([4 / zoom, 3 / zoom]);
  g.strokeRect(0, 0, s.w, s.h);
  g.setLineDash([]);
}

/** What an eraser in hand has left of a drawing. */
export function drawParts(g: CanvasRenderingContext2D, s: BoxShape, parts: readonly (readonly InkPt[])[], pal: Palette, zoom: number): void {
  const fit = fitInk(s), colour = inkColour(s.stroke, pal);
  if (fit && colour) for (const pts of parts) paintLine(g, { ...fit, pts }, colour, pal, zoom, false);
}

/** A stroke on its way to the board, over what is there. */
export function drawHeld(g: CanvasRenderingContext2D, st: HeldStroke, pal: Palette, zoom: number): void {
  const colour = inkColour(st.stroke, pal);
  if (!colour) return;
  g.save();
  g.translate(st.x, st.y);
  paintLine(g, st, colour, pal, zoom, false);
  g.restore();
}

const num = (n: number) => String(Math.round(n * 100) / 100);
/** What the export writes for a colour (the canvas's own, never anything a board holds), safe inside an attribute. */
const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** The path of a stroke whose corner is at `at`, as SVG writes it. */
export function inkPath(fit: FitInk, at: { x: number; y: number }): string {
  let d = "";
  const p = (x: number, y: number) => `${num(at.x + x)} ${num(at.y + y)}`;
  trace({
    moveTo: (x, y) => { d += `M${p(x, y)}`; }, lineTo: (x, y) => { d += `L${p(x, y)}`; }, bezierCurveTo: (ax, ay, bx, by, x, y) => { d += `C${p(ax, ay)} ${p(bx, by)} ${p(x, y)}`; },
    dot: (x, y, r) => { const k = num(r); d += `M${p(x + r, y)}A${k} ${k} 0 1 1 ${p(x - r, y)}A${k} ${k} 0 1 1 ${p(x + r, y)}Z`; }, closePath: () => { d += "Z"; },
  }, fit);
  return d;
}

/** A drawing in an exported SVG. */
export function inkMarkup(s: BoxShape, box: Rect, pal: Palette): string[] {
  const fit = fitInk(s), colour = inkColour(s.stroke, pal);
  if (!fit || !colour) return [];
  // An eight-digit colour is not one every reader of SVG knows.
  const hex = /^(#[0-9a-f]{6})([0-9a-f]{2})$/i.exec(colour), alpha = (hex?.[2] ? Number.parseInt(hex[2], 16) / 255 : 1) * (fit.marker ? MARKER_ALPHA : 1), paint = attr(hex?.[1] ?? colour);
  const look = `${alpha < 1 ? ` opacity="${num(alpha)}"` : ""}${fit.marker ? ` style="mix-blend-mode:${blend(pal)}"` : ""}`;
  const d = inkPath(fit, box);
  return [varies(fit.pts) ? `<path d="${d}" fill="${paint}"${look}/>`
    : `<path d="${d}" fill="none" stroke="${paint}" stroke-width="${num(fit.nib)}" stroke-linecap="${fit.marker ? "square" : "round"}" stroke-linejoin="round"${look}/>`];
}
