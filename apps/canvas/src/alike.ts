// Picking everything that is like what is picked: every sticky note, or every shape in this colour, so a whole board can be
// recoloured, lined up or deleted by kind without hunting for each one. Pure: it only names shapes and changes none.
import { kindName } from "./kinds";
import type { Doc, ShapeId } from "./model";
import { currentColour } from "./recolour";

/** What the shapes to pick share with the ones picked. */
export type Alike = "kind" | "colour";

/** Every shape of `order` (the board's, back to front) that is of a kind, or in a colour, that one of `ids` has. */
export function alike(doc: Doc, order: readonly ShapeId[], ids: readonly ShapeId[], by: Alike): ShapeId[] {
  const of = (id: ShapeId): string | null => (by === "kind" ? doc.get(id)?.kind ?? null : currentColour(doc, [id]));
  const want = new Set(ids.map(of).filter((v) => v !== null));
  return order.filter((id) => want.has(of(id) ?? ""));
}

/** Whether there is anything more to pick: the row is left out when there is not. */
export const moreAlike = (doc: Doc, order: readonly ShapeId[], ids: readonly ShapeId[], by: Alike): boolean => {
  const have = new Set(ids);
  return alike(doc, order, ids, by).some((id) => !have.has(id));
};

/** "Select all sticky notes" for a selection of one kind, else "Select all of these kinds". */
export function alikeLabel(doc: Doc, ids: readonly ShapeId[]): string {
  const kinds = new Set(ids.flatMap((id) => doc.get(id)?.kind ?? [])), [only] = kinds;
  if (kinds.size !== 1 || !only) return "Select all of these kinds";
  const name = kindName(only).toLowerCase();
  return `Select all ${name === "text" ? "text boxes" : `${name}s`}`;
}
