// How a card of another app's thing looks (things.ts): quiet paper with a hairline edge, three lines of words (a long title takes two of
// them, else the muted ones under it do), and at the foot a small badge with its icon, the app it opens in and, on the right, how
// the thing is now, or in plain words when it was edited. Colour carries nothing but "Done" and "Overdue", which the words say too.
// Zoomed out, the title alone, larger, and then a bar in its place. One drawing, as SVG text: the canvas reads it with the board kit's `readSvg`, as it does
// a session board's cards (cards.ts), and an exported picture writes it as it is.
import { readSvg } from "@mini/boardkit/paint";
import { ICONS } from "@mini/kit";
import type { Palette } from "./render";
import { wrapLines, type TextMeasure } from "./textLayout";
import { thingFace, type Offered, type Thing, type ThingFace, type ThingState } from "./things";
import type { BoxShape } from "./model";

/** How the things on the open board are now, by `thingKey`. A picture drawn without it shows only what the board itself holds. */
export interface ThingsNow { shared: boolean; states: ReadonlyMap<string, ThingState>; /** What is installed, which says where a file opens. */ offered?: Offered }

type Measure = (text: string, px: number, weight: number) => number;
/**
 * How a card is drawn, by zoom: whole; below `WHOLE_ZOOM` its title alone, in letters that stay about 11 pixels on the screen; and below the
 * last of `TITLES` a bar where the title is. A level is one drawing for all its zooms, so nothing in it moves while the board zooms.
 */
const WHOLE_ZOOM = 0.55;
const TITLES: readonly { from: number; px: number }[] = [{ from: 0.45, px: 22 }, { from: 0.36, px: 27 }, { from: 0.28, px: 34 }, { from: 0.22, px: 44 }];
/** The size of the letters of the title alone, 0 for no words, or null for the whole card. */
export type Level = number | null;
export const levelAt = (zoom: number): Level => (zoom >= WHOLE_ZOOM ? null : TITLES.find((t) => zoom >= t.from)?.px ?? 0);
/** The corners of a card, as a session board's cards have them. */
export const THING_ROUND = 18;
const PAD = 14, TITLE = { px: 15, line: 20, weight: 600, most: 2 }, LINE = { px: 12.5, line: 18, most: 2 }, FOOT = 20, FAR = 10, BADGE = 20, SMALL = 11.5, GAP = 6;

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

/** A text in at most `most` lines, the last one ending in "…" when there is more. */
function cutLines(text: string, most: number, width: number, wide: (t: string) => number): string[] {
  if (most < 1) return [];
  const wrapped = wrapLines(text, width, wide, width), lines = wrapped.slice(0, most);
  if (wrapped.length > most) lines[most - 1] = wrapped.slice(most - 1).join(" ");
  return lines.map((l) => fitted(l, width, wide)).filter(Boolean);
}

/** The card as SVG elements with its corner at the origin, as it is drawn at this level: whole unless said. */
export function thingSvg(face: ThingFace, s: Pick<BoxShape, "w" | "h" | "fill">, pal: Palette, measure: Measure, level: Level = null): string {
  const { w, h } = s, inner = w - PAD * 2, tinted = s.fill !== "neutral" && s.fill !== "none";
  const text = (t: string, x: number, base: number, px: number, color: string, weight = 400) =>
    `<text x="${n(x)}" y="${n(base)}" font-family="${esc(pal.font)}" font-size="${px}" font-weight="${weight}" ${ink("fill", color)} xml:space="preserve">${esc(t)}</text>`;
  const box = (x: number, y: number, bw: number, bh: number, r: number, paint: string) => `<rect x="${n(x)}" y="${n(y)}" width="${n(bw)}" height="${n(bh)}" rx="${n(Math.min(r, bw / 2, bh / 2))}" ${paint}/>`;
  const round = Math.min(THING_ROUND, h / 3), titleInk = face.gone ? pal.muted : pal.ink;
  const out = [
    // A colour the person gave the card is a see-through wash, so it lies on the card's own paper.
    ...(tinted ? [box(0, 0, w, h, round, ink("fill", pal.ground))] : []),
    box(0.5, 0.5, Math.max(0, w - 1), Math.max(0, h - 1), round, `${ink("fill", pal.fills[tinted ? s.fill : "neutral"].fill)} ${ink("stroke", pal.fills[tinted ? s.fill : "neutral"].stroke, 0.55)} stroke-width="1"${face.gone ? ' stroke-dasharray="6 4"' : ""}`),
  ];
  if (level === 0) {
    // Too small for words: a bar where the title is, and the badge as large as the rest allows.
    const bar = Math.min(18, h * 0.16), badge = Math.min(h - PAD * 2 - bar - FAR, inner);
    out.push(box(PAD, PAD, inner * 0.8, bar, bar / 2, ink("fill", titleInk, 0.4)));
    if (badge >= BADGE) out.push(box(PAD, h - PAD - badge, badge, badge, badge * 0.3, ink("fill", pal.ink, 0.07)), icon(face.icon, PAD + badge * 0.2, h - PAD - badge * 0.8, badge * 0.6, pal.muted));
    return out.join("");
  }
  if (level !== null) {
    const line = Math.round(level * 1.15), mark = Math.max(BADGE, Math.round(level * 0.8)), wide = (t: string) => measure(t, level, TITLE.weight), room = h - FAR * 2;
    // The icon gives way before the title's one line does.
    const marked = room >= line + mark, most = Math.max(1, Math.floor((room - (marked ? mark : 0)) / line));
    cutLines(face.title, most, w - FAR * 2 - 4, wide).forEach((l, i) => { out.push(text(l, FAR + 2, FAR + line * i + level * 0.9, level, titleInk, TITLE.weight)); });
    if (marked) out.push(icon(face.icon, FAR + 2, h - FAR - mark, mark, pal.muted));
    return out.join("");
  }
  const foot = h >= PAD * 2 + TITLE.line + FOOT ? h - PAD - FOOT + 2 : null;
  if (foot !== null) out.push(box(PAD, foot, BADGE, BADGE, 6, ink("fill", pal.ink, 0.07)));
  const room = (foot ?? h - PAD / 2) - PAD, thin = (t: string) => measure(t, LINE.px, 400);
  // The title takes a second line only where the muted words still have one, and they take a second only where it did not.
  const title = cutLines(face.title, Math.max(1, Math.min(TITLE.most, Math.floor((room - (face.line ? LINE.line : 0)) / TITLE.line))), inner, (t) => measure(t, TITLE.px, TITLE.weight));
  title.forEach((l, i) => { out.push(text(l, PAD, PAD + TITLE.line * i + 15, TITLE.px, titleInk, TITLE.weight)); });
  const under = PAD + TITLE.line * title.length, late = face.late?.length ?? 0;
  if (face.line) cutLines(face.line, Math.min(title.length > 1 ? 1 : LINE.most, Math.floor((PAD + room - under) / LINE.line)), inner, thin).forEach((l, i) => {
    const y = under + LINE.line * i + 14, first = i ? "" : l.slice(0, late), rest = l.slice(first.length);
    if (first) out.push(text(first, PAD, y, LINE.px, pal.danger ?? pal.ink));
    if (rest) out.push(text(rest, PAD + (first ? thin(first) : 0), y, LINE.px, pal.muted));
  });
  if (foot === null) return out.join("");
  out.push(icon(face.icon, PAD + 4, foot + 4, BADGE - 8, pal.muted));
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
  } else if (face.when) {
    // Whole or not at all: half of when says nothing.
    const wide = measure(face.when, SMALL, 400);
    if (wide <= inner - BADGE - GAP) { right -= wide; out.push(text(face.when, right, foot + 14, SMALL, pal.muted)); right -= GAP; }
  }
  const at = PAD + BADGE + GAP, app = fitted(face.app, right - at, (t) => measure(t, SMALL, 400));
  // Half a name says nothing: beside a long state there is only the icon.
  if (app === face.app) out.push(text(app, at, foot + 14, SMALL, pal.muted));
  return out.join("");
}

/** The drawings of one card as its thing is now, one for each level it was seen at. */
interface Made { key: string; state: ThingState | undefined; pal: Palette; offered: Offered; at: Map<Level, (g: CanvasRenderingContext2D) => void> }
const drawings = new WeakMap<Thing, Made>();
/** Draws the card with its corner at the context's origin. False when this browser cannot, and then the plain box with its title is drawn. */
export function drawThing(g: CanvasRenderingContext2D, t: Thing, state: ThingState | undefined, s: Pick<BoxShape, "w" | "h" | "fill">, pal: Palette, zoom: number, offered: Offered = null): boolean {
  if (typeof Path2D === "undefined" || s.w < 60 || s.h < 32) return false;
  const level = levelAt(zoom), key = `${s.w}|${s.h}|${s.fill}`;
  let made = drawings.get(t);
  if (made?.key !== key || made.state !== state || made.pal !== pal || made.offered !== offered) { made = { key, state, pal, offered, at: new Map() }; drawings.set(t, made); }
  let paint = made.at.get(level);
  if (!paint) {
    const measure: Measure = (text, px, weight) => { g.font = `${weight} ${px}px ${pal.font}`; return g.measureText(text).width; };
    paint = readSvg(thingSvg(thingFace(t, state, offered), s, pal, measure, level));
    made.at.set(level, paint);
  }
  paint(g);
  return true;
}

/** The card for an exported picture. Everything someone wrote is escaped. */
export const thingMarkup = (t: Thing, state: ThingState | undefined, s: Pick<BoxShape, "w" | "h" | "fill">, cx: { palette: Palette; text: TextMeasure }, offered: Offered = null): string =>
  thingSvg(thingFace(t, state, offered), s, cx.palette, (text, px, weight) => cx.text.width(text, px) * (weight >= 500 ? 1.06 : 1));
