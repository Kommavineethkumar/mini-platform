// Export: the board as an SVG document, written the way render.ts draws it. Each shape is real vector output (rect,
// ellipse, text), in paint order, placed by its world transform (so a turned shape, or a shape in a turned frame, is
// turned the same way), in the theme's colours, with text wrapped by the same rule the canvas wraps it (textLayout.ts).
// Only shapes are written: no cursors, selections, handles or comment pins. Frames do not clip on the canvas, so they
// do not clip here; a text shape's text is clipped to its box, as on the canvas.
//
// Pure: a document and a scope in, a string out, with the colours and the font's measurements handed in. Shape text
// comes from teammates and is not trusted: everything written goes through `xmlText` or `xmlAttr`.
//
// ADDING A SHAPE KIND: write one `ShapeWriter` and add it to `SHAPE_WRITERS` under the kind's name. That is all for a
// shape drawn inside its box. A kind with no entry is left out of the picture; it never throws.
import type { Doc, Rect, Shape, ShapeId, ShapeKind } from "./model";
import { TEXT_SIZE, type Palette } from "./render";
import { exportScene, type ExportScene, type ExportScope } from "./exportScope";
import type { Layout } from "./spatial";
import { FRAME_LABEL, LINE, wrapLines, type TextMeasure } from "./textLayout";
import { isTranslation } from "./transform";

export interface SvgOptions {
  /** The theme's colours. A colour written `#rrggbbaa` becomes a colour and an opacity; any other is written as it is. */
  palette: Palette;
  text: TextMeasure;
  /** Paint the theme's ground behind the shapes. Without it the picture is see-through where nothing is drawn. */
  background?: boolean;
  /** The room around the shapes, in canvas units (exportScope.ts `EXPORT_PAD` when left out). */
  pad?: number;
}

/** What a shape writer is given besides the shape. */
export interface SvgContext {
  /** The shapes in the picture: where each one is (`transform`, `bounds`), for a kind drawn from other shapes. */
  layout: Layout;
  palette: Palette;
  text: TextMeasure;
  /** An id no other element of this document has, for a `clipPath` or a `marker`. */
  uid: (prefix: string) => string;
}

/**
 * One shape kind as SVG elements. `box` is the shape's own box in the space the elements are written in: at its place
 * on the board for an unturned shape, at the origin inside a `<g transform>` for a turned one, exactly as `drawShape`
 * in render.ts has it. Returns the elements (nothing, for a shape that draws nothing).
 */
export type ShapeWriter = (s: Shape, box: Rect, cx: SvgContext, id: ShapeId) => string[];

// ------------------------------------------------------------------ writing XML

/** Everything XML 1.0 cannot hold: control characters other than tab and line ends, halves of a surrogate pair, U+FFFE/F. */
const NOT_XML = /[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu;

/** `s` as the text of an element. */
export const xmlText = (s: string): string => s.replace(NOT_XML, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** `s` as the value of an attribute in double quotes. */
export const xmlAttr = (s: string): string => xmlText(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/[\t\n\r]/g, " ");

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
function bodyPaint(s: Shape, pal: Palette): string | null {
  const fill = s.fill !== "none" ? shown(pal.fills[s.fill]?.fill) : undefined, stroke = s.stroke !== "none" ? shown(pal.fills[s.stroke]?.stroke) : undefined;
  if (!fill && !stroke) return null;
  return `${fill ? paint("fill", fill) : 'fill="none"'}${stroke ? ` ${paint("stroke", stroke)} stroke-width="1"` : ""}`;
}

const boxAttrs = (r: Rect): string => `x="${num(r.x)}" y="${num(r.y)}" width="${num(r.w)}" height="${num(r.h)}"`;

// ------------------------------------------------------------------ one function per shape kind

const rect: ShapeWriter = (s, box, cx) => {
  const p = bodyPaint(s, cx.palette);
  return p ? [`<rect ${boxAttrs(box)} ${p}/>`] : [];
};

const ellipse: ShapeWriter = (s, box, cx) => {
  const p = bodyPaint(s, cx.palette);
  return p ? [`<ellipse cx="${num(box.x + box.w / 2)}" cy="${num(box.y + box.h / 2)}" rx="${num(box.w / 2)}" ry="${num(box.h / 2)}" ${p}/>`] : [];
};

/** A text shape: its box, then its text wrapped to the box's width, each line placed as the canvas places it, clipped to the box. */
const text: ShapeWriter = (s, box, cx, id) => {
  const out = rect(s, box, cx, id);
  if (!s.text) return out;
  const base = cx.text.ascent * TEXT_SIZE;
  const spans = wrapLines(s.text, s.w, (t) => cx.text.width(t, TEXT_SIZE))
    .map((line, i) => (line ? `<tspan x="${num(box.x)}" y="${num(box.y + i * TEXT_SIZE * LINE + base)}">${xmlText(line)}</tspan>` : ""))
    .join("");
  if (!spans) return out;
  const clip = cx.uid("clip");
  out.push(
    `<clipPath id="${clip}"><rect ${boxAttrs(box)}/></clipPath>`,
    `<text clip-path="url(#${clip})" font-family="${xmlAttr(cx.palette.font)}" font-size="${TEXT_SIZE}" ${paint("fill", cx.palette.ink)} xml:space="preserve">${spans}</text>`,
  );
  return out;
};

/** A frame: its box, and its name above the top-left corner. What it holds is written after it, as shapes of their own. */
const frame: ShapeWriter = (s, box, cx, id) => {
  const out = rect(s, box, cx, id);
  const y = box.y - FRAME_LABEL.gap - cx.text.descent * FRAME_LABEL.size;
  out.push(`<text x="${num(box.x)}" y="${num(y)}" font-family="${xmlAttr(cx.palette.font)}" font-size="${FRAME_LABEL.size}" ${paint("fill", cx.palette.muted)} xml:space="preserve">${xmlText(s.text || FRAME_LABEL.fallback)}</text>`);
  return out;
};

/**
 * The writer of each shape kind. Typed by `ShapeKind`, so a kind added to the model without a writer here does not
 * compile; a kind this build has never heard of (a newer teammate's shape) has no entry and is skipped.
 */
export const SHAPE_WRITERS: Record<ShapeKind, ShapeWriter> = { rect, ellipse, text, frame };

const writerOf = (kind: string): ShapeWriter | undefined => (Object.hasOwn(SHAPE_WRITERS, kind) ? SHAPE_WRITERS[kind as ShapeKind] : undefined);

// ------------------------------------------------------------------ the document

/** One shape, in a group that turns it when it is turned. Empty for a kind without a writer or a shape that draws nothing. */
function shapeSvg(id: ShapeId, cx: SvgContext): string {
  const s = cx.layout.doc.get(id), m = cx.layout.transform(id), write = s && writerOf(s.kind);
  if (!s || !m || !write || !m.every(Number.isFinite)) return "";
  const plain = isTranslation(m);
  const parts = write(s, { x: plain ? m[4] : 0, y: plain ? m[5] : 0, w: s.w, h: s.h }, cx, id);
  if (!parts.length) return "";
  if (plain) return parts.join("\n");
  return `<g transform="matrix(${fine(m[0])} ${fine(m[1])} ${fine(m[2])} ${fine(m[3])} ${num(m[4])} ${num(m[5])})">\n${parts.join("\n")}\n</g>`;
}

/** The SVG document for a scene (exportScope.ts): its shapes in paint order inside its bounds. */
export function sceneSvg(scene: ExportScene, opts: SvgOptions): string {
  const { layout, bounds: b } = scene;
  let n = 0;
  const cx: SvgContext = { layout, palette: opts.palette, text: opts.text, uid: (prefix) => `${prefix.replace(/[^a-z]/gi, "") || "id"}${++n}` };
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${num(b.w)}" height="${num(b.h)}" viewBox="${num(b.x)} ${num(b.y)} ${num(b.w)} ${num(b.h)}">`];
  if (opts.background && shown(opts.palette.ground)) out.push(`<rect ${boxAttrs(b)} ${paint("fill", opts.palette.ground)}/>`);
  for (const id of layout.tree.order) { const el = shapeSvg(id, cx); if (el) out.push(el); }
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
