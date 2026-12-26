// The next sticky note beside one, for writing several in a row: Tab while typing in a note. Same colour, same size, in the same
// place on the board or in the same frame, to its right. A spot that is taken is passed over, and at the edge of a frame the notes
// go on in a new row. Pure.
import { edgePos, isBox, type BoxShape, type DocOp, type Rect, type ShapeId, type World } from "./model";
import { boxBounds, localMatrix } from "./transform";

/** The space between two notes, unless the note's own neighbour on the left stands at another. */
export const NOTE_GAP = 24;
/** A neighbour further than this is not a row the note is part of. */
const NEAR = 80;

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const level = (a: Rect, b: Rect) => a.y < b.y + b.h && b.y < a.y + a.h;

/** What makes the next note beside `from`; null when that is no sticky note, or is gone. */
export function nextNoteOps(w: World, from: ShapeId, id: ShapeId): DocOp[] | null {
  const s = w.doc.get(from), parent = w.tree.parents.get(from);
  if (!isBox(s) || s.kind !== "sticky" || parent === undefined) return null;
  const own = boxBounds(localMatrix(s), s.w, s.h);
  const others = (w.tree.children.get(parent) ?? []).flatMap((o) => { const b = w.doc.get(o); return o !== from && isBox(b) ? [boxBounds(localMatrix(b), b.w, b.h)] : []; });
  const left = Math.max(-Infinity, ...others.filter((o) => level(o, own) && o.x + o.w <= own.x).map((o) => o.x + o.w));
  const gap = own.x - left > 0 && own.x - left <= NEAR ? own.x - left : NOTE_GAP;
  // A note that grew down for a lot of words does not hand its height on.
  const h = Math.min(s.h, Math.max(s.w, 160)), size: Rect = { ...own, h: own.h - s.h + h };
  const frame = parent === "root" ? undefined : w.doc.get(parent), edge = isBox(frame) ? frame.w : Infinity;
  const row = Math.min(own.x, ...others.filter((o) => level(o, own)).map((o) => o.x));
  let x = own.x + own.w + gap, y = own.y;
  for (let tries = 0; tries < 400; tries++) {
    if (x + own.w > edge && x > row) { x = row; y += own.h + gap; }
    const spot = { ...size, x, y }, hit = others.find((o) => overlaps(o, spot));
    if (!hit) break;
    x = hit.x + hit.w + gap;
  }
  const shape: BoxShape = { kind: "sticky", parent: { id: parent, pos: edgePos(w.doc, w.tree, parent, "front") }, x: Math.round(s.x + x - own.x), y: Math.round(s.y + y - own.y), w: s.w, h, rot: s.rot, fill: s.fill, stroke: s.stroke, ...(s.textSize ? { textSize: s.textSize } : {}), ...(s.textAlign ? { textAlign: s.textAlign } : {}), ...(s.textPlace ? { textPlace: s.textPlace } : {}), ...(s.textFont ? { textFont: s.textFont } : {}) };
  return [{ op: "create", id, shape }];
}
