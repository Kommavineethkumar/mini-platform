// Export: the board's frames as a deck of slides (a PowerPoint file). The deck is the one that presents (slides.ts): the
// frames in their order, without the skipped ones, each with its name as the slide's title and its speaker notes. What a
// frame holds becomes shapes and text that can still be edited, placed as they are on the board, in the theme's colours.
//
// Pure: a document and frame ids in, a `Deck` out (`@mini/deck` writes the file).
//
// ADDING A SHAPE KIND: give it a shape in `SLIDE_SHAPES`. A kind with no entry is left out of the slide; it never throws.
import { isSourceLine } from "./fromLine";
import { flat, WIDE, type BoxShape as SlideShape, type Deck, type Item, type Rect, type Slide } from "@mini/deck";
import { descendants, isBox, isConnector, textOf, type BoxKind, type BoxShape, type Doc, type ShapeId } from "./model";
import { lineWeight, type Palette } from "./render";
import { Layout } from "./spatial";
import { notesOf } from "./speakerNotes";
import { checkText } from "./checklist";
import { FRAME_LABEL, labelPad, LINE, textPx, type TextMeasure } from "./textLayout";
import { tableInk, tableParts } from "./tableDraw";
import { artLayers, artName, isArtKind } from "./art";
import { innerOf, isMoreKind, MORE_KINDS, MORE_SHAPES, outlineOf, wordBox, type MoreKind } from "./moreShapes";
import { STICKER_PAPER } from "./stickers";
import { timelineItems } from "./timelineDraw";
import { apply, invert, multiply, turnOf, type Mat, type Pt } from "./transform";

/** What each kind is on a slide. */
export const SLIDE_SHAPES: Record<BoxKind, SlideShape> = {
  rect: "rect", table: "rect", sticky: "rect", text: "rect", frame: "rect", ellipse: "ellipse", diamond: "diamond", pill: "pill", hexagon: "hexagon", cylinder: "cylinder",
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

export interface SlideOptions { /** The theme's colours, as hex (`plainPalette`). */ palette: Palette; text: TextMeasure }

/** The deck of these frames, or null when none of them is on the board. */
export function slideDeck(doc: Doc, ids: readonly ShapeId[], title: string, { palette, text }: SlideOptions): Deck | null {
  const layout = new Layout(doc);
  const frames = ids.flatMap((id) => { const f = doc.get(id), m = layout.transform(id); return isBox(f) && f.kind === "frame" && m && f.w > 0 && f.h > 0 ? [{ id, f, m }] : []; });
  if (!frames.length) return null;
  const size = slideSize(frames.map((x) => x.f));
  return { title, size, slides: frames.map(({ id, f, m }) => slideOf(layout, id, f, m, size, palette, text)) };
}

function slideOf(layout: Layout, frame: ShapeId, f: BoxShape, m: Mat, size: { w: number; h: number }, pal: Palette, measure: TextMeasure): Slide {
  // From the board to the slide: the frame turned upright, made to fit, in the middle.
  const k = Math.min(size.w / f.w, size.h / f.h), dx = (size.w - f.w * k) / 2, dy = (size.h - f.h * k) / 2, back = invert(m);
  const at = (p: Pt): Pt => { const q = apply(back, p); return { x: q.x * k + dx, y: q.y * k + dy }; };
  const items: Item[] = [], held = new Set(descendants(layout.tree, frame));
  const centred = (words: string, r: Rect, turn: number, size: number, fill?: string): Item => ({ kind: "box", shape: "rect", ...r, turn, ...(fill ? { fill } : {}), text: { paragraphs: words, size: size * k, color: pal.ink, align: "center", anchor: "middle" } });

  // A timeline's ruler is on its frame, so on the slide it is behind everything (timelineDraw.ts).
  const width = (t: string, px: number) => measure.width(t, px);
  if (f.timeline !== undefined) items.push(...timelineItems(f, k, (p) => ({ x: p.x * k + dx, y: p.y * k + dy }), pal, width));
  for (const id of layout.tree.order) {
    // Not on the board either: a folded mind map branch, and a shape a clipping frame hides altogether.
    if (!held.has(id) || layout.hidden.has(id) || !layout.visible(id)) continue;
    const s = layout.doc.get(id);
    if (isConnector(s)) {
      const line = layout.path(id), color = pal.fills[s.stroke]?.stroke;
      if (!line || !color) continue;
      items.push({ kind: "line", points: line.points.map(at), color, width: 1.5 * lineWeight(s.line) * k, dashed: s.line === "dashed", start: s.fromHead === "arrow", end: s.toHead === "arrow", name: "Connector" });
      if (s.text) {
        const px = textPx(s), mid = at(line.mid), w = (measure.width(s.text, px) + 8) * k, h = px * LINE * k;
        items.push(centred(s.text, { x: mid.x - w / 2, y: mid.y - h / 2, w, h }, 0, px, pal.ground));
      }
      continue;
    }
    const world = layout.transform(id), shape = isBox(s) && Object.hasOwn(SLIDE_SHAPES, s.kind) ? SLIDE_SHAPES[s.kind] : undefined;
    if (!isBox(s) || !world || !shape || !world.every(Number.isFinite)) continue;
    const mid = at(apply(world, { x: s.w / 2, y: s.h / 2 })), w = s.w * k, h = s.h * k, turn = (turnOf(multiply(back, world)) * 180) / Math.PI;
    const r = { x: mid.x - w / 2, y: mid.y - h / 2, w, h };
    const fill = s.fill === "none" ? undefined : pal.fills[s.fill]?.fill, line = s.stroke === "none" ? undefined : pal.fills[s.stroke]?.stroke;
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
    const list = checkText(s), words = s.kind === "frame" ? "" : list ?? s.text ?? "";
    items.push({
      kind: "box", shape, ...r, turn, ...(fill ? { fill } : {}), ...(line ? { line, lineWidth: k } : {}),
      ...(isMoreKind(s.kind) ? { path: [...outlineOf(s.kind, w, h), ...innerOf(s.kind, w, h)], within: wordBox(s.kind, { x: 0, y: 0, w, h }), name: MORE_SHAPES[s.kind].name } : {}),
      ...(words ? { text: { paragraphs: words, size: textPx(s) * k, color: isSourceLine(s) ? pal.muted : pal.ink, ...(s.kind === "text" ? {} : { align: list === null ? "center" as const : "left" as const, anchor: "middle" as const, inset: labelPad(wordBox(s.kind, { x: 0, y: 0, w: s.w, h: s.h }).w) * k }) } } : {}),
    });
    if (s.kind === "frame" && s.timeline !== undefined && !turn) items.push(...timelineItems(s, k, (p) => ({ x: r.x + p.x * k, y: r.y + p.y * k }), pal, width));
    if (s.kind === "frame" && !turn) {
      const label = FRAME_LABEL.size * k;
      items.push({ kind: "box", shape: "rect", x: r.x, y: r.y - (FRAME_LABEL.gap * k + label * LINE), w, h: label * LINE, text: { paragraphs: s.text || FRAME_LABEL.fallback, size: label, color: pal.muted, anchor: "bottom" } });
    }
  }
  const ground = flat(f.fill === "none" ? undefined : pal.fills[f.fill]?.fill, pal.ground) ?? pal.ground, notes = notesOf(layout.doc, frame);
  return { title: textOf(f) || FRAME_LABEL.fallback, background: ground, items, ...(notes ? { notes } : {}) };
}
