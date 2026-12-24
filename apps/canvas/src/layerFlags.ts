// Locking and hiding from Layers. Both are kept on the shape itself, so everyone on the board has the same, and a build that
// does not know them keeps them and draws the shape plainly. A locked shape stays where it is: a press, a box drawn round it
// and Select all pass it by, and what a locked frame holds can still be moved. A hidden one is neither drawn nor exported, and
// with it go the shapes a hidden frame holds and the lines joined to any of them. Layers is the way to both, and back.
import { attached, descendants, drawnOrder, isConnector, topLevel, type Doc, type DocOp, type Shape, type ShapeId, type Tree } from "./model";

export type LayerFlag = "locked" | "hidden";
export const isLocked = (s: Shape | undefined): boolean => (s as { locked?: unknown } | undefined)?.locked === true;
export const isHidden = (s: Shape | undefined): boolean => (s as { hidden?: unknown } | undefined)?.hidden === true;

const NONE: ReadonlySet<ShapeId> = new Set();
/** Everything that hiding takes off the board: the hidden shapes, what they hold, and the lines joined to any of those. */
export function offBoard(doc: Doc, tree: Tree): ReadonlySet<ShapeId> {
  const off = new Set<ShapeId>();
  for (const [id, s] of doc) if (isHidden(s)) { off.add(id); if (s.kind === "frame") for (const d of descendants(tree, id)) off.add(d); }
  if (!off.size) return NONE;
  const lines: ShapeId[] = [];
  for (const [id, s] of doc) if (isConnector(s) && [s.from, s.to].some((e) => attached(e) && off.has(e.shape))) lines.push(id);
  for (const id of lines) off.add(id);
  return off;
}

/** What Select all picks: every shape on the board but those locked or hidden. */
export function selectable({ doc, tree }: { doc: Doc; tree: Tree }): ShapeId[] {
  const off = offBoard(doc, tree);
  return drawnOrder(doc, tree).filter((id) => !isLocked(doc.get(id)) && !off.has(id));
}

/** A copy that can be moved: a locked shape's copy is not locked, as it is there to be put somewhere. */
export function unlocked<S extends Shape>(s: S): S {
  if (!isLocked(s)) return s;
  const { locked: _locked, ...rest } = s as S & { locked?: boolean };
  return rest as unknown as S;
}

/** What a key that changes the selection may act on, and the locked shapes it leaves alone. What a locked frame holds is not locked with it. */
export function freeOf({ doc, tree }: { doc: Doc; tree: Tree }, ids: readonly ShapeId[]): { free: ShapeId[]; stay: ShapeId[] } {
  return { free: ids.filter((id) => !isLocked(doc.get(id))), stay: topLevel(tree, [...ids]).filter((id) => isLocked(doc.get(id))) };
}
/** "2 locked shapes stayed", and where to unlock them when nothing else happened. */
export const stayedWords = (n: number, all = false): string =>
  `${n} locked ${n === 1 ? "shape" : "shapes"} stayed.${all ? ` Unlock ${n === 1 ? "it" : "them"} in Layers first.` : ""}`;

/** Whether these are one line, not locked, whose label was put away from its middle. */
export function labelOff(doc: Doc, ids: readonly ShapeId[]): boolean {
  const s = ids.length === 1 && ids[0] ? doc.get(ids[0]) : undefined;
  return isConnector(s) && !!s.text && s.labelAt !== undefined && s.cable === undefined && !isLocked(s);
}

/** The updates that turn `flag` on or off for these shapes: only those it changes. Off is stored as nothing at all. */
export function flagOps(doc: Doc, ids: Iterable<ShapeId>, flag: LayerFlag, on: boolean): DocOp[] {
  const is = flag === "locked" ? isLocked : isHidden, ops: DocOp[] = [];
  for (const id of new Set(ids)) { const s = doc.get(id); if (s && is(s) !== on) ops.push({ op: "update", id, patch: { [flag]: on ? true : undefined } as Partial<Shape> }); }
  return ops;
}

/** Whether the key for `flag` turns it on: yes while any of these shapes is without it. */
export const flagNext = (doc: Doc, ids: readonly ShapeId[], flag: LayerFlag): boolean => ids.some((id) => doc.has(id) && !(flag === "locked" ? isLocked : isHidden)(doc.get(id)));
/** The keys that lock and hide the selection. */
export const FLAG_KEYS: Record<LayerFlag, string> = { locked: "Shift+L", hidden: "Shift+H" };

/** What a press on a row's lock or eye did, or on the command for them all. */
export function flagWords(names: readonly string[], flag: LayerFlag, on: boolean): string {
  const [one] = names, what = names.length === 1 && one ? one : `${names.length} shapes`, it = names.length === 1 ? "it" : "them";
  if (flag === "locked") return on ? `${what} locked. Unlock ${it} in Layers to move ${it}.` : `${what} unlocked.`;
  return on ? `${what} hidden: not drawn or exported. Show ${it} again in Layers.` : `${what} shown.`;
}
