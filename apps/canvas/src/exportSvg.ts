// Export: the board as an SVG document, written the way render.ts draws it. Each shape is real vector output (rect,
// ellipse, text), in paint order, placed by its world transform (so a turned shape, or a shape in a turned frame, is
// turned the same way), in the theme's colours, with text wrapped by the same rule the canvas wraps it (textLayout.ts).
// Only shapes are written: no cursors, selections, handles or comment pins. Frames do not clip on the canvas, so they
// do not clip here (the scope of one frame is cropped by its bounds, exportScope.ts); a text shape's text is clipped
// to its box, as on the canvas.
//
// Pure: a document and a scope in, a string out, with the colours and the font's measurements handed in. Shape text
// comes from teammates and is not trusted: everything written goes through `xmlText` or `xmlAttr`.
//
// ADDING A SHAPE KIND: write one `ShapeWriter` and add it to `SHAPE_WRITERS` under the kind's name. That is all for a
// shape drawn inside its box. A kind with no entry is left out of the picture; it never throws.
import { CAPTION_H, CAPTION_SIZE, pictureOf, pictureRect } from "./pictures";
import { cableOf, cableMarkup, cardMarkup, cardOf, ringMarkup } from "./cards";
import { codeMarkup, codeOf } from "./codemap/look";
import { NO_CLIP, type Clip } from "./clip";
import { curveBetweenMarks } from "./curve";
import { LINE_PX, SHADOW, dashOf, edgeDash, edgePx, hasShadow, lineDashOf, linePx, markOf, radiusOf, sheerAlpha } from "./drawStyle";
import { isSourceLine } from "./fromLine";
import { isBox, isConnector, type BoxKind, type BoxShape, type Connector, type Doc, type Rect, type ShapeId } from "./model";
import { markInset, markParts, markSize } from "./marks";
import { capOf, nameWithin, shaftOf, TEXT_SIZE, type Palette } from "./render";
import { exportScene, type ExportScene, type ExportScope } from "./exportScope";
import { HEX_INSET, type Layout } from "./spatial";
import { checkLeft, checkText } from "./checklist";
import { FRAME_LABEL, LINE, labelPad, runsLeftward, textPx, wrapLines, type TextMeasure } from "./textLayout";
import { familyOf, type inFace, laidHere, layWords, type Measure } from "./wordLayout";
import { readLook, wordLook, type WordLook } from "./wordStyle";
import { thingMarkup, type ThingsNow } from "./thingDraw";
import { thingKey, thingOf } from "./things";
import { TABLE_ROUND, tableInk, tableParts } from "./tableDraw";
import { artSvg } from "./art";
import { innerOf, MORE_KINDS, outlineOf, wordBox, type MoreKind } from "./moreShapes";
import { segsText } from "./segs";
import { exportMarks, HAIR_ALPHA, QUIET, WASH_ALPHA } from "./timelineDraw";
import { inkMarkup } from "./ink/paint";
import { isTranslation } from "./transform";

export interface SvgOptions {
  /** The theme's colours. A colour written `#rrggbbaa` becomes a colour and an opacity; any other is written as it is. */
  palette: Palette;
  text: TextMeasure;
  /** Paint the theme's ground behind the shapes. Without it the picture is see-through where nothing is drawn. */
  background?: boolean;
  /** The room around the shapes, in canvas units (exportScope.ts `EXPORT_PAD` when left out). */
  pad?: number;
  /** How the things of other apps are now (things.ts), for a picture of the board as the person sees it. Left out, their cards show what the board holds. */
  things?: ThingsNow | null;
}

/** What a shape writer is given besides the shape. */
export interface SvgContext {
  /** The shapes in the picture: where each one is (`transform`, `bounds`), for a kind drawn from other shapes. */
  layout: Layout;
  palette: Palette;
  text: TextMeasure;
  /** An id no other element of this document has, for a `clipPath` or a `marker`. */
  uid: (prefix: string) => string;
  things?: ThingsNow | null | undefined;
}

/**
 * One shape kind as SVG elements. `box` is the shape's own box in the space the elements are written in: at its place
 * on the board for an unturned shape, at the origin inside a `<g transform>` for a turned one, exactly as `drawShape`
 * in render.ts has it. Returns the elements (nothing, for a shape that draws nothing).
 */
export type ShapeWriter = (s: BoxShape, box: Rect, cx: SvgContext, id: ShapeId) => string[];

// ------------------------------------------------------------------ writing XML

/** Everything XML 1.0 cannot hold: control characters other than tab and line ends, halves of a surrogate pair, U+FFFE/F. */
const NOT_XML = /[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu;

/** `s` as the text of an element. */
export const xmlText = (s: string): string => s.replace(NOT_XML, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** `s` as the value of an attribute in double quotes. */
export const xmlAttr = (s: string): string => xmlText(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/[\t\n\r]/g, " ");

/** The CSS generic families, which a viewer always has: a list that ends in one has nothing left to fall back to. */
const GENERIC_FAMILY = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|math|emoji|fangsong)$/i;
/** What a viewer without the theme's font gets, near to near: its system font, usual sans fonts of each platform, then the generic family. */
const FALLBACK_FONTS = 'system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/**
 * The `font-family` the SVG writes for the theme's font. The file does not carry the font, so a viewer without it picks
 * the next name in the list: the theme's own list when it already ends in a generic family (the app's `--font` does),
 * else that list followed by `FALLBACK_FONTS`. The widths the text was wrapped by are the theme font's; in a fallback
 * the lines come out a little wider or narrower, and a wrapped line stays inside its box because the text is clipped
 * to the box (`labelled`, `text`). Not done: a per-line `textLength` to hold a line to its measured width. It would
 * stretch a short line as well as shrink a long one, and so distort the text for a viewer who has the font.
 */
export function fontStack(font: string): string {
  const list = font.trim().replace(/,\s*$/, "");
  const last = list.replace(/"[^"]*"|'[^']*'/g, "x").split(",").pop()?.trim() ?? "";
  if (list && GENERIC_FAMILY.test(last)) return list;
  return list ? `${list}, ${FALLBACK_FONTS}` : FALLBACK_FONTS;
}

/** A coordinate: two decimals are well under a pixel at any size a board is looked at. */
export const num = (v: number): string => { const r = Math.round(v * 100) / 100; return r === 0 ? "0" : String(r); };
/** A matrix entry: a rotation's sine and cosine need more places than a coordinate. */
const fine = (v: number): string => { const r = Math.round(v * 1e6) / 1e6; return r === 0 ? "0" : String(r); };

/** A `fill` or `stroke` attribute for a colour of the palette. */
export function paint(attr: "fill" | "stroke", color: string): string {
  if (/^#[0-9a-f]{8}$/i.test(color)) return `${attr}="${color.slice(0, 7)}" ${attr}-opacity="${Math.round((parseInt(color.slice(7), 16) / 255) * 1000) / 1000}"`;
  return `${attr}="${xmlAttr(color)}"`;
}

/** A colour that paints something: a theme without the token gives "transparent", which draws nothing. */
const shown = (color: string | undefined): string | undefined => (color && color !== "transparent" && color !== "none" ? color : undefined);

/** The fill and outline of a shape's body; null when it has neither, so nothing is drawn. */
function bodyPaint(s: BoxShape, pal: Palette): string | null {
  const fill = s.fill !== "none" ? shown(pal.fills[s.fill]?.fill) : undefined, stroke = s.stroke !== "none" ? shown(pal.fills[s.stroke]?.stroke) : undefined;
  if (!fill && !stroke) return null;
  const thin = fill ? sheerAlpha(s) : 1, filled = fill ? paint("fill", fill) : 'fill="none"';
  return `${filled}${thin < 1 && !filled.includes("opacity") ? ` fill-opacity="${thin}"` : ""}${stroke ? ` ${edgePaint(s, stroke)}` : ""}`;
}
const dashes = (list: readonly number[]): string => (list.length ? ` stroke-dasharray="${list.map(num).join(" ")}"` : "");
/** An outline as wide and as dashed as the shape has it. */
const edgePaint = (s: BoxShape, stroke: string): string => {
  const width = edgePx(s);
  return `${paint("stroke", stroke)} stroke-width="${num(width)}"${dashes(edgeDash(s, width))}${s.dash === "dotted" ? ' stroke-linecap="round"' : ""}`;
};

/**
 * The soft shadow a shape was given: the same outline once more, of which only what falls outside it is kept. The outline has the shadow's
 * own faint colour, and the filter blurs and cuts it: a program that knows no filters (some mail and picture tools) draws it faint, never as a black shape.
 */
function withShadow(s: BoxShape, box: Rect, body: string[], cx: SvgContext): string[] {
  const shade = hasShadow(s) ? shown(cx.palette.shadow) ?? shown(cx.palette.hair) : undefined, first = body[0];
  if (!shade || !first) return body;
  const id = cx.uid("shadow"), out = (SHADOW.blur + SHADOW.drop) * 2;
  const [, colour = "", faint = "1"] = /="([^"]*)"(?:.*="([^"]*)")?/.exec(paint("fill", shade)) ?? [];
  const solid = first.replace(/ (?:fill|stroke)(?:-[a-z]+)?="[^"]*"/g, "").replace(/\/>$/, ` fill="${colour}" opacity="${faint}" filter="url(#${id})"/>`);
  return [
    `<filter id="${id}" filterUnits="userSpaceOnUse" ${boxAttrs({ x: box.x - out, y: box.y - out, w: box.w + out * 2, h: box.h + out * 2 })}><feGaussianBlur in="SourceAlpha" stdDeviation="${SHADOW.blur / 2}"/><feOffset dy="${SHADOW.drop}"/><feComposite in2="SourceAlpha" operator="out" result="soft"/><feFlood flood-color="${colour}"/><feComposite in2="soft" operator="in"/></filter>`,
    solid, ...body,
  ];
}

const boxAttrs = (r: Rect): string => `x="${num(r.x)}" y="${num(r.y)}" width="${num(r.w)}" height="${num(r.h)}"`;

// ------------------------------------------------------------------ one function per shape kind

const rect: ShapeWriter = (s, box, cx) => {
  const p = bodyPaint(s, cx.palette);
  const round = radiusOf(s);
  return p ? [`<rect ${boxAttrs(box)}${round && !pictureOf(s) ? ` rx="${num(round)}"` : ""} ${p}/>`] : [];
};

const ellipse: ShapeWriter = (s, box, cx) => {
  const p = bodyPaint(s, cx.palette);
  return p ? [`<ellipse cx="${num(box.x + box.w / 2)}" cy="${num(box.y + box.h / 2)}" rx="${num(box.w / 2)}" ry="${num(box.h / 2)}" ${p}/>`] : [];
};

const points = (pts: readonly (readonly [number, number])[]): string => pts.map(([x, y]) => `${num(x)},${num(y)}`).join(" ");

const diamond: ShapeWriter = (s, r, cx) => {
  const p = bodyPaint(s, cx.palette), mx = r.x + r.w / 2, my = r.y + r.h / 2;
  return p ? [`<polygon points="${points([[mx, r.y], [r.x + r.w, my], [mx, r.y + r.h], [r.x, my]])}" ${p}/>`] : [];
};

const hexagon: ShapeWriter = (s, r, cx) => {
  const p = bodyPaint(s, cx.palette), inset = (r.w / 2) * HEX_INSET, x1 = r.x + r.w, y1 = r.y + r.h, my = r.y + r.h / 2;
  return p ? [`<polygon points="${points([[r.x + inset, r.y], [x1 - inset, r.y], [x1, my], [x1 - inset, y1], [r.x + inset, y1], [r.x, my]])}" ${p}/>`] : [];
};

const pill: ShapeWriter = (s, r, cx) => {
  const p = bodyPaint(s, cx.palette), rad = num(Math.min(r.w, r.h) / 2);
  return p ? [`<rect ${boxAttrs(r)} rx="${rad}" ry="${rad}" ${p}/>`] : [];
};

/** A cylinder: its outline with a rounded cap at each end, and the front half of the top cap when it has an outline. */
const cylinder: ShapeWriter = (s, r, cx) => {
  const p = bodyPaint(s, cx.palette);
  if (!p) return [];
  const cap = capOf(r), arc = `A ${num(r.w / 2)} ${num(cap)} 0 0 1`, x0 = num(r.x), x1 = num(r.x + r.w), top = num(r.y + cap), bottom = num(r.y + r.h - cap);
  const out = [`<path d="M ${x0} ${top} ${arc} ${x1} ${top} L ${x1} ${bottom} ${arc} ${x0} ${bottom} Z" ${p}/>`];
  const stroke = s.stroke !== "none" ? shown(cx.palette.fills[s.stroke]?.stroke) : undefined;
  if (stroke) out.push(`<path d="M ${x1} ${top} ${arc} ${x0} ${top}" fill="none" ${edgePaint(s, stroke)}/>`);
  return out;
};

/**
 * The side of its x a text stands at. Words from right to left (textLayout.ts `runsLeftward`) say so, and as a line of theirs starts at its
 * right end, the two sides then swap names.
 */
const way = (text: string, anchor: "start" | "middle" | "end", plain = true): string => {
  const leftward = runsLeftward(text), at = !leftward || anchor === "middle" ? anchor : anchor === "start" ? "end" : "start";
  return `${leftward ? ' direction="rtl"' : ""}${leftward || plain ? ` text-anchor="${at}"` : ""}`;
};

/** Lines of text centred on a point, as the canvas centres them (`label` in render.ts); a checklist's lines start at `x`. */
function centred(lines: readonly string[], x: number, y: number, cx: SvgContext, clip?: string, px = TEXT_SIZE, anchor: "middle" | "start" = "middle"): string {
  const step = px * LINE, first = y - ((lines.length - 1) * step) / 2 + (cx.text.ascent - 0.5) * px;
  const spans = lines.map((line, i) => (line ? `<tspan x="${num(x)}" y="${num(first + i * step)}">${xmlText(line)}</tspan>` : "")).join("");
  return `<text${clip ? ` clip-path="url(#${clip})"` : ""}${anchor === "start" ? ' text-anchor="start"' : way(lines.join("\n"), anchor)} font-family="${xmlAttr(fontStack(cx.palette.font))}" font-size="${px}" ${paint("fill", cx.palette.ink)} xml:space="preserve">${spans}</text>`;
}

/** The words of a shape as `drawWords` in render.ts draws them: a piece for each look on each line, cut off at the box. */
function worded(s: BoxShape, box: Rect, cx: SvgContext, look: WordLook | null): string[] {
  const px = textPx(s), pal = cx.palette, width: Measure = Object.assign((t: string) => cx.text.width(t, px), { as: (f: Parameters<typeof inFace>[1]): Measure => (t) => cx.text.width(t, px, f) });
  const words = layWords(s.kind, s.text ?? "", s.w, s.h, look, width, px), ascent = (look?.font && cx.text.ascentIn?.(look.font)) || cx.text.ascent;
  const base = s.kind === "text" ? ascent * px : words.step / 2 + (ascent - 0.5) * px, usual = isSourceLine(s) ? pal.muted : pal.ink;
  const spans = words.lines.flatMap((line, i) => (line.sign ? [line.sign, ...line.segs] : line.segs).map((seg) => {
    const l = readLook(seg.look), sign = seg === line.sign, ink = l.ink && shown(pal.inks?.[l.ink]), struck = sign ? "" : [l.u ? "underline" : "", l.s ? "line-through" : ""].filter(Boolean).join(" ");
    return `<tspan x="${num(box.x + seg.x)}" y="${num(box.y + words.top + i * words.step + base)}"${l.b ? ' font-weight="700"' : ""}${l.i && !sign ? ' font-style="italic"' : ""}${struck ? ` text-decoration="${struck}"` : ""}${ink ? ` ${paint("fill", ink)}` : ""}>${xmlText(seg.text)}</tspan>`;
  })).join("");
  if (!spans) return [];
  const clip = cx.uid("clip");
  return [`<clipPath id="${clip}"><rect ${boxAttrs(box)}/></clipPath>`, `<text clip-path="url(#${clip})"${words.leftward ? way(s.text ?? "", "start", false) : ""} font-family="${xmlAttr(fontStack(familyOf(look?.font, pal.font)))}" font-size="${px}" ${paint("fill", usual)} xml:space="preserve">${spans}</text>`];
}

/** A writer that also writes the shape's text in its middle, wrapped to its width less a margin and cut off at its box. */
function labelled(body: ShapeWriter): ShapeWriter {
  return (s, box, cx, id) => {
    const out = withShadow(s, box, body(s, box, cx, id), cx);
    if (!s.text) return out;
    const look = wordLook(s);
    if (laidHere(s.kind, s.text, look)) return [...out, ...worded(s, box, cx, look)];
    box = wordBox(s.kind, box);
    const pad = labelPad(box.w), px = textPx(s), clip = cx.uid("clip");
    const list = checkText(s), width = (t: string) => cx.text.width(t, px), middle = box.x + box.w / 2;
    const lines = wrapLines(list ?? s.text, Math.max(1, box.w - pad * 2), width, box.w);
    out.push(`<clipPath id="${clip}"><rect ${boxAttrs(box)}/></clipPath>`, centred(lines, list === null ? middle : checkLeft(lines, middle, width), box.y + box.h / 2, cx, clip, px, list === null ? "middle" : "start"));
    return out;
  };
}

/** A picture (pictures.ts): its box, the small copy itself, which no address has to be fetched for, and the caption under it. */
const withPicture = (write: ShapeWriter): ShapeWriter => (s, box, cx, id) => {
  const picture = pictureOf(s);
  if (!picture) return write(s, box, cx, id);
  const r = pictureRect(picture, box, !!s.text);
  const out = [...rect(s, box, cx, id), `<image ${boxAttrs({ x: box.x + r.x, y: box.y + r.y, w: r.w, h: r.h })} href="${xmlAttr(picture.src)}"/>`];
  if (s.text && box.h > CAPTION_H * 2) {
    const words = nameWithin(s.text.replace(/\s+/g, " "), Math.max(1, box.w - 16), (t) => cx.text.width(t, CAPTION_SIZE));
    out.push(`<text text-anchor="middle" x="${num(box.x + box.w / 2)}" y="${num(box.y + box.h - CAPTION_H / 2 + (cx.text.ascent - 0.5) * CAPTION_SIZE)}" font-family="${xmlAttr(fontStack(cx.palette.font))}" font-size="${CAPTION_SIZE}" ${paint("fill", cx.palette.ink)} xml:space="preserve">${xmlText(words)}</text>`);
  }
  return out;
};

/** A shape with an outline: a picture stays one whatever shape an older build made of it, and any other has its words. */
const outlined = (write: ShapeWriter): ShapeWriter => withPicture(labelled(write));

/** A text shape: its box, then its text wrapped to the box's width, each line placed as the canvas places it, clipped to the box. */
const text: ShapeWriter = (s, box, cx, id) => {
  const out = rect(s, box, cx, id);
  if (!s.text) return out;
  const look = wordLook(s);
  if (laidHere(s.kind, s.text, look)) return [...out, ...worded(s, box, cx, look)];
  const px = textPx(s), base = cx.text.ascent * px;
  const spans = wrapLines(s.text, s.w, (t) => cx.text.width(t, px), s.w)
    .map((line, i) => (line ? `<tspan x="${num(box.x)}" y="${num(box.y + i * px * LINE + base)}">${xmlText(line)}</tspan>` : ""))
    .join("");
  if (!spans) return out;
  const clip = cx.uid("clip");
  out.push(
    `<clipPath id="${clip}"><rect ${boxAttrs(box)}/></clipPath>`,
    `<text clip-path="url(#${clip})"${way(s.text, "start", false)} font-family="${xmlAttr(fontStack(cx.palette.font))}" font-size="${px}" ${paint("fill", isSourceLine(s) ? cx.palette.muted : cx.palette.ink)} xml:space="preserve">${spans}</text>`,
  );
  return out;
};

/** What a timeline (timelineDraw.ts) has on its frame: the ruler, the columns and today, clipped by nothing as they never leave the box. */
function timeline(s: BoxShape, box: Rect, cx: SvgContext): string[] {
  const marks = exportMarks(s, cx.text.width);
  if (!marks) return [];
  const { palette: pal } = cx, hair = shown(pal.hair) ?? pal.muted, bottom = num(box.y + s.h), at = (x: number) => num(box.x + x);
  const out = marks.washes.map((w) => `<rect ${boxAttrs({ ...w, x: box.x + w.x, y: box.y + w.y })} ${paint("fill", pal.muted)} opacity="${WASH_ALPHA}"/>`);
  const down = (strong: boolean) => marks.lines.filter((l) => l.strong === strong).map((l) => `M ${at(l.x)} ${num(box.y + l.y)} V ${bottom} `).join("");
  for (const strong of [false, true]) {
    const d = `${down(strong)}${strong ? `M ${num(box.x)} ${num(box.y + marks.rule)} H ${at(s.w)}` : ""}`.trim(), part = (pal.hair ? 1 : HAIR_ALPHA) * (strong ? 1 : QUIET);
    if (d) out.push(`<path d="${d}" fill="none" ${paint("stroke", hair)} stroke-width="1" opacity="${num(part)}"/>`);
  }
  if (marks.today !== null) out.push(`<path d="M ${at(marks.today)} ${num(box.y + marks.rule * 0.15)} V ${bottom}" fill="none" ${paint("stroke", pal.accent)} stroke-width="1.5"/>`);
  for (const w of marks.words) {
    out.push(`<text x="${at(w.x)}" y="${num(box.y + w.y + (cx.text.ascent - 0.5) * w.size)}" font-family="${xmlAttr(fontStack(pal.font))}" font-size="${num(w.size)}" ${paint("fill", w.tone === "accent" ? pal.accent : pal.muted)}>${xmlText(w.text)}</text>`);
  }
  return out;
}

/** A frame: its box, and its name above the top-left corner. What it holds is written after it, as shapes of their own. */
const frame: ShapeWriter = (s, box, cx, id) => {
  const out = [...withShadow(s, box, rect(s, box, cx, id), cx), ...timeline(s, box, cx)];
  const y = box.y - FRAME_LABEL.gap - cx.text.descent * FRAME_LABEL.size;
  out.push(`<text x="${num(box.x)}" y="${num(y)}"${way(s.text ?? "", "start", false)} font-family="${xmlAttr(fontStack(cx.palette.font))}" font-size="${FRAME_LABEL.size}" ${paint("fill", cx.palette.muted)} xml:space="preserve">${xmlText(s.text || FRAME_LABEL.fallback)}</text>`);
  return out;
};

/**
 * The writer of each shape kind. Typed by `ShapeKind`, so a kind added to the model without a writer here does not
 * compile; a kind this build has never heard of (a newer teammate's shape) has no entry and is skipped.
 */
const BOLD = 1.05;
/** A table (tableDraw.ts): its paper, the coloured cells and the lines cut to its rounded edge, and its words. One that does not read is a box with its name. */
const table: ShapeWriter = (s, box, cx, id) => {
  const parts = tableParts(s);
  if (!parts) return labelled(rect)(s, box, cx, id);
  const pal = cx.palette, { soft, edge } = tableInk(s, pal), clip = cx.uid("table"), round = `rx="${TABLE_ROUND}" ry="${TABLE_ROUND}"`, ground = shown(pal.ground);
  const line = (strong: boolean) => parts.lines.filter((l) => l.strong === strong).map((l) => `M${num(box.x + l.x1)} ${num(box.y + l.y1)}L${num(box.x + l.x2)} ${num(box.y + l.y2)}`).join("");
  const stroke = (strong: boolean) => { const d = line(strong), c = shown(strong ? edge ?? soft : soft); return d && c ? [`<path d="${d}" fill="none" ${paint("stroke", c)} stroke-width="1"/>`] : []; };
  const words = parts.words.map((w) => {
    const wide = (t: string) => cx.text.width(t, w.px) * (w.bold ? BOLD : 1), text = w.cut ? nameWithin(w.text, w.room, wide) : w.text;
    const anchor = w.align === "right" ? "end" : w.align === "center" ? "middle" : "start";
    return `<text x="${num(box.x + w.x)}" y="${num(box.y + w.y + (cx.text.ascent - 0.5) * w.px)}"${way(text, anchor)} font-size="${w.px}"${w.bold ? ' font-weight="600"' : ""}${wide(text) > w.room ? ` textLength="${num(w.room)}" lengthAdjust="spacingAndGlyphs"` : ""}>${xmlText(text)}</text>`;
  });
  return [
    `<clipPath id="${clip}"><rect ${boxAttrs(box)} ${round}/></clipPath>`,
    ...(ground ? [`<rect ${boxAttrs(box)} ${round} ${paint("fill", ground)}/>`] : []),
    `<g clip-path="url(#${clip})">`,
    ...parts.fills.flatMap((f) => { const c = shown(pal.fills[f.fill]?.fill); return c ? [`<rect ${boxAttrs({ x: box.x + f.rect.x, y: box.y + f.rect.y, w: f.rect.w, h: f.rect.h })} ${paint("fill", c)}/>`] : []; }),
    ...stroke(false), ...stroke(true), "</g>",
    ...(shown(edge ?? undefined) ? [`<rect ${boxAttrs(box)} ${round} fill="none" ${paint("stroke", edge as string)} stroke-width="1"/>`] : []),
    `<g font-family="${xmlAttr(fontStack(pal.font))}" ${paint("fill", pal.ink)} xml:space="preserve">`, ...words, "</g>",
  ];
};

/** A shape of the library (moreShapes.ts): its outline, and the lines inside it when it has an outline. */
const more = (kind: MoreKind): ShapeWriter => (s, box, cx) => {
  const p = bodyPaint(s, cx.palette);
  if (!p) return [];
  const inner = innerOf(kind, box.w, box.h), stroke = s.stroke !== "none" ? shown(cx.palette.fills[s.stroke]?.stroke) : undefined;
  return [`<path d="${segsText(outlineOf(kind, box.w, box.h), box.x, box.y)}" ${p}/>`, ...(inner.length && stroke ? [`<path d="${segsText(inner, box.x, box.y)}" fill="none" ${edgePaint(s, stroke)}/>`] : [])];
};
/** An icon or a sticker (art.ts); one this build does not have leaves nothing. */
const art: ShapeWriter = (s, box, cx) => artSvg(s, box.x, box.y, (s.fill === "none" || s.fill === "neutral" ? undefined : shown(cx.palette.fills[s.fill]?.stroke)) ?? cx.palette.ink) ?? [];

export const SHAPE_WRITERS: Record<BoxKind, ShapeWriter> = {
  text, frame, rect: outlined(rect), ellipse: outlined(ellipse), diamond: outlined(diamond), pill: outlined(pill), hexagon: outlined(hexagon),
  cylinder: outlined(cylinder), sticky: outlined(rect), table, icon: art, sticker: art, drawing: (s, r, cx) => inkMarkup(s, r, cx.palette),
  ...(Object.fromEntries(MORE_KINDS.map((k) => [k, outlined(more(k))])) as Record<MoreKind, ShapeWriter>),
};

const writerOf = (kind: string): ShapeWriter | undefined => (Object.hasOwn(SHAPE_WRITERS, kind) ? SHAPE_WRITERS[kind as BoxKind] : undefined);

/**
 * A connector: its line, the mark at each end that has one, and its label on a patch of ground at the middle, as
 * `drawConnector` in render.ts has it. Empty when the line cannot be drawn (an end's shape is not in the picture).
 */
function connectorSvg(c: Connector, id: ShapeId, cx: SvgContext): string {
  const line = cx.layout.path(id), stroke = shown(cx.palette.fills[c.stroke]?.stroke);
  if (!line || !stroke) return "";
  const kind = line.d === undefined ? undefined : cableOf(c);
  if (kind) return cableMarkup(line, kind, cx.palette);
  const pts = line.points, at = (p: { x: number; y: number }) => `${num(p.x)},${num(p.y)}`;
  const width = linePx(c), size = markSize(width), ends = { from: markOf(c, "from"), to: markOf(c, "to") };
  const drawn = `fill="none" ${paint("stroke", stroke)} stroke-width="${num(width)}"${dashes(dashOf(lineDashOf(c), width))} stroke-linejoin="round" stroke-linecap="round"`;
  // A line stops where its marks begin, so that none of it shows through a hollow one or past the point of an arrow. One with a
  // plain arrow runs to the very end, as the arrow is drawn over it in the same colour.
  const inset = (end: "from" | "to") => (ends[end] === "arrow" && width <= LINE_PX.regular ? 0 : markInset(ends[end], size));
  const by = { from: inset("from"), to: inset("to") };
  const out: string[] = [];
  if (line.curve) {
    const [a, b, d, e] = curveBetweenMarks(line.curve, by.from, by.to);
    out.push(`<path d="M ${at(a)} C ${at(b)} ${at(d)} ${at(e)}" ${drawn}/>`);
  } else out.push(`<polyline points="${shaftOf(pts, by.from, by.to).map(at).join(" ")}" ${drawn}/>`);
  const edge = `${paint("stroke", stroke)} stroke-width="${num(width)}" stroke-linejoin="round" stroke-linecap="round"`;
  for (const end of ["from", "to"] as const) {
    for (const part of markParts(pts, end, ends[end], size)) {
      const fill = part.paint === "stroke" ? 'fill="none"' : paint("fill", part.paint === "ground" ? shown(cx.palette.ground) ?? stroke : stroke);
      if ("r" in part) out.push(`<circle cx="${num(part.at.x)}" cy="${num(part.at.y)}" r="${num(part.r)}" ${fill}/>`);
      else if (part.paint === "fill") out.push(`<polygon points="${part.points.map(at).join(" ")}" ${fill} ${paint("stroke", stroke)} stroke-width="${num(width > LINE_PX.thick ? 1 : width)}" stroke-linejoin="round"/>`);
      else out.push(`<${part.closed ? "polygon" : "polyline"} points="${part.points.map(at).join(" ")}" ${fill} ${edge}/>`);
    }
  }
  if (c.text) {
    const px = textPx(c), w = cx.text.width(c.text, px) + 8, h = px * LINE, ground = shown(cx.palette.ground);
    if (ground) out.push(`<rect ${boxAttrs({ x: line.mid.x - w / 2, y: line.mid.y - h / 2, w, h })} ${paint("fill", ground)}/>`);
    out.push(centred([c.text], line.mid.x, line.mid.y, cx, undefined, px));
  }
  return out.join("\n");
}

// ------------------------------------------------------------------ the document

/** One shape, in a group that turns it when it is turned. Empty for a kind without a writer or a shape that draws nothing. */
function shapeSvg(id: ShapeId, cx: SvgContext): string {
  const s = cx.layout.doc.get(id);
  if (s && isConnector(s)) return connectorSvg(s, id, cx);
  const m = cx.layout.transform(id), write = s && writerOf(s.kind);
  if (!s || !isBox(s) || !m || !write || !m.every(Number.isFinite)) return "";
  const plain = isTranslation(m), card = cardOf(s), thing = card ? null : thingOf(s, cx.things?.shared === true);
  const drawn = card ? cardMarkup(card, s, cx) : thing ? thingMarkup(thing, cx.things?.states.get(thingKey(thing)), s, cx, cx.things?.offered, cx.things?.inside?.get(thingKey(thing))) : "";
  const code = drawn ? undefined : codeOf(s);
  if (code) return `<g transform="matrix(${fine(m[0])} ${fine(m[1])} ${fine(m[2])} ${fine(m[3])} ${num(m[4])} ${num(m[5])})">\n${codeMarkup(s, code, cx.palette, (t, px) => cx.text.width(t, px))}\n</g>`;
  if (drawn) return `<g transform="matrix(${fine(m[0])} ${fine(m[1])} ${fine(m[2])} ${fine(m[3])} ${num(m[4])} ${num(m[5])})">\n${drawn}\n</g>`;
  const parts = write(s, { x: plain ? m[4] : 0, y: plain ? m[5] : 0, w: s.w, h: s.h }, cx, id);
  if (!parts.length) return "";
  if (plain) return parts.join("\n");
  return `<g transform="matrix(${fine(m[0])} ${fine(m[1])} ${fine(m[2])} ${fine(m[3])} ${num(m[4])} ${num(m[5])})">\n${parts.join("\n")}\n</g>`;
}

/** The SVG document for a scene (exportScope.ts): its shapes in paint order inside its bounds. */
export function sceneSvg(scene: ExportScene, opts: SvgOptions): string {
  const { layout, bounds: b } = scene;
  let n = 0;
  const cx: SvgContext = { layout, palette: opts.palette, text: opts.text, things: opts.things, uid: (prefix) => `${prefix.replace(/[^a-z]/gi, "") || "id"}${++n}` };
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${num(b.w)}" height="${num(b.h)}" viewBox="${num(b.x)} ${num(b.y)} ${num(b.w)} ${num(b.h)}">`];
  if (opts.background && shown(opts.palette.ground)) out.push(`<rect ${boxAttrs(b)} ${paint("fill", opts.palette.ground)}/>`);
  // What a clipping frame holds is written inside a group cut to the frame's box, one group inside another for a
  // clipping frame inside a clipping frame, as the canvas cuts it. Shapes under the same frames share the groups.
  const refs = new Map<Clip, string>(), open: Clip[] = [];
  const under = (want: readonly Clip[]) => {
    let keep = 0;
    while (keep < open.length && keep < want.length && open[keep] === want[keep]) keep++;
    while (open.length > keep) { open.pop(); out.push("</g>"); }
    for (const c of want.slice(keep)) {
      let ref = refs.get(c);
      if (!ref) {
        ref = cx.uid("frame");
        refs.set(c, ref);
        const { m } = c;
        out.push(`<clipPath id="${ref}"><rect width="${num(c.w)}" height="${num(c.h)}" transform="matrix(${fine(m[0])} ${fine(m[1])} ${fine(m[2])} ${fine(m[3])} ${num(m[4])} ${num(m[5])})"/></clipPath>`);
      }
      out.push(`<g clip-path="url(#${ref})">`);
      open.push(c);
    }
  };
  for (const id of layout.tree.order) {
    // Not in the picture: a folded mind map branch, and a shape a clipping frame hides altogether.
    if (layout.hidden.has(id) || !layout.visible(id)) continue;
    const el = shapeSvg(id, cx);
    if (!el) continue;
    under(layout.clipOf(id));
    out.push(el, ...layout.rings(id).map((r) => ringMarkup(r, cx.palette)));
  }
  under(NO_CLIP);
  out.push("</svg>");
  return `${out.join("\n")}\n`;
}

/**
 * The shapes of `doc` in `scope` as an SVG document, or null when the scope holds nothing to draw. Reads the document
 * as it is at the call; never changes it.
 */
export function exportSvg(doc: Doc, scope: ExportScope, opts: SvgOptions): string | null {
  const scene = exportScene(doc, scope, opts.text, opts.pad);
  return scene ? sceneSvg(scene, opts) : null;
}
