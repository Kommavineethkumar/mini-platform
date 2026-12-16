// What the board says for itself through its one status line (BoardView's `sr-only` region): a shape this person just
// added, with the way back; the tool picked by its key; and the zoom once it has rested. Pure words, no DOM, so the
// wording is tested without a board. What App says (`said`) goes through the same line; the newer of the two is shown.
import type { Doc, ShapeId } from "./model";
import { kindName } from "./kinds";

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
