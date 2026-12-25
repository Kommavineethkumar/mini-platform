// How a page on a board is drawn (docs/design/canvas-pages.md): its picture, as sharp as its size on the screen asks for, its name
// above it where it is large enough to read, and a thin line round the one the person is at. Without a picture it is a quiet card with
// its site and its title: that is also all that an export, a teammate or an agent ever sees of it.
import type { BoxShape, Shape } from "../model";
import type { Palette } from "../render";
import type { BoardPage } from "./page";
import type { Known, Picture, Size } from "./shots";

export interface PagesNow {
  picture: (url: string, size: Size) => Picture | null;
  known: (url: string) => Known | null;
  turned: (url: string) => { from: Picture | null; at: number } | null;
  /** The page the person is at, as the board has it. */
  at: Shape | null;
  /** It is being opened. */
  opening: boolean;
  /** Its picture is being taken now. */
  under: (url: string) => boolean;
  reduced: boolean;
  now: number;
  /** Set while drawing: something is still changing, so another frame is needed. */
  moving: boolean;
}
/** A picture comes in, and one gives way to the next, in this long. */
export const COME_MS = 240, TURN_MS = 160;
const NAME = 12, ROUND = 3;

const cut = (g: CanvasRenderingContext2D, text: string, w: number): string => {
  if (g.measureText(text).width <= w) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (g.measureText(`${text.slice(0, mid)}…`).width <= w) lo = mid; else hi = mid - 1; }
  return lo ? `${text.slice(0, lo).trimEnd()}…` : "";
};
const lay = (g: CanvasRenderingContext2D, p: Picture, s: BoxShape) => {
  // As wide as the card, from the top: a card made taller than its picture shows its paper under it.
  const h = (p.height * s.w) / p.width;
  if (h <= s.h + 0.5) g.drawImage(p, 0, 0, s.w, h); else g.drawImage(p, 0, 0, p.width, (p.height * s.h) / h, 0, 0, s.w, s.h);
};

/** Draws the card in its own space: its corner is the origin. */
export function drawPage(g: CanvasRenderingContext2D, page: BoardPage, s: BoxShape, pal: Palette, zoom: number, dpr: number, look: PagesNow | null): void {
  const px = s.w * zoom, wide = px * dpr, r = Math.min(ROUND / zoom, s.w / 20), known = look?.known(page.url) ?? null;
  const size: Size = wide <= 220 ? "tiny" : wide <= 820 ? "middle" : "near", p = look?.picture(page.url, size) ?? null, turned = look?.turned(page.url) ?? null;
  const frame = () => { g.beginPath(); if (typeof g.roundRect === "function") g.roundRect(0, 0, s.w, s.h, r); else g.rect(0, 0, s.w, s.h); };
  g.save();
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = wide <= 220 ? "low" : wide <= 820 ? "medium" : "high";
  frame();
  g.fillStyle = pal.fills.neutral.fill;
  g.fill();
  const age = look && turned && !look.reduced ? look.now - turned.at : Infinity, from = turned?.from ?? null, over = from ? TURN_MS : COME_MS, k = age >= over ? 1 : Math.max(0, 1 - (1 - age / over) ** 3);
  if (p) {
    g.save(); g.clip();
    const alpha = g.globalAlpha;
    if (k < 1 && look) { look.moving = true; if (from && from.width > 0) lay(g, from, s); g.globalAlpha = alpha * k; }
    lay(g, p, s);
    g.restore();
  }
  if ((!p || k < 1) && px >= 90) {
    // Its site and its name, in its middle. On a picture that is coming in they leave as it comes.
    g.save();
    if (p && !from) g.globalAlpha *= 1 - k;
    if (!p || !from) {
      const u = 1 / zoom, big = Math.min(17, Math.max(9, px / 22)) * u, small = Math.min(12, Math.max(8, px / 32)) * u, w = s.w - 32 * u;
      g.textAlign = "center"; g.textBaseline = "middle";
      g.fillStyle = pal.ink; g.font = `500 ${big}px ${pal.font}`;
      g.fillText(cut(g, known?.title ?? page.title, w), s.w / 2, s.h / 2 - small * 0.7);
      g.fillStyle = pal.muted; g.font = `${small}px ${pal.font}`;
      g.fillText(cut(g, known?.gone ?? (known?.door ? `${page.site} asks you to sign in` : page.site), w), s.w / 2, s.h / 2 + big * 0.8);
    }
    g.restore();
  }
  const at = !!look && look.at === s;
  frame();
  g.lineWidth = (at ? 1.5 : 1) / zoom;
  if (px >= 12) {
    g.save();
    // Just outside its edge: a working page lies on all of the card.
    if (at) { const o = 1 / zoom; g.beginPath(); g.rect(-o, -o, s.w + 2 * o, s.h + 2 * o); g.strokeStyle = pal.accent; g.lineWidth = 2 / zoom; } else { g.strokeStyle = pal.ink; g.globalAlpha *= 0.14; }
    g.stroke();
    g.restore();
  }
  // Its name above it, at one size whatever the zoom. The page the person is at has its bar there.
  if (!at && px >= 150) {
    const u = 1 / zoom;
    g.font = `${NAME * u}px ${pal.font}`; g.textBaseline = "alphabetic"; g.textAlign = "left";
    g.fillStyle = pal.muted;
    const site = px >= 260 && known?.title ? page.site : "", sw = site ? g.measureText(site).width + 12 * u : 0;
    g.fillText(cut(g, known?.title ?? page.title, s.w - sw), 0, -8 * u);
    if (site) { g.textAlign = "right"; g.fillText(site, s.w, -8 * u); }
  }
  if (known?.gone && p && px >= 150) {
    const u = 1 / zoom, text = known.gone;
    g.font = `${11 * u}px ${pal.font}`;
    const w = g.measureText(text).width + 16 * u, h = 22 * u;
    g.fillStyle = pal.fills.neutral.fill; g.fillRect(8 * u, s.h - h - 8 * u, w, h);
    g.fillStyle = pal.muted; g.textAlign = "left"; g.textBaseline = "middle"; g.fillText(text, 16 * u, s.h - h / 2 - 8 * u);
  }
  g.restore();
}
