// Export: which shapes a picture of the board holds, and the part of the board it shows. The scope is the current
// selection (with what selected frames hold), one frame and what it holds, or the whole board. The shapes in scope
// become a board of their own (`exportScene`), placed exactly where they are on the canvas and in the same paint order,
// so the PNG (drawn by render.ts) and the SVG (written by exportSvg.ts) are made from one thing and cannot disagree
// about what is in the picture. Pure, and it only reads: the document it is given is never changed.
import { shownBounds, type Clip } from "./clip";
import { attached, descendants, isConnector, isOpaque, withContents, type Doc, type End, type Rect, type Shape, type ShapeId, type Tree } from "./model";
import { Layout } from "./spatial";
import { FRAME_LABEL, type TextMeasure } from "./textLayout";
import { apply, placementOf } from "./transform";

export type ExportScope =
  | { kind: "board" }
  | { kind: "frame"; id: ShapeId }
  | { kind: "selection"; ids: readonly ShapeId[] };

/** The room left around the shapes, in canvas units. */
export const EXPORT_PAD = 16;
/** A PNG has this many pixels per canvas unit, unless the board is too large for it (`pngSize`). */
export const PNG_DENSITY = 2;
/** The longest side and the most pixels a PNG may have: within what every engine's canvas can hold. */
const PNG_MAX_SIDE = 8192, PNG_MAX_PIXELS = 16_000_000;

/** The shapes in scope, in paint order. Empty when the frame or the selected shapes are no longer on the board. */
export function scopeIds(doc: Doc, tree: Tree, scope: ExportScope): ShapeId[] {
  if (scope.kind === "board") return [...tree.order];
  if (scope.kind === "frame") return doc.get(scope.id)?.kind === "frame" ? [scope.id, ...descendants(tree, scope.id)] : [];
  const ids = withContents(tree, scope.ids.filter((id) => doc.has(id)));
  return [...ids].sort((a, b) => (tree.rank.get(a) ?? 0) - (tree.rank.get(b) ?? 0));
}

/**
 * The box around everything the canvas draws for a shape: its own box, turned as it is, and for a frame also its name
 * above the top-left corner (which can be wider than the frame).
 */
export function drawnBounds(layout: Layout, id: ShapeId, text: TextMeasure): Rect | undefined {
  const s = layout.doc.get(id), m = layout.transform(id), box = layout.visible(id);
  if (isOpaque(s)) return undefined; // a kind this build cannot draw is not in any picture
  if (!s || !m || !box || isConnector(s) || s.kind !== "frame") return box;
  const top = -(FRAME_LABEL.gap + FRAME_LABEL.size), right = Math.max(s.w, text.width(s.text || FRAME_LABEL.fallback, FRAME_LABEL.size));
  const clips = layout.clipOf(id);
  if (clips.length) {
    // A frame inside a clipping frame: what shows of its box, and what shows of its name above it.
    const name = shownBounds([{ x: 0, y: top }, { x: right, y: top }, { x: right, y: 0 }, { x: 0, y: 0 }].map((p) => apply(m, p)), clips);
    if (!name) return box;
    const x = Math.min(box.x, name.x), y = Math.min(box.y, name.y);
    return { x, y, w: Math.max(box.x + box.w, name.x + name.w) - x, h: Math.max(box.y + box.h, name.y + name.h) - y };
  }
  const pts = [{ x: 0, y: top }, { x: right, y: top }, { x: 0, y: s.h }, { x: right, y: s.h }, { x: s.w, y: s.h }].map((p) => apply(m, p));
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y), x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export interface ExportScene {
  /** A board holding only the shapes in scope, each where the canvas has it. */
  layout: Layout;
  /** The part of the board the picture shows: tight around what is drawn, plus the padding, on whole canvas units. */
  bounds: Rect;
}

/**
 * The picture's contents and bounds, or null when the scope holds nothing to draw. A frame clips only when it is set
 * to (`BoxShape.clip`), so a shape that reaches outside any other frame is in the picture whole and the bounds grow to
 * hold it, except for the scope of one frame (`frameOnly` below), whose picture is the frame and its name with the
 * padding around them. What a clipping frame cuts away on the board is cut away here too and does not widen the
 * picture, whether or not that frame is itself in the scope: the picture is of what the board shows.
 */
export function exportScene(doc: Doc, scope: ExportScope, text: TextMeasure, pad = EXPORT_PAD): ExportScene | null {
  const whole = new Layout(doc);
  // A selection can omit the ancestor that folded a branch, so resolve visibility on the whole board first.
  const hidden = whole.hidden;
  const ids = scopeIds(doc, whole.tree, scope).filter(id => !hidden.has(id)), inScope = new Set(ids);
  const sub = new Map<ShapeId, Shape>(), lifted = new Map<ShapeId, readonly Clip[]>();
  let top = 0;
  for (const id of ids) {
    const s = doc.get(id), parent = whole.tree.parents.get(id) ?? "root";
    if (!s || isOpaque(s)) continue; // a placeholder is never exported
    if (parent !== "root" && inScope.has(parent)) { sub.set(id, s); continue; }
    // Lifted out of a frame that is not in the picture: the clipping frames it was under there still cut it.
    const under = whole.under(id, parent);
    if (under.length) lifted.set(id, under);
    if (isConnector(s)) {
      // A connector whose frame is not in the picture keeps its line: its free ends are moved to canvas coordinates.
      // An end on a shape outside the picture leaves the connector undrawn (the scene's layout finds no line for it).
      const space = whole.space(parent), lift = (e: End): End => { if (attached(e)) return e; const p = apply(space, e); return { x: p.x, y: p.y }; };
      sub.set(id, { ...s, parent: { id: "root", pos: `${String(top++).padStart(9, "0")}5` }, from: lift(s.from), to: lift(s.to) });
      continue;
    }
    const m = whole.transform(id);
    if (!m) continue;
    // A shape whose frame is not in the picture stands on its own, where the frame had put it. Positions are numbered
    // again in paint order: the ones in the doc are only comparable among the children of one frame.
    const pos = `${String(top++).padStart(9, "0")}5`;
    sub.set(id, s.parent.id === "root" ? { ...s, parent: { id: "root", pos } } : { ...s, parent: { id: "root", pos }, ...placementOf(m, s.w, s.h) });
  }
  const layout = new Layout(sub, undefined, lifted);
  // One frame exported is a slide, and presenting (PresentMode, wired in navigation.tsx) fits the stage to the frame's
  // world bounds over the live canvas, which does not clip: what hangs out of the frame shows in the margin around it
  // and is cut where the stage ends. The picture matches that, and not a clip at the frame's edge: it is the frame
  // with its name and the padding, and what reaches past that is cut at the picture's edge. One bounds rule gives
  // both formats the crop (the SVG's viewBox and size, the PNG's canvas), so nothing else has to clip. A turned frame
  // is cropped to its world bounding box (`drawnBounds` already turns the corners), as presenting's `worldBounds` has it.
  const frameOnly = scope.kind === "frame" ? scope.id : null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const id of sub.keys()) {
    if (layout.hidden.has(id)) continue; // a folded mind map branch is not in the picture
    if (frameOnly !== null && id !== frameOnly) continue;
    const b = drawnBounds(layout, id, text); // nothing for a shape a clipping frame hides altogether
    if (!b || ![b.x, b.y, b.w, b.h].every(Number.isFinite)) continue;
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
  }
  if (x0 > x1 || y0 > y1) return null;
  const x = Math.floor(x0 - pad), y = Math.floor(y0 - pad);
  return { layout, bounds: { x, y, w: Math.max(1, Math.ceil(x1 + pad) - x), h: Math.max(1, Math.ceil(y1 + pad) - y) } };
}

/**
 * The PNG's size in pixels: `density` pixels per canvas unit, fewer when that would be more than a canvas can hold.
 * `scale` is the density really used.
 */
export function pngSize(bounds: Pick<Rect, "w" | "h">, density = PNG_DENSITY): { w: number; h: number; scale: number } {
  const w = Math.max(1, bounds.w), h = Math.max(1, bounds.h);
  const scale = Math.min(density, PNG_MAX_SIDE / w, PNG_MAX_SIDE / h, Math.sqrt(PNG_MAX_PIXELS / (w * h)));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)), scale };
}

/** The file name an export is offered under: "canvas-" and what was exported ("board", "selection", a frame's name). */
export function exportName(what: string, ext: "png" | "svg" | "pptx"): string {
  const slug = what.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 60).replace(/^-+|-+$/g, "");
  return `canvas-${slug || "export"}.${ext}`;
}
