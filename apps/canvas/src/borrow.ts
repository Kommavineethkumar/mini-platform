// Borrow a look (Labs, `labsBorrow`, off by default): with shapes selected, hold Alt (Option on a Mac) and point at any
// other shape, and the selection is shown wearing that shape's look; click to keep it, let go of Alt to leave it as it
// was. A box lends its fill and outline, a connector its colour, route, heads and line style; between a box and a
// connector only the colour carries. How large the words are goes with it, to shapes of a kind that have words. The switch is for this alone: Copy look and Paste look (Mod+Alt+C, Mod+Alt+V, the right-click
// menu, the command menu) are there for everyone and carry a look to shapes far apart on the board. It only ever writes fields Inspect already writes.
import { cornered } from "./drawStyle";
import { isLocked } from "./layerFlags";
import { patchOps, type ShapePatch } from "./review";
import { isBox, isConnector, type BoxShape, type Connector, type Doc, type DocOp, type Fill, type Head, type Line, type Route, type Shape, type ShapeId } from "./model";
import { sizable, sizableIn, sizeOf, type SizeChoice } from "./textSize";
import { wordy } from "./wordOps";
import { looksOf, marksFor, type TextMarks } from "./wordStyle";

/** The Canvas app's own Labs switch (manifest setting `labsBorrow`): only an explicit `true` turns it on. */
export const borrowLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsBorrow === true;

/** A look, as the shape it came from has it: a box's two colours, or a connector's colour and how it is drawn, and how large its words are when it has any. */
export type Look =
  | ({ from: "box"; fill: Fill; stroke: Fill; size?: SizeChoice; words?: WordsLook } & BoxLook)
  | ({ from: "connector"; size?: SizeChoice; stroke: Fill; route: Route; fromHead: Head; toHead: Head; line: Line | undefined } & LineLook);
/** The rest of how each is drawn (drawStyle.ts), as it is stored: what is plain is not there, and is taken off the shape that wears the look. */
type BoxLook = { [K in "weight" | "dash" | "corners" | "sheer" | "shadow"]?: BoxShape[K] | undefined };
type LineLook = { [K in "curve" | "fromMark" | "toMark" | "weight" | "dash"]?: Connector[K] | undefined };
const boxLook = (s: BoxLook): BoxLook => ({ weight: s.weight, dash: s.dash, corners: s.corners, sheer: s.sheer, shadow: s.shadow });
const lineLook = (s: LineLook): LineLook => ({ curve: s.curve, fromMark: s.fromMark, toMark: s.toMark, weight: s.weight, dash: s.dash });

/** How words look as a whole: where they stand, their font, and the marks and colour all of them have. Marks on some words stay with those words. */
type WordsLook = Pick<BoxShape, "textAlign" | "textPlace" | "textFont"> & { textMarks: TextMarks | undefined };
const wordsLookOf = (s: BoxShape): WordsLook => {
  const marks = marksFor(s.text ?? "", looksOf(s));
  return { textAlign: s.textAlign, textPlace: s.textPlace, textFont: s.textFont, textMarks: marks?.[0] === "all" ? marks : undefined } as WordsLook;
};
/** What the words of `s` take of it: only what differs, and nothing of the marks when only some of its own words have them and the look has none. */
function wordsPatch(s: BoxShape, w: WordsLook): Partial<BoxShape> | null {
  const own = wordsLookOf(s), out: Record<string, unknown> = {};
  for (const k of ["textAlign", "textPlace", "textFont"] as const) if (own[k] !== w[k]) out[k] = w[k];
  if (JSON.stringify(own.textMarks) !== JSON.stringify(w.textMarks)) Object.assign(out, { textMarks: w.textMarks });
  return Object.keys(out).length ? out as Partial<BoxShape> : null;
}

/** The look a shape lends, or null for one this build does not know. */
export function lookOf(s: Shape | undefined): Look | null {
  const size = sizable(s) ? { size: sizeOf(s) } : {};
  if (isConnector(s)) return { ...size, from: "connector", stroke: s.stroke, route: s.route, fromHead: s.fromHead, toHead: s.toHead, line: s.line, ...lineLook(s) };
  if (isBox(s)) return { ...size, from: "box", fill: s.fill, stroke: s.stroke, ...boxLook(s), ...(wordy(s) ? { words: wordsLookOf(s) } : {}) };
  return null;
}

/** The colour a look carries across kinds: a box's fill (its outline when it has none), a connector's line. */
const colourOf = (look: Look): Fill => (look.from === "connector" ? look.stroke : look.fill !== "none" ? look.fill : look.stroke);

/** What `look` writes onto shape `s`: everything when they are of a kind, only the colour across kinds. */
export function lookPatch(s: Shape, look: Look): ShapePatch | null {
  if (isConnector(s)) {
    if (look.from === "connector") return { stroke: look.stroke, route: look.route, fromHead: look.fromHead, toHead: look.toHead, line: look.line, ...lineLook(look) };
    const c = colourOf(look);
    return c === "none" ? null : { stroke: c };
  }
  if (!isBox(s)) return null;
  // A drawing has one colour, its line's.
  if (s.kind === "drawing") { const c = look.from === "connector" ? look.stroke : colourOf(look); return c === "none" ? null : { stroke: c }; }
  if (look.from === "box") return s.kind === "text" ? { stroke: look.stroke } : { fill: look.fill, stroke: look.stroke, ...(s.kind === "table" ? {} : boxLook(look)), ...(cornered(s) ? {} : { corners: s.corners }) };
  // A connector's colour on a box: its fill takes it, and its outline too unless the box has none (a sticky keeps none).
  return s.kind === "text" ? null : { fill: look.stroke, ...(s.stroke !== "none" ? { stroke: look.stroke } : {}) };
}

/** The shapes in `ids` whose words take the size of the look: those with words, of the kind it came from. */
export const resized = (doc: Doc, ids: readonly ShapeId[], look: Look): ShapeId[] =>
  look.size === undefined ? [] : sizableIn(doc, ids).filter((id) => { const s = doc.get(id); return isConnector(s) === (look.from === "connector") && sizable(s) && sizeOf(s) !== look.size; });

/** The edit that gives every shape in `ids` the look, as one undo step; shapes that already wear it, and locked ones, are left alone. The words' size is `sizeOps`, as a box may make room for them. */
export function borrowOps(doc: Doc, ids: readonly ShapeId[], look: Look, sizeOps: readonly DocOp[] = []): DocOp[] {
  const ops: DocOp[] = [...sizeOps];
  for (const id of new Set(ids)) {
    const s = doc.get(id), patch = s && !isLocked(s) ? lookPatch(s, look) : null;
    if (patch) ops.push(...patchOps(doc, [id], patch));
    const words = look.from === "box" && look.words && wordy(s) && !isLocked(s) ? wordsPatch(s, look.words) : null;
    if (words) ops.push({ op: "update", id, patch: words });
  }
  return ops;
}

/** The selection as it would look wearing `look`, to draw before the click: each changed shape, whole. */
export function borrowPreview(doc: Doc, ids: readonly ShapeId[], look: Look): Map<ShapeId, Shape> {
  const out = new Map<ShapeId, Shape>();
  const sized = resized(doc, ids, look).map((id): DocOp => ({ op: "update", id, patch: { textSize: look.size === "normal" ? undefined : look.size } as Partial<Shape> }));
  for (const op of borrowOps(doc, ids, look, sized)) {
    if (op.op !== "update") continue;
    const s = out.get(op.id) ?? doc.get(op.id);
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
