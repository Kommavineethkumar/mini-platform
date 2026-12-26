// How a drawing looks: the same on the page being drawn on, in the note and in the picture that is kept. The picture is always
// on white paper, so it reads in any program and in print; Notes itself draws it again for a dark window.
import { GRID, arrowHead, frameOf, type Box, type Colour, type Drawing, type Item, type Page, type Rect, type Stroke } from "./model";
import { withDrawing } from "./png";
import { packed } from "./model";

export interface Shades { paper: string; rule: string; of: Record<Colour, string> }
// Not the window's own colours: the kept picture has to look the same whatever Mini looks like. test/drawing.test.ts measures
// each of them on its paper (3:1, WCAG 1.4.11).
export const LIGHT: Shades = { paper: "#ffffff", rule: "#d9dbe3", of: { ink: "#1b1c21", grey: "#6f7280", red: "#d3302f", orange: "#dc6803", yellow: "#ad8600", green: "#1f8a4c", blue: "#2563d9", purple: "#8440c9" } };
export const DARK: Shades = { paper: "#1d1e23", rule: "#383a43", of: { ink: "#f2f2f5", grey: "#9a9dab", red: "#ff7b72", orange: "#ff9f4a", yellow: "#f2cc4d", green: "#5fd08a", blue: "#74a7ff", purple: "#c79bff" } };
/** A highlighter's own shades: it lies under the words and lines, which have to stay readable through it. */
const MARKS: Record<"light" | "dark", Record<Colour, string>> = {
  light: { ink: "#c9ccd6", grey: "#dfe1e8", red: "#ffc2be", orange: "#ffd6a6", yellow: "#fff07a", green: "#b9efc4", blue: "#bcdcff", purple: "#e3ccff" },
  dark: { ink: "#565a68", grey: "#41444f", red: "#74302f", orange: "#73470f", yellow: "#665600", green: "#1f5b38", blue: "#23457f", purple: "#553284" },
};
export const shadeOf = (c: Colour, dark: boolean, mark = false): string => (mark ? MARKS[dark ? "dark" : "light"][c] : (dark ? DARK : LIGHT).of[c]);

export const LETTERS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif';
export const LINE_HEIGHT = 1.3;
export const fontOf = (size: number): string => `500 ${size}px ${LETTERS}`;
/** The room words take, measured where they are drawn. */
export function roomFor(ctx: CanvasRenderingContext2D, text: string, size: number): { wd: number; ht: number } {
  ctx.save(); ctx.font = fontOf(size);
  const lines = text.split("\n"), wd = Math.max(...lines.map((l) => ctx.measureText(l).width), size / 2);
  ctx.restore();
  return { wd: Math.ceil(wd), ht: Math.ceil(lines.length * size * LINE_HEIGHT) };
}

type Dot = [x: number, y: number, r: number];
/** A hand's line as close dots on a smooth curve through its points, each as wide as the pen was pressed there. */
function curveOf(it: Stroke, gap: number): Dot[] {
  const p = it.p as number[], n = p.length / 3, out: Dot[] = [];
  const at = (i: number) => { const k = Math.max(0, Math.min(n - 1, i)) * 3; return [p[k] as number, p[k + 1] as number, (it.w / 2) * (0.4 + 1.2 * (p[k + 2] as number))] as Dot; };
  for (let i = 0; i < n - 1; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)], steps = Math.max(1, Math.min(40, Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / gap)));
    for (let s = 0; s < steps; s++) {
      const t = s / steps, t2 = t * t, t3 = t2 * t;
      const mix = (k: 0 | 1) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t3);
      out.push([mix(0), mix(1), b[2] + (c[2] - b[2]) * t]);
    }
  }
  out.push(at(n - 1));
  return out;
}

const outlines = new WeakMap<Item, Path2D>();
/** The pen's line as one shape: every dot and the piece to the next, all turned the same way, so nothing cancels where it crosses itself. */
function penPath(it: Stroke): Path2D {
  const kept = outlines.get(it);
  if (kept) return kept;
  const path = new Path2D(), dots = curveOf(it, 2.5);
  for (const [i, [x, y, r]] of dots.entries()) {
    path.moveTo(x + r, y);
    path.arc(x, y, r, 0, 2 * Math.PI);
    path.closePath();
    const next = dots[i + 1];
    if (!next) break;
    const [x2, y2, r2] = next, long = Math.hypot(x2 - x, y2 - y);
    if (long < 0.01) continue;
    const nx = -(y2 - y) / long, ny = (x2 - x) / long;
    path.moveTo(x - nx * r, y - ny * r);
    path.lineTo(x2 - nx * r2, y2 - ny * r2);
    path.lineTo(x2 + nx * r2, y2 + ny * r2);
    path.lineTo(x + nx * r, y + ny * r);
    path.closePath();
  }
  outlines.set(it, path);
  return path;
}
function markPath(it: Stroke): Path2D {
  const kept = outlines.get(it);
  if (kept) return kept;
  const path = new Path2D(), dots = curveOf(it, 4), first = dots[0];
  if (first) { path.moveTo(first[0], first[1]); if (dots.length === 1) path.lineTo(first[0] + 0.01, first[1]); }
  for (const [x, y] of dots.slice(1)) path.lineTo(x, y);
  outlines.set(it, path);
  return path;
}
function boxPath(it: Box): Path2D {
  const path = new Path2D();
  if (it.k === "ellipse") path.ellipse(it.x + it.wd / 2, it.y + it.ht / 2, it.wd / 2, it.ht / 2, 0, 0, 2 * Math.PI);
  else { const r = Math.min(6, it.wd / 2, it.ht / 2); if (typeof path.roundRect === "function") path.roundRect(it.x, it.y, it.wd, it.ht, r); else path.rect(it.x, it.y, it.wd, it.ht); }
  return path;
}

export function paintItem(ctx: CanvasRenderingContext2D, it: Item, dark: boolean): void {
  const shade = shadeOf(it.c, dark, it.k === "mark");
  ctx.fillStyle = ctx.strokeStyle = shade;
  ctx.lineWidth = it.w; ctx.lineCap = ctx.lineJoin = "round";
  if (it.k === "pen") ctx.fill(penPath(it));
  else if (it.k === "mark") ctx.stroke(markPath(it));
  else if (it.k === "text") {
    ctx.font = fontOf(it.w); ctx.textBaseline = "middle";
    for (const [i, line] of it.t.split("\n").entries()) ctx.fillText(line, it.x, it.y + (i + 0.5) * it.w * LINE_HEIGHT);
  } else if (it.k === "line" || it.k === "arrow") {
    ctx.beginPath(); ctx.moveTo(it.x1, it.y1); ctx.lineTo(it.x2, it.y2);
    if (it.k === "arrow") { const { left, right } = arrowHead(it); ctx.moveTo(left.x, left.y); ctx.lineTo(it.x2, it.y2); ctx.lineTo(right.x, right.y); }
    ctx.stroke();
  } else {
    const path = boxPath(it);
    if (it.fill) { ctx.save(); ctx.globalAlpha = dark ? 0.24 : 0.14; ctx.fill(path); ctx.restore(); }
    ctx.stroke(path);
  }
}

/** Highlighters first: whatever was drawn or written stays on top of them, in any order. */
export function paintItems(ctx: CanvasRenderingContext2D, items: readonly Item[], dark: boolean, seen?: Rect): void {
  const near = (it: Item) => !seen || !boxes(it) || meets(boxes(it) as Rect, seen);
  for (const it of items) if (it.k === "mark" && near(it)) paintItem(ctx, it, dark);
  for (const it of items) if (it.k !== "mark" && near(it)) paintItem(ctx, it, dark);
}
const kept = new WeakMap<Item, Rect>();
const boxes = (it: Item): Rect | undefined => {
  let b = kept.get(it);
  if (!b) { b = frameOf({ items: [it], page: "plain" }) ?? undefined; if (b) kept.set(it, b); }
  return b;
};
const meets = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The paper and what is printed on it, for the part `r` of the page. From far away every fourth line is left. */
export function paintPage(ctx: CanvasRenderingContext2D, page: Page, r: Rect, dark: boolean, zoom: number): void {
  const { paper, rule } = dark ? DARK : LIGHT;
  ctx.fillStyle = paper; ctx.fillRect(r.x, r.y, r.w, r.h);
  if (page === "plain") return;
  let step = GRID;
  while (step * zoom < 10) step *= 4;
  const thin = 1 / zoom, x0 = Math.ceil(r.x / step) * step, y0 = Math.ceil(r.y / step) * step;
  ctx.fillStyle = rule;
  if (page === "dots") {
    const s = Math.max(1.8, 1.6 / zoom);
    ctx.beginPath();
    for (let y = y0; y < r.y + r.h; y += step) for (let x = x0; x < r.x + r.w; x += step) { ctx.moveTo(x + s / 1.6, y); ctx.arc(x, y, s / 1.6, 0, 2 * Math.PI); }
    ctx.fill();
    return;
  }
  for (let y = y0; y < r.y + r.h; y += step) ctx.fillRect(r.x, y - thin / 2, r.w, thin);
  if (page === "squares") for (let x = x0; x < r.x + r.w; x += step) ctx.fillRect(x - thin / 2, r.y, thin, r.h);
}

/** Dots a picture has at most, and on one side: what every window can still draw. */
const MOST_DOTS = 12_000_000, MOST_SIDE = 6_000;
export const sharpness = (r: Rect): number => Math.min(2, MOST_SIDE / Math.max(r.w, r.h), Math.sqrt(MOST_DOTS / (r.w * r.h)));

async function pictureOf(d: Drawing, dark: boolean): Promise<{ blob: Blob; frame: Rect } | null> {
  const frame = frameOf(d);
  if (!frame) return null;
  const s = sharpness(frame), canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(frame.w * s)); canvas.height = Math.max(1, Math.round(frame.h * s));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(s, 0, 0, s, -frame.x * s, -frame.y * s);
  paintPage(ctx, d.page, frame, dark, 1);
  paintItems(ctx, d.items, dark);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/png"));
  return blob && { blob, frame };
}

/** The picture a note keeps: on white, with what was drawn inside it. Null when nothing was drawn or it cannot be made. */
export async function keptPicture(d: Drawing): Promise<Blob | null> {
  const made = await pictureOf(d, false);
  if (!made) return null;
  return new Blob([withDrawing(new Uint8Array(await made.blob.arrayBuffer()), { drawing: packed(d), w: made.frame.w, h: made.frame.h })], { type: "image/png" });
}
/** The same drawing for a dark window. */
export const darkPicture = async (d: Drawing): Promise<Blob | null> => (await pictureOf(d, true))?.blob ?? null;
