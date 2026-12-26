// What the board says for itself through its one status line (BoardView's `sr-only` region): a shape this person just
// added, with the way back; the tool picked by its key; and the zoom once it has rested. Pure words, no DOM, so the
// wording is tested without a board. What App says (`said`) goes through the same line; the newer of the two is shown.
import type { Doc, ShapeId } from "./model";
import { kindName } from "./kinds";
import type { OrderSide } from "./stacking";

/** "Rectangle added. Undo takes it back." for one shape, "3 shapes added. Undo takes them back." for more. */
export function addedWords(kinds: readonly (string | undefined)[]): string {
  if (kinds.length === 1) return `${kinds[0] ? kindName(kinds[0]) : "Shape"} added. Undo takes it back.`;
  return `${kinds.length} shapes added. Undo takes them back.`;
}

/** "Rectangle tool": the name the command menu gives it too (boardCommands.ts). */
export const toolWords = (label: string): string => `${label} tool`;

/** "Zoomed to 125%." */
export const zoomWords = (zoom: number): string => `Zoomed to ${Math.round(zoom * 100)}%.`;

/**
 * The shapes this person just added: the ones now selected that were not on the board before. The selection is this
 * person's own, so a teammate's shape is never counted; undo and redo leave the selection to shapes already there.
 */
export function addedShapes(before: Doc, selection: readonly ShapeId[]): ShapeId[] {
  return selection.filter((id) => !before.has(id));
}

/** What an edit did, told by the shape's own name when it was one shape: "Rectangle: First step", or "3 shapes". */
const whichWords = (names: readonly string[]): string => (names.length === 1 && names[0] !== undefined ? names[0] : `${names.length} shapes`);

/** "Rectangle: First step selected.", "3 shapes selected." or "Nothing selected." */
export const selectedWords = (names: readonly string[]): string => (names.length ? `${whichWords(names)} selected.` : "Nothing selected.");

/**
 * What is heard on going to a shape with Page Down or Page Up: what it is and where, as its row in Layers says it, and how
 * far through the board it is. "Sticky note: Ship it, in Frame: Plan. 3 of 12." `more` is what else is on it now: its dots.
 */
export function walkedWords(name: string, where: string, { holds, more }: { holds?: number; more?: string }, at: number, n: number, stuck: boolean): string {
  const inside = holds === undefined ? "" : holds ? `, ${holds} ${holds === 1 ? "shape" : "shapes"} inside` : ", empty";
  const place = n === 1 ? "The only shape." : `${stuck ? `${at === 0 ? "The first shape" : "The last shape"}, ` : ""}${at + 1} of ${n}.`;
  return `${name}${inside}${where}${more ? `, ${more}` : ""}. ${place}`;
}

/** "Rectangle: First step deleted. Undo takes it back." */
export const deletedWords = (names: readonly string[]): string => `${whichWords(names)} deleted. Undo brings ${names.length === 1 ? "it" : "them"} back.`;

/** Where the arrow keys left the selection, by the X and Y that Inspect shows; several shapes only say that they moved. */
export function movedWords(names: readonly string[], at?: { x: number; y: number }): string {
  return `${whichWords(names)} moved${names.length === 1 && at ? ` to X ${Math.round(at.x)}, Y ${Math.round(at.y)}` : ""}.`;
}

const ORDERED: Record<OrderSide, string> = { front: "brought to the front", back: "sent to the back", forward: "brought forward", backward: "sent backward" };
export const orderWords = (names: readonly string[], side: OrderSide): string => `${whichWords(names)} ${ORDERED[side]}.`;
/** A step with nothing left to pass. */
export const orderedOut = (names: readonly string[], side: "forward" | "backward"): string => `${whichWords(names)} ${names.length === 1 ? "is" : "are"} already at the ${side === "forward" ? "front" : "back"}.`;

/** "3 shapes tidied up in even rows. Undo puts them back." */
export const tidiedWords = (names: readonly string[]): string => `${whichWords(names)} tidied up in even rows. Undo puts them back.`;

/** Where a move in Layers left the rows: into or out of a frame, or their place among the shapes beside them. */
export function landedWords(names: readonly string[], at: { frame?: string; out?: boolean; behind?: string }): string {
  if (at.frame !== undefined) return `${whichWords(names)} put in ${at.frame}.`;
  if (at.out) return `${whichWords(names)} taken out onto the board.`;
  return at.behind === undefined ? orderWords(names, "front") : `${whichWords(names)} ${names.length === 1 ? "is" : "are"} now right behind ${at.behind}.`;
}

/** What Undo or Redo changed on the board: "Undone. Rectangle: First step is back.", "Redone. 3 shapes changed." */
export function travelWords(dir: "undo" | "redo", before: Doc, after: Doc, name: (id: ShapeId, doc: Doc) => string): string {
  const done = dir === "undo" ? "Undone." : "Redone.";
  const back = [...after.keys()].filter((id) => !before.has(id)), gone = [...before.keys()].filter((id) => !after.has(id));
  const same = back.length || gone.length ? [] : [...after].filter(([id, s]) => before.get(id) !== s).map(([id]) => id);
  const say = (ids: readonly ShapeId[], doc: Doc, one: string, many: string) =>
    (ids.length ? ` ${whichWords(ids.map((id) => name(id, doc)))} ${ids.length === 1 ? one : many}.` : "");
  return `${done}${say(back, after, "is back", "are back")}${say(gone, before, "removed", "removed")}${say(same, after, "changed", "changed")}`;
}
