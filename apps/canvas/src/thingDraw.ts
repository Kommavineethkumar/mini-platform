// How a card of another app's thing looks (things.ts): quiet paper with a hairline edge, the title in up to two lines, one muted line,
// and at the foot a small badge with the app's icon and name and, on the right, how the thing is now. Colour carries nothing but
// "Done", which its words and tick say too. One drawing, as SVG text: the canvas reads it with the board kit's `readSvg`, as it does
// a session board's cards (cards.ts), and an exported picture writes it as it is.
import { readSvg } from "@mini/boardkit/paint";
import { ICONS } from "@mini/kit";
import type { Palette } from "./render";
import { wrapLines, type TextMeasure } from "./textLayout";
import { thingFace, THINGS, type Thing, type ThingFace, type ThingState } from "./things";
import type { BoxShape } from "./model";

/** How the things on the open board are now, by `thingKey`. A picture drawn without it shows only what the board itself holds. */
export interface ThingsNow { shared: boolean; states: ReadonlyMap<string, ThingState> }

type Measure = (text: string, px: number, weight: number) => number;
/** Below this zoom the words are too small to read: the paper, the badge and a bar where the title is. */
const WORDS_ZOOM = 0.3;
/** The corners of a card, as a session board's cards have them. */
export const THING_ROUND = 18;
const PAD = 14, TITLE = { px: 15, line: 20, weight: 600, most: 2 }, LINE = { px: 12.5, line: 18 }, FOOT = 20, BADGE = 20, SMALL = 11.5, GAP = 6;

const esc = (s: string): string => s.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const n = (v: number): string => String(Math.round(v * 100) / 100);
/** A colour as a `fill` or `stroke`, at a share of its strength: an older viewer reads no colour with its opacity in it. */
function ink(attr: "fill" | "stroke", color: string, share = 1): string {
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})$/i.exec(color), alpha = share * (hex ? Number.parseInt(hex[2] as string, 16) / 255 : 1);
  return `${attr}="${hex ? `#${hex[1]}` : esc(color)}"${alpha < 1 ? ` ${attr}-opacity="${n(alpha)}"` : ""}`;
}
/** The longest start of a text that fits with "…" after it, or all of it. */
function fitted(text: string, width: number, measure: (t: string) => number): string {
  if (measure(text) <= width) return text;
  const chars = [...text];
  let lo = 0, hi = chars.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (measure(`${chars.slice(0, mid).join("")}…`) <= width) lo = mid; else hi = mid - 1; }
  return lo ? `${chars.slice(0, lo).join("").trimEnd()}…` : "";
}
/** An icon of the kit with its corner at x, y: its lines carry their own colour, as nothing round them can. */
const icon = (name: string, x: number, y: number, size: number, color: string): string =>
  `<g transform="translate(${n(x)} ${n(y)}) scale(${n(size / 24)})">${(ICONS[name] ?? "").replace(/<(path|rect|circle|ellipse)\b/g, `<$1 fill="none" ${ink("stroke", color)} stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`)}</g>`;

/** The card as SVG elements with its corner at the origin. `words` false: too small to read. */
export function thingSvg(face: ThingFace, s: Pick<BoxShape, "w" | "h" | "fill">, pal: Palette, measure: Measure, words = true): string {
  const { w, h } = s, inner = w - PAD * 2, tinted = s.fill !== "neutral" && s.fill !== "none", row = THINGS[face.kind];
  const text = (t: string, x: number, base: number, px: number, color: string, weight = 400) =>
    `<text x="${n(x)}" y="${n(base)}" font-family="${esc(pal.font)}" font-size="${px}" font-weight="${weight}" ${ink("fill", color)} xml:space="preserve">${esc(t)}</text>`;
  const box = (x: number, y: number, bw: number, bh: number, r: number, paint: string) => `<rect x="${n(x)}" y="${n(y)}" width="${n(bw)}" height="${n(bh)}" rx="${n(Math.min(r, bw / 2, bh / 2))}" ${paint}/>`;
  const round = Math.min(THING_ROUND, h / 3);
  const out = [
    // A colour the person gave the card is a see-through wash, so it lies on the card's own paper.
    ...(tinted ? [box(0, 0, w, h, round, ink("fill", pal.ground))] : []),
    box(0.5, 0.5, Math.max(0, w - 1), Math.max(0, h - 1), round, `${ink("fill", pal.fills[tinted ? s.fill : "neutral"].fill)} ${ink("stroke", pal.fills[tinted ? s.fill : "neutral"].stroke, 0.55)} stroke-width="1"${face.gone ? ' stroke-dasharray="6 4"' : ""}`),
  ];
  const foot = h >= PAD * 2 + TITLE.line + FOOT ? h - PAD - FOOT + 2 : null, titleInk = face.gone ? pal.muted : pal.ink;
  if (foot !== null) out.push(box(PAD, foot, BADGE, BADGE, 6, ink("fill", pal.ink, 0.07)));
  if (!words) {
    out.push(box(PAD, PAD + 4, inner * 0.7, 10, 5, ink("fill", titleInk, 0.4)));
    return out.join("");
  }
  const room = (foot ?? h - PAD / 2) - PAD, wide = (t: string) => measure(t, TITLE.px, TITLE.weight);
  // The title takes a second line only where the muted one still has its own.
  const most = Math.max(1, Math.min(TITLE.most, Math.floor((room - (face.line ? LINE.line : 0)) / TITLE.line)));
  const wrapped = wrapLines(face.title, inner, wide), lines = wrapped.slice(0, most);
  if (wrapped.length > most) lines[most - 1] = wrapped.slice(most - 1).join(" ");
  lines.forEach((l, i) => { out.push(text(fitted(l, inner, wide), PAD, PAD + TITLE.line * i + 15, TITLE.px, titleInk, TITLE.weight)); });
  const under = PAD + TITLE.line * lines.length;
  if (face.line && under + LINE.line <= PAD + room) out.push(text(fitted(face.line, inner, (t) => measure(t, LINE.px, 400)), PAD, under + 14, LINE.px, pal.muted));
  if (foot === null) return out.join("");
  out.push(icon(row.icon, PAD + 4, foot + 4, BADGE - 8, pal.muted));
  let right = w - PAD;
  if (face.pill) {
    const { done } = face.pill, tick = done ? 14 : 0, fits = inner - BADGE - GAP - 16 - tick;
    const words = fitted(face.pill.text, fits, (t) => measure(t, SMALL, 500)), pw = measure(words, SMALL, 500) + 16 + tick;
    if (words) {
      right -= pw;
      out.push(box(right, foot, pw, FOOT, FOOT / 2, done ? ink("fill", pal.fills.ok.fill) : ink("fill", pal.ink, 0.07)));
      if (done) out.push(icon("check", right + 7, foot + 4, 12, pal.fills.ok.stroke));
      out.push(text(words, right + 8 + tick, foot + 14, SMALL, pal.ink, 500));
      right -= GAP;
    }
  }
  const at = PAD + BADGE + GAP, app = fitted(row.appName, right - at, (t) => measure(t, SMALL, 400));
  // Half a name says nothing: beside a long state there is only the icon.
  if (app === row.appName) out.push(text(app, at, foot + 14, SMALL, pal.muted));
  return out.join("");
}

const drawings = new WeakMap<Thing, { key: string; state: ThingState | undefined; pal: Palette; paint: (g: CanvasRenderingContext2D) => void }>();
/** Draws the card with its corner at the context's origin. False when this browser cannot, and then the plain box with its title is drawn. */
export function drawThing(g: CanvasRenderingContext2D, t: Thing, state: ThingState | undefined, s: Pick<BoxShape, "w" | "h" | "fill">, pal: Palette, zoom: number): boolean {
  if (typeof Path2D === "undefined" || s.w < 60 || s.h < 32) return false;
  const words = zoom >= WORDS_ZOOM, key = `${s.w}|${s.h}|${s.fill}|${words}`;
  let made = drawings.get(t);
  if (made?.key !== key || made.state !== state || made.pal !== pal) {
    const measure: Measure = (text, px, weight) => { g.font = `${weight} ${px}px ${pal.font}`; return g.measureText(text).width; };
    made = { key, state, pal, paint: readSvg(thingSvg(thingFace(t, state), s, pal, measure, words)) };
    drawings.set(t, made);
  }
  made.paint(g);
  return true;
}

/** The card for an exported picture. Everything someone wrote is escaped. */
export const thingMarkup = (t: Thing, state: ThingState | undefined, s: Pick<BoxShape, "w" | "h" | "fill">, cx: { palette: Palette; text: TextMeasure }): string =>
  thingSvg(thingFace(t, state), s, cx.palette, (text, px, weight) => cx.text.width(text, px) * (weight >= 500 ? 1.06 : 1));
