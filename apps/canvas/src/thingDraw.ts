// How a card of another app's thing looks (things.ts): quiet paper with a hairline edge, three lines of words (a long title takes two of
// them, else the muted ones under it do), and at the foot a small badge with its icon, the app it opens in and, on the right, how
// the thing is now, or in plain words when it was edited. Colour carries nothing but "Done" and "Overdue", which the words say too.
// A large card shows what is inside between the two (thingInside.ts, thingBody.ts), and a picture takes the card with its name under it.
// Zoomed out, the title alone, larger, and then a bar in its place. One drawing, as SVG text: the canvas reads it with the board kit's `readSvg`, as it does
// a session board's cards (cards.ts), and an exported picture writes it as it is.
import { readSvg } from "@mini/boardkit/paint";
import type { Palette } from "./render";
import type { TextMeasure } from "./textLayout";
import { barsSvg, bodySvg, FOOT, FRAME, goodSize, LINE, OVER, PAD, TITLE, UNDER_PICTURE } from "./thingBody";
import { largeEnough, type Inside, type InsidePicture } from "./thingInside";
import { box, cutLines, esc, fitted, icon, ink, n, textAt, type Measure } from "./thingPen";
import { warnFill } from "./workCards";
import { thingFace, type Offered, type Thing, type ThingFace, type ThingState } from "./things";
import type { BoxShape, Rect } from "./model";

/** How the things on the open board are now, by `thingKey`. A picture drawn without it shows only what the board itself holds. */
export interface ThingsNow { shared: boolean; states: ReadonlyMap<string, ThingState>; /** What is installed, which says where a file opens. */ offered?: Offered; /** What is inside those whose card is large enough to show it, by the same key. */ inside?: ReadonlyMap<string, Inside> }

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
const FAR = 10, BADGE = 20, SMALL = 11.5, GAP = 6;

/** What a card of this size shows of what is inside, or undefined: nothing in a small one, nor of a thing that is gone. */
const shownInside = (face: ThingFace, s: Pick<BoxShape, "w" | "h">, inside: Inside | undefined): Inside | undefined => (inside && !face.gone && largeEnough(s) ? inside : undefined);
/** Whether the card is laid out as a picture's: the picture, or the place kept for it. */
const pictured = (inside: Inside | undefined): boolean => inside?.is === "picture" || inside?.is === "coming";
/** The words of the card round what is inside: a note's first words are not said twice, and a picture has its name and the foot alone. */
/** What is inside: read for a large card, or, for the Agent's, what came with how it is now. */
const insideOf = (state: ThingState | undefined, inside: Inside | undefined): Inside | undefined => inside ?? (state?.is === "known" ? state.inside : undefined);
const faceWith = (t: Thing, state: ThingState | undefined, offered: Offered, s: Pick<BoxShape, "w" | "h">, inside: Inside | undefined): ThingFace => {
  const face = thingFace(t, state, offered), shown = shownInside(face, s, inside), unread = state?.is === "unread";
  if (pictured(shown)) return { ...face, line: "", ...(unread ? { when: face.line } : {}) };
  if (shown && shown.is !== "none" && state?.is === "known" && state.brief !== undefined) return { ...face, line: state.brief };
  return shown && shown.is !== "none" && t.kind === "note" && !unread ? { ...face, line: "" } : face;
};
/** Where a picture stands in its card: whole, in the middle of its room, and never more than twice its size. */
export function pictureAt(p: Pick<InsidePicture, "w" | "h">, s: Pick<BoxShape, "w" | "h">, level: Level): { room: Rect; at: Rect } {
  const room = { x: FRAME, y: FRAME, w: s.w - FRAME * 2, h: s.h - FRAME - (level === null ? UNDER_PICTURE : FRAME) }, by = p.w && p.h ? Math.min(room.w / p.w, room.h / p.h, 2) : 0, w = p.w * by, h = p.h * by;
  return { room, at: { x: room.x + (room.w - w) / 2, y: room.y + (room.h - h) / 2, w, h } };
}
const PICTURE_ROUND = THING_ROUND - FRAME;

/** The card as SVG elements with its corner at the origin, as it is drawn at this level: whole unless said. */
export function thingSvg(face: ThingFace, s: Pick<BoxShape, "w" | "h" | "fill">, pal: Palette, measure: Measure, level: Level = null, inside?: Inside): string {
  const { w, h } = s, inner = w - PAD * 2, tinted = s.fill !== "neutral" && s.fill !== "none";
  const text = (t: string, x: number, base: number, px: number, color: string, weight = 400) => textAt(pal, t, x, base, px, color, weight), body = shownInside(face, s, inside);
  const round = Math.min(THING_ROUND, h / 3), titleInk = face.gone ? pal.muted : pal.ink;
  const out = [
    // A colour the person gave the card is a see-through wash, so it lies on the card's own paper.
    ...(tinted ? [box(0, 0, w, h, round, ink("fill", pal.ground))] : []),
    box(0.5, 0.5, Math.max(0, w - 1), Math.max(0, h - 1), round, `${ink("fill", pal.fills[tinted ? s.fill : "neutral"].fill)} ${ink("stroke", pal.fills[tinted ? s.fill : "neutral"].stroke, 0.55)} stroke-width="1"${face.gone ? ' stroke-dasharray="6 4"' : ""}`),
  ];
  const pic = pictured(body);
  if (body && pic) {
    // A well where the picture leaves some of its room, so that it stands in something; the picture itself is laid over this.
    const { room, at } = pictureAt(body.is === "picture" ? body : { w: 0, h: 0 }, s, level);
    if (at.w < room.w - 2 || at.h < room.h - 2) out.push(box(room.x, room.y, room.w, room.h, PICTURE_ROUND, ink("fill", pal.ink, 0.05)));
    if (level !== null) return out.join("");
  }
  const pillInk = face.pill?.calls ? warnFill(pal) : face.pill?.done ? pal.fills.ok : null;
  if (level === 0) {
    // Too small for words: a bar where the title is, and the badge as large as the rest allows.
    const bar = Math.min(18, h * 0.16), badge = Math.min(h - PAD * 2 - bar - FAR, inner);
    out.push(box(PAD, PAD, inner * 0.8, bar, bar / 2, ink("fill", titleInk, 0.4)));
    if (badge >= BADGE) out.push(box(PAD, h - PAD - badge, badge, badge, badge * 0.3, ink("fill", pal.ink, 0.07)), icon(face.icon, PAD + badge * 0.2, h - PAD - badge * 0.8, badge * 0.6, pal.muted));
    // From furthest away, what waits for the person or is done is still told by its colour.
    if (pillInk) out.push(box(PAD, h - PAD - 14, inner, 14, 7, ink("fill", pillInk.stroke)));
    return out.join("");
  }
  if (level !== null) {
    const line = Math.round(level * 1.15), mark = Math.max(BADGE, Math.round(level * 0.8)), wide = (t: string) => measure(t, level, TITLE.weight), room = h - FAR * 2;
    // The icon gives way before the title's one line does.
    const marked = room >= line + mark, most = Math.max(1, Math.floor((room - (marked ? mark : 0)) / line));
    const said = cutLines(face.title, body ? Math.min(TITLE.most, most) : most, w - FAR * 2 - 4, wide), under = FAR + line * said.length + level * 0.4;
    if (body) out.push(barsSvg(body, { x: FAR + 2, y: under, w: w - FAR * 2 - 4, h: h - FAR * 2 - (marked ? mark : 0) - under }, level, pal));
    said.forEach((l, i) => { out.push(text(l, FAR + 2, FAR + line * i + level * 0.9, level, titleInk, TITLE.weight)); });
    if (marked) out.push(icon(face.icon, FAR + 2, h - FAR - mark, mark, pal.muted));
    // Work of the Agent says how it stands from as far as its title can be read.
    if (marked && face.far && face.pill) {
      // Half a word says nothing: where it has no room there is the colour alone.
      const px = level * 0.8, wide = measure(face.pill.text, px, 500) + px, fits = wide <= w - FAR * 2 - 4 - mark - level / 2, words = fits ? face.pill.text : "", pw = fits ? wide : mark + 4;
      if (fits || pillInk) out.push(box(w - FAR - 2 - pw, h - FAR - mark - 2, pw, mark + 4, (mark + 4) / 2, pillInk ? ink("fill", fits ? pillInk.fill : pillInk.stroke) : ink("fill", pal.ink, 0.07)), text(words, w - FAR - 2 - pw + px / 2, h - FAR - mark / 2 + px * 0.36, px, pal.ink, 500));
    }
    return out.join("");
  }
  const foot = h >= PAD * 2 + TITLE.line + FOOT ? h - PAD - FOOT + 2 : null;
  if (foot !== null) out.push(box(PAD, foot, BADGE, BADGE, 6, ink("fill", pal.ink, 0.07)));
  // Under a picture there is its name alone, on one line; over what is inside, a title of two lines at most and one muted line.
  const top = pic ? h - UNDER_PICTURE + 8 : PAD, room = (foot ?? h - PAD / 2) - top, thin = (t: string) => measure(t, LINE.px, 400);
  // The title takes a second line only where the muted words still have one, and they take a second only where it did not.
  const title = cutLines(face.title, pic ? 1 : Math.max(1, Math.min(TITLE.most, Math.floor((room - (face.line ? LINE.line : 0)) / TITLE.line))), inner, (t) => measure(t, TITLE.px, TITLE.weight));
  title.forEach((l, i) => { out.push(text(l, PAD, top + TITLE.line * i + 15, TITLE.px, titleInk, TITLE.weight)); });
  const under = top + TITLE.line * title.length, late = face.late?.length ?? 0;
  if (face.line) cutLines(face.line, Math.min(title.length > 1 || body ? 1 : LINE.most, Math.floor((top + room - under) / LINE.line)), inner, thin).forEach((l, i) => {
    const y = under + LINE.line * i + 14, first = i ? "" : l.slice(0, late), rest = l.slice(first.length);
    if (first) out.push(text(first, PAD, y, LINE.px, pal.danger ?? pal.ink));
    if (rest) out.push(text(rest, PAD + (first ? thin(first) : 0), y, LINE.px, pal.muted));
  });
  if (body && !pic) {
    const y = under + (face.line ? LINE.line : 0) + OVER;
    out.push(bodySvg(body, { x: PAD, y, w: inner, h: (foot ?? h - PAD) - OVER - y }, pal, measure).svg);
  }
  if (foot === null) return out.join("");
  out.push(icon(face.icon, PAD + 4, foot + 4, BADGE - 8, pal.muted));
  let right = w - PAD;
  if (face.pill) {
    const { done, calls } = face.pill, tick = done ? 14 : 0, fits = inner - BADGE - GAP - 16 - tick;
    const words = fitted(face.pill.text, fits, (t) => measure(t, SMALL, 500)), pw = measure(words, SMALL, 500) + 16 + tick;
    if (words) {
      right -= pw;
      out.push(box(right, foot, pw, FOOT, FOOT / 2, done ? ink("fill", pal.fills.ok.fill) : calls ? ink("fill", warnFill(pal).fill) : ink("fill", pal.ink, 0.07)));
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
interface Made { key: string; state: ThingState | undefined; pal: Palette; offered: Offered; inside: Inside | undefined; at: Map<Level, (g: CanvasRenderingContext2D) => void> }
const drawings = new WeakMap<Thing, Made>();
/**
 * The drawing of the card with its corner at the context's origin, the same one for as long as nothing in it changes. Null when this
 * browser cannot, and then the plain box with its title is drawn. `g` is only measured with.
 */
export function thingPaint(g: CanvasRenderingContext2D, t: Thing, state: ThingState | undefined, s: Pick<BoxShape, "w" | "h" | "fill">, pal: Palette, zoom: number, offered: Offered = null, read?: Inside): ((g: CanvasRenderingContext2D) => void) | null {
  const inside = insideOf(state, read);
  if (typeof Path2D === "undefined" || s.w < 60 || s.h < 32) return null;
  const level = levelAt(zoom), key = `${s.w}|${s.h}|${s.fill}`;
  let made = drawings.get(t);
  if (made?.key !== key || made.state !== state || made.pal !== pal || made.offered !== offered || made.inside !== inside) { made = { key, state, pal, offered, inside, at: new Map() }; drawings.set(t, made); }
  let paint = made.at.get(level);
  if (!paint) {
    const measure: Measure = (text, px, weight) => { g.font = `${weight} ${px}px ${pal.font}`; return g.measureText(text).width; }, face = faceWith(t, state, offered, s, inside);
    const words = readSvg(thingSvg(face, s, pal, measure, level, inside)), shown = shownInside(face, s, inside);
    paint = shown?.is !== "picture" ? words : (g) => {
      const { at } = pictureAt(shown, s, level);
      words(g);
      g.save();
      const cut = new Path2D();
      cut.roundRect(at.x, at.y, at.w, at.h, Math.min(PICTURE_ROUND, at.w / 4, at.h / 4));
      g.clip(cut);
      g.imageSmoothingQuality = "high";
      g.drawImage(shown.image, at.x, at.y, at.w, at.h);
      g.restore();
    };
    made.at.set(level, paint);
  }
  return paint;
}

/** The size "Show more" gives a card (thingBody.ts `goodSize`). */
export const sizeFor = (t: Thing, state: ThingState | undefined, inside: Inside | undefined, pal: Palette, measure: Measure): { w: number; h: number } =>
  goodSize(faceWith(t, state, null, { w: 1000, h: 1000 }, inside), inside, pal, measure);

/** The card for an exported picture. Everything someone wrote is escaped. */
export function thingMarkup(t: Thing, state: ThingState | undefined, s: Pick<BoxShape, "w" | "h" | "fill">, cx: { palette: Palette; text: TextMeasure; uid: (prefix: string) => string }, offered: Offered = null, read?: Inside): string {
  const inside = insideOf(state, read);
  const face = faceWith(t, state, offered, s, inside), shown = shownInside(face, s, inside);
  const svg = thingSvg(face, s, cx.palette, (text, px, weight) => cx.text.width(text, px) * (weight >= 500 ? 1.06 : 1), null, inside);
  if (shown?.is !== "picture") return svg;
  const { at } = pictureAt(shown, s, null), id = cx.uid("picture"), place = `x="${n(at.x)}" y="${n(at.y)}" width="${n(at.w)}" height="${n(at.h)}"`;
  return `${svg}<clipPath id="${id}"><rect ${place} rx="${n(Math.min(PICTURE_ROUND, at.w / 4, at.h / 4))}"/></clipPath><image ${place} href="${esc(shown.url())}" clip-path="url(#${id})"/>`;
}
