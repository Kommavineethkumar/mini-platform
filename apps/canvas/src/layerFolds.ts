// Which frames are folded in Layers, so a board with a lot in its frames reads as a short list of them. Kept on this device
// by board. The order of the rows is here too: a frame, then what it holds, front first at each level. Pure, but for the two
// that read and write what is kept.
import type { Kv } from "@mini/sdk";
import { topLevel, type ShapeId, type Tree } from "./model";

export type Folds = ReadonlySet<ShapeId>;
export const NO_FOLDS: Folds = new Set();
export const FOLDS_KEY = "canvas.layers.folded";
/** Boards remembered (the ones folded last), and frames in each. */
const BOARDS_KEPT = 50, FRAMES_KEPT = 500;

/** The rows of Layers: every frame above what it holds, front first; what a folded frame holds is left out. */
export function layerRows(tree: Tree, shown: readonly ShapeId[], folds: Folds): ShapeId[] {
  const drawn = new Set(shown), out: ShapeId[] = [];
  const walk = (list: readonly ShapeId[] | undefined) => {
    for (const id of [...(list ?? [])].reverse()) {
      if (drawn.has(id)) out.push(id);
      if (!folds.has(id)) walk(tree.children.get(id));
    }
  };
  walk(tree.children.get("root"));
  return out;
}

/** The selection by where it is: it changes when something else is picked, or what is picked goes into another frame. */
export const insideKey = (tree: Tree, selection: readonly ShapeId[]): string =>
  topLevel(tree, selection.filter((id) => tree.parents.has(id))).map((id) => `${id}<${around(tree, id).join("<")}`).join("\n");

/** The folds with every frame round something selected opened; the same set when there is none to open. */
export function openAround(tree: Tree, selection: readonly ShapeId[], folds: Folds): Folds {
  if (!folds.size) return folds;
  const open = new Set(topLevel(tree, selection.filter((id) => tree.parents.has(id))).flatMap((id) => around(tree, id)).filter((id) => folds.has(id)));
  return open.size ? new Set([...folds].filter((id) => !open.has(id))) : folds;
}

function around(tree: Tree, id: ShapeId): ShapeId[] {
  const out: ShapeId[] = [];
  for (let p = tree.parents.get(id); p && p !== "root"; p = tree.parents.get(p)) out.push(p);
  return out;
}

type Book = [board: string, folded: string[]][];
const readFolds = (raw: unknown): Book => (Array.isArray(raw) ? raw.filter((e): e is Book[number] =>
  Array.isArray(e) && typeof e[0] === "string" && Array.isArray(e[1]) && e[1].every((id: unknown) => typeof id === "string")) : []);

/** The frames folded on this board, as this device remembers them. */
export async function recallFolds(kv: Pick<Kv, "get">, board: string): Promise<Folds> {
  return new Set((readFolds(await kv.get(FOLDS_KEY)).find(([b]) => b === board)?.[1] ?? []) as ShapeId[]);
}

/** Remember them; a board with none folded takes no room. */
export async function keepFolds(kv: Pick<Kv, "get" | "set">, board: string, folds: Folds): Promise<void> {
  const others = readFolds(await kv.get(FOLDS_KEY)).filter(([b]) => b !== board);
  await kv.set(FOLDS_KEY, [...(folds.size ? [[board, [...folds].slice(-FRAMES_KEPT)]] : []), ...others].slice(0, BOARDS_KEPT));
}

/** The frames that hold a row of their own: the ones that can be folded. */
export function foldableFrames(tree: Tree, shown: readonly ShapeId[]): ShapeId[] {
  const out = new Set<ShapeId>();
  for (const id of shown) for (const frame of around(tree, id)) out.add(frame);
  return [...out];
}
