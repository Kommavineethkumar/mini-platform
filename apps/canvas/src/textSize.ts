// Text size: the words of one shape drawn Small, Normal or Large. It is kept on the shape as `textSize`, and Normal is kept
// as nothing at all, so a board nobody touched is stored as it always was. A build that does not know the field keeps it and
// draws the words at the one size it has. Pure: the choice (ColourBar.tsx, BoardContextMenu.tsx, a command) is one list of ops.
import { cardOf } from "./cards";
import { isLocked } from "./layerFlags";
import { isBox, isConnector, type BoxShape, type Connector, type Doc, type DocOp, type Shape, type ShapeId } from "./model";
import { pictureOf } from "./pictures";
import { heightFor, grows, type Measure } from "./textFit";
import { thingOf } from "./things";
import { pageOf } from "./pages/page";
import { textPx, type TextSize } from "./textLayout";
import { wordLook } from "./wordStyle";

/** The sizes offered, in order, as a person reads them. */
export const TEXT_SIZES = [["small", "Small"], ["normal", "Normal"], ["large", "Large"]] as const satisfies readonly (readonly [TextSize | "normal", string])[];
export type SizeChoice = (typeof TEXT_SIZES)[number][0];

/** What the shape's words are drawn at now; a size this build does not know reads as Normal. */
export const sizeOf = (s: { textSize?: unknown }): SizeChoice => (s.textSize === "small" || s.textSize === "large" ? s.textSize : "normal");

/** Whether a size can be chosen for this shape: it has words, a line's label too, and they are its own. A frame's name, a caption, a card's words and a cable's have a size of their own. */
export const sizable = (s: Shape | undefined): s is BoxShape | Connector =>
  isConnector(s) ? !!s.text?.trim() && s.cable === undefined
    : isBox(s) && s.kind !== "frame" && s.kind !== "drawing" && (s.kind === "table" || !!s.text?.trim()) && !cardOf(s) && !thingOf(s, false) && !pageOf(s) && !pictureOf(s);

/** The size one step larger or smaller than what these are all drawn at; of several sizes, a step from the largest (or the smallest). Null at the end, or with no words. */
export function sizeStep(doc: Doc, ids: readonly ShapeId[], by: 1 | -1): SizeChoice | null {
  const at = ids.map((id) => doc.get(id)).filter(sizable).map((s) => TEXT_SIZES.findIndex(([size]) => size === sizeOf(s)));
  if (!at.length) return null;
  const last = TEXT_SIZES.length - 1, low = Math.min(...at), high = Math.max(...at);
  if (by > 0 ? low === last : high === 0) return null;
  return TEXT_SIZES[by > 0 ? Math.min(last, low === high ? high + 1 : high) : Math.max(0, low === high ? low - 1 : low)]?.[0] ?? null;
}
/** The keys that make the words of the selection larger and smaller: what the key types, wherever a keyboard has it. */
export const SIZE_KEYS = { larger: ">", smaller: "<" } as const;

/** The selected shapes a choice of size is for: those with words that are not locked. */
export const sizableIn = (doc: Doc, ids: readonly ShapeId[]): ShapeId[] => ids.filter((id) => sizable(doc.get(id)) && !isLocked(doc.get(id)));

/** The size all of these have, else null (mixed, or none has words). */
export function sizeNow(doc: Doc, ids: readonly ShapeId[]): SizeChoice | null {
  const sizes = new Set(ids.map((id) => doc.get(id)).filter(sizable).map(sizeOf)), [only] = sizes;
  return sizes.size === 1 && only ? only : null;
}

/** A note or a text box no taller than its words was made to fit them; it may get shorter again, down to about what it was drawn at. */
export const LEAST = { sticky: (s: BoxShape) => Math.max(s.w, 160), text: () => 40 };

/**
 * The updates that draw the words of these shapes at `size`. A note and a text box make room for larger words, as they do
 * while typed into, and one that only just held its words follows them back. `measure` gives the width of text at a font size.
 */
export function textSizeOps(doc: Doc, ids: readonly ShapeId[], size: SizeChoice, measure: (px: number) => Measure): DocOp[] {
  const ops: DocOp[] = [], textSize = size === "normal" ? undefined : size;
  for (const id of new Set(ids)) {
    const s = doc.get(id);
    if (!sizable(s) || isLocked(s) || sizeOf(s) === size) continue;
    const patch: Partial<BoxShape> = { textSize } as Partial<BoxShape>;
    if (isBox(s) && grows(s.kind)) {
      const tall = (px: number, least: number) => heightFor(s.kind, s.text ?? "", s.w, least, measure(px), px, wordLook(s));
      const least = tall(textPx(s), 0) === s.h ? Math.min(s.h, LEAST[s.kind as "sticky" | "text"](s)) : s.h, h = tall(textPx({ textSize }), least);
      if (h !== s.h) patch.h = h;
    }
    ops.push({ op: "update", id, patch });
  }
  return ops;
}

/** "Sticky note text is large now." and "Text of 3 shapes is large now." */
export const sizeWords = (names: readonly string[], size: SizeChoice): string =>
  `${names.length === 1 ? `Text in ${names[0]}` : `Text in ${names.length} shapes`} is ${size === "normal" ? "normal size" : size} now.`;
