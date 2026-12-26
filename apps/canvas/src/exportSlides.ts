// Export: the board's frames as a deck of slides (a PowerPoint file). The deck is the one that presents (slides.ts): the
// frames in their order, without the skipped ones, each with its name as the slide's title and its speaker notes. What a
// frame holds becomes shapes and text that can still be edited, placed as they are on the board, in the theme's colours.
//
// Pure: a document and frame ids in, a `Deck` out (`@mini/deck` writes the file).
//
// ADDING A SHAPE KIND: give it a shape in `SLIDE_SHAPES`. A kind with no entry is left out of the slide; it never throws.
import { isSourceLine } from "./fromLine";
import { flat, WIDE, type BoxShape as SlideShape, type Deck, type Item, type LineEnd, type Paragraph, type TextBody, type Rect, type Slide } from "@mini/deck";
import { descendants, isBox, isConnector, textOf, type BoxKind, type BoxShape, type Doc, type ShapeId } from "./model";
import { edgeDashOf, edgePx, hasShadow, isSheer, lineDashOf, linePx, markOf, radiusOf, sheerAlpha, type EndMark } from "./drawStyle";
import { markParts, markSize } from "./marks";
import { pictureOf } from "./pictures";
import type { Palette } from "./render";
import { Layout } from "./spatial";
import { notesOf } from "./speakerNotes";
import { checkText } from "./checklist";
import { fitInk, flatten } from "./ink/ink";
import { inkColour } from "./ink/paint";
import { FRAME_LABEL, labelPad, LINE, textPx, type TextMeasure } from "./textLayout";
import { tableInk, tableParts } from "./tableDraw";
import { artLayers, artName, isArtKind } from "./art";
import { innerOf, isMoreKind, MORE_KINDS, MORE_SHAPES, outlineOf, wordBox, type MoreKind } from "./moreShapes";
import { STICKER_PAPER } from "./stickers";
import { timelineItems } from "./timelineDraw";
import { type inFace, laidHere, layWords, listIn, type Measure } from "./wordLayout";
import { readLook, wordLook } from "./wordStyle";
import { apply, invert, multiply, turnOf, type Mat, type Pt } from "./transform";

/** What each kind is on a slide. */
export const SLIDE_SHAPES: Record<BoxKind, SlideShape> = {
  rect: "rect", table: "rect", sticky: "rect", text: "rect", frame: "rect", ellipse: "ellipse", diamond: "diamond", pill: "pill", hexagon: "hexagon", cylinder: "cylinder", drawing: "rect",
  // These go by their own outline (below); the preset is what holds their words.
  icon: "rect", sticker: "rect", ...(Object.fromEntries(MORE_KINDS.map((k) => [k, "rect"])) as Record<MoreKind, SlideShape>),
};

/** Frames that all have one shape keep it; frames of different shapes go on a wide slide, whole, with room at the sides. */
function slideSize(frames: readonly BoxShape[]): { w: number; h: number } {
  const [first] = frames, ratio = first ? first.w / first.h : 0;
  const same = ratio >= 0.25 && ratio <= 4 && frames.every((f) => Math.abs(f.w / f.h / ratio - 1) < 0.01);
  if (!same) return { ...WIDE };
  return ratio >= 1 ? { w: WIDE.w, h: Math.round(WIDE.w / ratio) } : { w: Math.round(WIDE.w * ratio), h: WIDE.w };
}

/** The end PowerPoint draws for each mark. It has no bar and no cross, which are lines of their own on the slide, and its triangles are filled. */
const SLIDE_ENDS: Record<EndMark, boolean | LineEnd> = { none: false, arrow: true, open: "arrow", hollow: "triangle", dot: "oval", diamond: "diamond", bar: false, cross: false };
const slideEnd = (mark: EndMark): boolean | LineEnd => SLIDE_ENDS[mark];

export interface SlideOptions { /** The theme's colours, as hex (`plainPalette`). */ palette: Palette; text: TextMeasure }

/** The deck of these frames, or null when none of them is on the board. */
export function slideDeck(doc: Doc, ids: readonly ShapeId[], title: string, { palette, text }: SlideOptions): Deck | null {
  const layout = new Layout(doc);
  const frames = ids.flatMap((id) => { const f = doc.get(id), m = layout.transform(id); return isBox(f) && f.kind === "frame" && m && f.w > 0 && f.h > 0 ? [{ id, f, m }] : []; });
  if (!frames.length) return null;
  const size = slideSize(frames.map((x) => x.f));
  return { title, size, slides: frames.map(({ id, f, m }) => slideOf(layout, id, f, m, size, palette, text)) };
}

/** The words of a shape as paragraphs with their looks, a list's dots and numbers as the slide's own, so that they can still be edited there. */
function styledBody(s: BoxShape, k: number, pal: Palette, measure: TextMeasure): TextBody | null {
  const look = wordLook(s), all = s.text ?? "";
  if (!laidHere(s.kind, all, look)) return null;
  const px = textPx(s), width: Measure = Object.assign((t: string) => measure.width(t, px), { as: (f: Parameters<typeof inFace>[1]): Measure => (t) => measure.width(t, px, f) });
  const words = layWords(s.kind, all, s.w, s.h, look, width, px), listed = words.lines.some((l) => l.sign), items = listIn(s.kind, all, true), font = look?.font;
  let at = 0;
  const paragraphs = all.split("\n").map((para, n): Paragraph => {
    const it = items?.[n] ?? null, runs: Paragraph["runs"] = [], start = at + (it?.cut ?? 0), stop = at + para.length;
    if (it?.kind === "check") runs.push({ text: `${it.sign} ` });
    for (let i = start; i < stop;) {
      const key = look?.chars?.[i] ?? "", l = readLook(key), ink = l.ink && pal.inks?.[l.ink];
      let j = i + 1;
      while (j < stop && (look?.chars?.[j] ?? "") === key) j++;
      runs.push({ text: all.slice(i, j), ...(l.b ? { bold: true } : {}), ...(l.i ? { italic: true } : {}), ...(l.u ? { underline: true } : {}), ...(l.s ? { strike: true } : {}), ...(ink ? { color: ink } : {}), ...(font === "mono" ? { mono: true } : font ? { face: SLIDE_FACE[font] } : {}) });
      i = j;
    }
    at = stop + 1;
    return { runs, ...(it?.kind === "bullet" ? { bullet: true } : it?.kind === "number" ? { bullet: it.n ?? 1 } : {}), ...(it?.deep ? { level: it.deep } : {}) };
  });
  // A list stands as a block in the middle on the board; on a slide its room at the left does that.
  const place = look?.place ?? (s.kind === "text" ? "top" : "middle"), inset = listed ? words.left - wordBox(s.kind, { x: 0, y: 0, w: s.w, h: s.h }).x : words.side;
  return { paragraphs, size: px * k, color: isSourceLine(s) ? pal.muted : pal.ink, align: listed ? "left" : look?.align ?? (s.kind === "text" ? "left" : "center"), anchor: place, ...(s.kind === "text" && !listed ? {} : { inset: inset * k }) };
}
/** The face a slide names for each font: one that PowerPoint has everywhere. */
const SLIDE_FACE = { serif: "Georgia", hand: "Segoe Print" } as const;

function slideOf(layout: Layout, frame: ShapeId, f: BoxShape, m: Mat, size: { w: number; h: number }, pal: Palette, measure: TextMeasure): Slide {
  // From the board to the slide: the frame turned upright, made to fit, in the middle.
  const k = Math.min(size.w / f.w, size.h / f.h), dx = (size.w - f.w * k) / 2, dy = (size.h - f.h * k) / 2, back = invert(m);
  const at = (p: Pt): Pt => { const q = apply(back, p); return { x: q.x * k + dx, y: q.y * k + dy }; };
  const items: Item[] = [], held = new Set(descendants(layout.tree, frame));
  const ground = flat(f.fill === "none" ? undefined : pal.fills[f.fill]?.fill, pal.ground) ?? pal.ground;
  const centred = (words: string, r: Rect, turn: number, size: number, fill?: string): Item => ({ kind: "box", shape: "rect", ...r, turn, ...(fill ? { fill } : {}), text: { paragraphs: words, size: size * k, color: pal.ink, align: "center", anchor: "middle" } });

  // A timeline's ruler is on its frame, so on the slide it is behind everything (timelineDraw.ts).
  const width = (t: string, px: number) => measure.width(t, px);
  if (f.timeline !== undefined) items.push(...timelineItems(f, k, (p) => ({ x: p.x * k + dx, y: p.y * k + dy }), pal, width));
  for (const id of layout.tree.order) {
    // Not on the board either: a folded mind map branch, and a shape a clipping frame hides altogether.
    if (!held.has(id) || layout.hidden.has(id) || !layout.visible(id)) continue;
    const s = layout.doc.get(id);
    if (isConnector(s)) {
      const line = layout.path(id), dash = lineDashOf(s), color = pal.fills[s.stroke]?.stroke;
      if (!line || !color) continue;
      items.push({ kind: "line", points: line.points.map(at), color, width: linePx(s) * k, dashed: dash !== "solid" && dash, start: slideEnd(markOf(s, "from")), end: slideEnd(markOf(s, "to")), name: "Connector" });
      for (const end of ["from", "to"] as const) {
        const mark = markOf(s, end);
        if (mark !== "bar" && mark !== "cross") continue;
        for (const part of markParts(line.points, end, mark, markSize(linePx(s)))) if ("points" in part) items.push({ kind: "line", points: part.points.map(at), color, width: linePx(s) * k, name: "Connector" });
      }
      if (s.text) {
        const px = textPx(s), mid = at(line.mid), w = (measure.width(s.text, px) + 8) * k, h = px * LINE * k;
        items.push(centred(s.text, { x: mid.x - w / 2, y: mid.y - h / 2, w, h }, 0, px, pal.ground));
      }
      continue;
    }
    const world = layout.transform(id), shape = isBox(s) && Object.hasOwn(SLIDE_SHAPES, s.kind) ? SLIDE_SHAPES[s.kind] : undefined;
    if (!isBox(s) || !world || !shape || !world.every(Number.isFinite)) continue;
    // A drawing is a line that can still be recoloured and moved; a highlighter's is see-through.
    const inked = s.kind === "drawing" ? fitInk(s) : null;
    if (inked) {
      const pts = flatten(inked.pts, inked.nib * 4), color = inkColour(s.stroke, pal), first = pts[0];
      if (color && first) items.push({ kind: "line", points: (pts.length > 1 ? pts : [first, { x: first.x + 0.5, y: first.y }]).map((p) => at(apply(world, p))), color: inked.marker ? `${color.slice(0, 7)}${/^#/.test(color) ? "59" : ""}` : color, width: inked.nib * k, name: inked.marker ? "Highlighter" : "Drawing" });
      continue;
    }
    const mid = at(apply(world, { x: s.w / 2, y: s.h / 2 })), w = s.w * k, h = s.h * k, turn = (turnOf(multiply(back, world)) * 180) / Math.PI;
    const r = { x: mid.x - w / 2, y: mid.y - h / 2, w, h };
    // Slides show a shadow through a fill that is a wash, so over a shadow it is the colour it makes on the slide, unless it is see-through by choice.
    const wash = s.fill === "none" ? undefined : pal.fills[s.fill]?.fill, solid = hasShadow(s) && !isSheer(s) ? flat(wash, ground) : wash, fill = solid && sheerAlpha(s) < 1 && /^#[0-9a-f]{6}$/i.test(solid) ? `${solid}80` : solid, line = s.stroke === "none" ? undefined : pal.fills[s.stroke]?.stroke;
    const edge = edgeDashOf(s), round = pictureOf(s) ? 0 : radiusOf(s);
    // An icon and a sticker are their layers, each a shape in one colour that can be changed on the slide.
    if (isArtKind(s.kind)) {
      const ink = s.fill === "none" || s.fill === "neutral" ? pal.ink : line ?? pal.fills[s.fill]?.stroke ?? pal.ink, art = artLayers({ ...s, w, h }, ink), name = artName(s) ?? undefined;
      for (const l of art?.edge ? art.layers : []) items.push({ kind: "box", shape: "rect", ...r, turn, path: l.segs, line: STICKER_PAPER, lineWidth: (art?.edge ?? 0) + (l.w ?? 0), ...(name ? { name } : {}) });
      for (const l of art?.layers ?? []) items.push({ kind: "box", shape: "rect", ...r, turn, path: l.segs, ...(l.fill ? { fill: l.fill } : {}), ...(l.line ? { line: l.line, lineWidth: l.w ?? 1 } : {}), ...(name ? { name } : {}) });
      continue;
    }
    // A table is its cells: coloured boxes, lines and words that can each be changed on the slide (tableDraw.ts).
    const cells = turn ? null : tableParts(s);
    if (cells) {
      const { soft, edge } = tableInk(s, pal), put = (p: Rect): Rect => ({ x: r.x + p.x * k, y: r.y + p.y * k, w: p.w * k, h: p.h * k });
      items.push({ kind: "box", shape: "rect", ...r, turn: 0, fill: pal.ground, line: edge ?? soft, lineWidth: k });
      for (const c of cells.fills) { const colour = pal.fills[c.fill]?.fill; if (colour) items.push({ kind: "box", shape: "rect", ...put(c.rect), turn: 0, fill: colour }); }
      for (const l of cells.lines) items.push({ kind: "line", points: [{ x: r.x + l.x1 * k, y: r.y + l.y1 * k }, { x: r.x + l.x2 * k, y: r.y + l.y2 * k }], color: l.strong ? edge ?? soft : soft, width: k, dashed: false, start: false, end: false, name: "Table line" });
      for (const w of cells.words) {
        const at = w.align === "right" ? w.x - w.room : w.align === "center" ? w.x - w.room / 2 : w.x;
        items.push({ kind: "box", shape: "rect", ...put({ x: at, y: w.y - w.px * 0.7, w: w.room, h: w.px * 1.4 }), turn: 0, text: { paragraphs: w.text, size: w.px * k, color: pal.ink, align: w.align, anchor: "middle", ...(w.bold ? { bold: true } : {}) } });
      }
      continue;
    }
    // A frame's words are its name, drawn above it.
    const list = checkText(s), words = s.kind === "frame" ? "" : list ?? s.text ?? "", styled = words ? styledBody(s, k, pal, measure) : null;
    items.push({
      kind: "box", shape, ...r, turn, ...(fill ? { fill } : {}), ...(line ? { line, lineWidth: edgePx(s) * k, ...(edge === "solid" ? {} : { dash: edge }) } : {}),
      ...(round ? { round: round * k } : {}), ...(hasShadow(s) ? { shadow: true } : {}),
      ...(isMoreKind(s.kind) ? { path: [...outlineOf(s.kind, w, h), ...innerOf(s.kind, w, h)], within: wordBox(s.kind, { x: 0, y: 0, w, h }), name: MORE_SHAPES[s.kind].name } : {}),
      ...(styled ? { text: styled } : words ? { text: { paragraphs: words, size: textPx(s) * k, color: isSourceLine(s) ? pal.muted : pal.ink, ...(s.kind === "text" ? {} : { align: list === null ? "center" as const : "left" as const, anchor: "middle" as const, inset: labelPad(wordBox(s.kind, { x: 0, y: 0, w: s.w, h: s.h }).w) * k }) } } : {}),
    });
    if (s.kind === "frame" && s.timeline !== undefined && !turn) items.push(...timelineItems(s, k, (p) => ({ x: r.x + p.x * k, y: r.y + p.y * k }), pal, width));
    if (s.kind === "frame" && !turn) {
      const label = FRAME_LABEL.size * k;
      items.push({ kind: "box", shape: "rect", x: r.x, y: r.y - (FRAME_LABEL.gap * k + label * LINE), w, h: label * LINE, text: { paragraphs: s.text || FRAME_LABEL.fallback, size: label, color: pal.muted, anchor: "bottom" } });
    }
  }
  const notes = notesOf(layout.doc, frame);
  return { title: textOf(f) || FRAME_LABEL.fallback, background: ground, items, ...(notes ? { notes } : {}) };
}
