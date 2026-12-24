// Borrow a look (Labs, `labsBorrow`, off by default): with shapes selected, hold Alt (Option on a Mac) and point at any
// other shape, and the selection is shown wearing that shape's look; click to keep it, let go of Alt to leave it as it
// was. A box lends its fill and outline, a connector its colour, route, heads and line style; between a box and a
// connector only the colour carries. The look can also be copied and pasted from the command menu or with Mod+Alt+C and
// Mod+Alt+V, so it travels to shapes far apart on the board. It only ever writes fields Inspect already writes.
import { isLocked } from "./layerFlags";
import { patchOps, type ShapePatch } from "./review";
import { isBox, isConnector, type Doc, type DocOp, type Fill, type Head, type Line, type Route, type Shape, type ShapeId } from "./model";

/** The Canvas app's own Labs switch (manifest setting `labsBorrow`): only an explicit `true` turns it on. */
export const borrowLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsBorrow === true;

/** A look, as the shape it came from has it: a box's two colours, or a connector's colour and how it is drawn. */
export type Look =
  | { from: "box"; fill: Fill; stroke: Fill }
  | { from: "connector"; stroke: Fill; route: Route; fromHead: Head; toHead: Head; line: Line | undefined };

/** The look a shape lends, or null for one this build does not know. */
export function lookOf(s: Shape | undefined): Look | null {
  if (isConnector(s)) return { from: "connector", stroke: s.stroke, route: s.route, fromHead: s.fromHead, toHead: s.toHead, line: s.line };
  if (isBox(s)) return { from: "box", fill: s.fill, stroke: s.stroke };
  return null;
}

/** The colour a look carries across kinds: a box's fill (its outline when it has none), a connector's line. */
const colourOf = (look: Look): Fill => (look.from === "connector" ? look.stroke : look.fill !== "none" ? look.fill : look.stroke);

/** What `look` writes onto shape `s`: everything when they are of a kind, only the colour across kinds. */
export function lookPatch(s: Shape, look: Look): ShapePatch | null {
  if (isConnector(s)) {
    if (look.from === "connector") return { stroke: look.stroke, route: look.route, fromHead: look.fromHead, toHead: look.toHead, line: look.line };
    const c = colourOf(look);
    return c === "none" ? null : { stroke: c };
  }
  if (!isBox(s)) return null;
  if (look.from === "box") return s.kind === "text" ? { stroke: look.stroke } : { fill: look.fill, stroke: look.stroke };
  // A connector's colour on a box: its fill takes it, and its outline too unless the box has none (a sticky keeps none).
  return s.kind === "text" ? null : { fill: look.stroke, ...(s.stroke !== "none" ? { stroke: look.stroke } : {}) };
}

/** The edit that gives every shape in `ids` the look, as one undo step; shapes that already wear it, and locked ones, are left alone. */
export function borrowOps(doc: Doc, ids: readonly ShapeId[], look: Look): DocOp[] {
  const ops: DocOp[] = [];
  for (const id of new Set(ids)) {
    const s = doc.get(id), patch = s && !isLocked(s) ? lookPatch(s, look) : null;
    if (patch) ops.push(...patchOps(doc, [id], patch));
  }
  return ops;
}

/** The selection as it would look wearing `look`, to draw before the click: each changed shape, whole. */
export function borrowPreview(doc: Doc, ids: readonly ShapeId[], look: Look): Map<ShapeId, Shape> {
  const out = new Map<ShapeId, Shape>();
  for (const op of borrowOps(doc, ids, look)) {
    if (op.op !== "update") continue;
    const s = doc.get(op.id);
    if (!s) continue;
    const next: Record<string, unknown> = { ...s, ...op.patch };
    for (const k of Object.keys(op.patch)) if (next[k] === undefined) delete next[k];
    out.set(op.id, next as unknown as Shape);
  }
  return out;
}

/** The shape under the pointer that can lend a look to the selection: any known shape that is not itself selected. */
export function lender(doc: Doc, selection: readonly ShapeId[], hit: ShapeId | null): ShapeId | null {
  if (!hit || selection.includes(hit) || !selection.length) return null;
  return lookOf(doc.get(hit)) ? hit : null;
}
