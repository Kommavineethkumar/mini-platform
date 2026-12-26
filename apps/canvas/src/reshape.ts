// Changing what a shape is without drawing it again: a rectangle becomes a diamond, a sticky note becomes a box, and the
// words, the place, the size, the lines joined to it and its comments all stay. Pure: the edit is one list of ops, so one
// undo step.
import { cardOf } from "./cards";
import { isLocked } from "./layerFlags";
import { isMoreKind, type MoreKind } from "./moreShapes";
import { pictureOf } from "./pictures";
import { thingOf } from "./things";
import { pageOf } from "./pages/page";
import { isBox, type BoxKind, type BoxShape, type Doc, type DocOp, type Shape, type ShapeId } from "./model";

/** The kinds one shape can turn into another of, in the order the shape picker has them. Text has no outline to change and a frame holds other shapes, so neither is here. */
export const RESHAPE_KINDS = ["rect", "ellipse", "diamond", "pill", "hexagon", "cylinder", "sticky"] as const satisfies readonly BoxKind[];
/** The same, and the shapes of the library, which are picked in its panel (LibraryPanel.tsx): a menu keeps to the first ones. */
export type ReshapeKind = (typeof RESHAPE_KINDS)[number] | MoreKind;

const isReshapeKind = (kind: string): kind is ReshapeKind => (RESHAPE_KINDS as readonly string[]).includes(kind) || isMoreKind(kind);
/** Whether this shape can be made another: not a card of a session board or of another app's thing, whose words are laid out for its box, nor a picture, nor locked. */
export const reshapable = (s: Shape | undefined): s is BoxShape => isBox(s) && !isLocked(s) && isReshapeKind(s.kind) && !cardOf(s) && !thingOf(s, false) && !pageOf(s) && !pictureOf(s);

/** The kind every changeable shape among `ids` has, else null (mixed, or none can change). */
export function kindOf(doc: Doc, ids: readonly ShapeId[]): ReshapeKind | null {
  const kinds = new Set(ids.map((id) => doc.get(id)).filter(reshapable).map((s) => s.kind as ReshapeKind)), [only] = kinds;
  return kinds.size === 1 && only ? only : null;
}

/** Whether making the selection `kind` would change anything. */
export const canReshape = (doc: Doc, ids: readonly ShapeId[], kind: ReshapeKind): boolean => ids.some((id) => { const s = doc.get(id); return reshapable(s) && s.kind !== kind; });

/**
 * The updates that make every changeable shape among `ids` a `kind`. The colour stays; only the outline follows the kind, since
 * a sticky note has none and any other shape reads by its own: it comes off for a sticky, and is the fill's colour after one.
 */
export function reshapeOps(doc: Doc, ids: readonly ShapeId[], kind: ReshapeKind): DocOp[] {
  const ops: DocOp[] = [];
  for (const id of new Set(ids)) {
    const s = doc.get(id);
    if (!reshapable(s) || s.kind === kind) continue;
    const patch: Partial<BoxShape> = { kind };
    if (kind === "sticky") {
      // A sticky with no fill would be words on nothing: it takes the colour its outline had.
      if (s.fill === "none") patch.fill = s.stroke === "none" ? "progress" : s.stroke;
      if (s.stroke !== "none") patch.stroke = "none";
    } else if (s.kind === "sticky" && s.stroke === "none" && s.fill !== "none") patch.stroke = s.fill;
    ops.push({ op: "update", id, patch });
  }
  return ops;
}
