// Going from shape to shape on the board with the keyboard (keymap.ts, Page Down and Page Up). A mouse picks any shape at
// sight; the keys take them one by one in the order a person reads them: rows top to bottom, each row left to right, as Find
// and Tidy up read (lineup.ts `readRows`), and a frame before what it holds, as Layers nests them. A connector comes right
// after the shape it starts from. Pure: the order, and where the view goes; review.ts has the words.
import { FIND_BAR_CLEAR, FIND_PAD } from "./find";
import { readRows } from "./lineup";
import { isConnector, isDrawn, type ParentId, type Rect, type ShapeId } from "./model";
import type { Layout } from "./spatial";
import type { Viewport } from "./tools";

type Item = Rect & { id: ShapeId };

/** Every shape the board shows, in that order. What a folded mind map hides or a frame cuts away is left out: nothing there could be pressed. */
export function walkOrder(layout: Pick<Layout, "doc" | "tree" | "hidden" | "visible">): ShapeId[] {
  const { doc, tree, hidden } = layout;
  const seen = new Map<ShapeId, Item>();
  for (const [id, s] of doc) {
    const box = isDrawn(s) && !hidden.has(id) ? layout.visible(id) : undefined;
    if (box) seen.set(id, { id, x: box.x, y: box.y, w: box.w, h: box.h });
  }
  const level = new Map<ParentId, Item[]>(), after = new Map<ShapeId, Item[]>();
  const add = <K,>(map: Map<K, Item[]>, key: K, it: Item) => { const list = map.get(key); if (list) list.push(it); else map.set(key, [it]); };
  for (const [id, it] of seen) {
    const s = doc.get(id);
    const joined = isConnector(s) ? [s.from, s.to].flatMap((e) => ("shape" in e && !isConnector(doc.get(e.shape)) && seen.has(e.shape) ? [e.shape] : []))[0] : undefined;
    if (joined) { add(after, joined, it); continue; }
    // A frame that is not shown itself hands what it holds up to the one round it.
    let into = tree.parents.get(id) ?? "root";
    while (into !== "root" && !seen.has(into)) into = tree.parents.get(into) ?? "root";
    add(level, into, it);
  }
  const out: ShapeId[] = [];
  const read = (items: Item[] | undefined, inside: boolean) => {
    for (const { id } of readRows(items ?? []).flat()) {
      out.push(id);
      if (!inside) continue;
      read(level.get(id), true);
      read(after.get(id), false);
    }
  };
  read(level.get("root"), true);
  return out;
}

/** The shape one step on from the last one selected: from nothing, the first (or, going back, the last). At either end, the one there. */
export function walkStep(order: readonly ShapeId[], selection: readonly ShapeId[], dir: 1 | -1): { id: ShapeId; at: number } | null {
  if (!order.length) return null;
  const last = selection.at(-1), i = last === undefined ? -1 : order.indexOf(last);
  const at = i < 0 ? (dir > 0 ? 0 : order.length - 1) : Math.min(order.length - 1, Math.max(0, i + dir));
  const id = order[at];
  return id === undefined ? null : { id, at };
}

/**
 * Where the view goes so `box` shows, at the same zoom and moving as little as it can; null when it already does. Clear of
 * the edges and of the notes at the top, as Find leaves it. One too big for the stage shows its top-left corner.
 */
export function viewShowing(vp: Viewport, box: Rect, stage: { w: number; h: number }): Viewport | null {
  const along = (from: number, size: number, start: number, length: number, near: number, far: number): number => {
    const lo = from + near / vp.zoom, hi = from + (length - far) / vp.zoom;
    if (size > hi - lo) return start <= lo && start + size >= hi ? from : start - near / vp.zoom;
    return start < lo ? start - near / vp.zoom : start + size > hi ? start + size - (length - far) / vp.zoom : from;
  };
  const x = along(vp.x, box.w, box.x, stage.w, FIND_PAD, FIND_PAD);
  const y = along(vp.y, box.h, box.y, stage.h, FIND_BAR_CLEAR, FIND_BAR_CLEAR);
  return x === vp.x && y === vp.y ? null : { ...vp, x, y };
}
