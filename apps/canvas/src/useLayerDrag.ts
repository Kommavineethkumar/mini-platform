// Dragging rows in Layers: press a row, pull it a little, and a line shows where it will land (layerMove.ts). Escape or a drag
// the system ends leaves everything as it was. A finger scrolls the list instead; it has the row's menu for the order.
// The marks are put on the rows themselves, not through a render, so a long list stays quick under the pointer.
import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { dropAt, type Drop, type Landing, type RowBox } from "./layerMove";
import type { ShapeId, Tree } from "./model";

/** Where a row's content starts, in pixels: one step further in for each frame round it. */
export const rowIndent = (depth: number): number => 8 + depth * 12;
/** A pull shorter than this is a click. */
const PULL = 4;
/** This near the list's top or bottom, in pixels, it scrolls along, this much each frame. */
const EDGE = 24, SCROLL = 6;

export interface LayerDragHost {
  list: RefObject<HTMLUListElement>;
  on: boolean;
  tree(): Tree;
  /** What moves when this row is taken. */
  carry(id: ShapeId): ShapeId[];
  depth(id: ShapeId): number;
  frame(id: ShapeId): boolean;
  open(id: ShapeId): boolean;
  /** Whether putting them there changes anything. */
  lands(ids: readonly ShapeId[], at: Landing): boolean;
  drop(ids: readonly ShapeId[], at: Landing, taken: ShapeId): void;
}

interface Held { pointer: number; id: ShapeId; ids: ShapeId[] | null; x0: number; y0: number; x: number; y: number; at: Drop | null; frame: number }

export function useLayerDrag(host: LayerDragHost) {
  const live = useRef(host);
  live.current = host;
  const held = useRef<Held | null>(null);
  /** The press that ended a drag also ends as a click: that one picks nothing. */
  const spent = useRef(false);
  const rows = () => [...(live.current.list.current?.querySelectorAll<HTMLElement>("li[data-flip-key]") ?? [])];
  const idOf = (li: HTMLElement) => li.dataset.flipKey as ShapeId;

  const clear = () => {
    for (const li of rows()) { li.removeAttribute("data-drop"); li.removeAttribute("data-held"); li.style.removeProperty("--drop-left"); }
    live.current.list.current?.removeAttribute("data-dragging");
  };
  const aim = (h: Held) => {
    const { list, tree, frame, open, depth, lands } = live.current, box = list.current?.getBoundingClientRect(), all = rows();
    if (!box || !h.ids) return;
    const seen: RowBox[] = all.map((li) => {
      const r = li.getBoundingClientRect(), id = idOf(li);
      return { id, top: r.top, bottom: r.bottom, left: rowIndent(depth(id)), frame: frame(id), open: open(id) };
    });
    const at = dropAt(tree(), seen, new Set(h.ids), h.x - box.left, h.y);
    h.at = at && lands(h.ids, at.landing) ? at : null;
    for (const li of all) {
      if (h.at?.row !== idOf(li)) { li.removeAttribute("data-drop"); continue; }
      li.dataset.drop = h.at.side;
      li.style.setProperty("--drop-left", `${rowIndent(depth(h.at.level))}px`);
    }
  };
  const roll = () => {
    const h = held.current, list = live.current.list.current;
    if (!h?.ids || !list) return;
    const r = list.getBoundingClientRect(), by = h.y < r.top + EDGE ? -SCROLL : h.y > r.bottom - EDGE ? SCROLL : 0, was = list.scrollTop;
    if (by) list.scrollTop = was + by;
    if (by && list.scrollTop !== was) aim(h);
    h.frame = requestAnimationFrame(roll);
  };
  const end = (keep: boolean) => {
    const h = held.current;
    held.current = null;
    if (!h?.ids) return;
    // The click comes in the same turn as the release; one made with the keyboard later is its own.
    setTimeout(() => { spent.current = false; }, 0);
    cancelAnimationFrame(h.frame);
    window.removeEventListener("keydown", onEscape, true);
    clear();
    try { live.current.list.current?.releasePointerCapture(h.pointer); } catch { /* already let go */ }
    if (keep && h.at) live.current.drop(h.ids, h.at.landing, h.id);
  };
  const endRef = useRef(end);
  endRef.current = end;
  const onEscape = useRef((e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    endRef.current(false);
  }).current;
  useEffect(() => () => endRef.current(false), []);

  return {
    onPointerDown: (e: PointerEvent) => {
      spent.current = false;
      const button = e.target instanceof Element ? e.target.closest<HTMLElement>("button[data-layer-id]") : null;
      // A press let go outside the list was never heard of here: it is over.
      if (held.current && held.current.pointer === e.pointerId) end(false);
      if (!live.current.on || held.current || !button || e.button !== 0 || e.pointerType === "touch" || e.shiftKey || e.ctrlKey || e.metaKey) return;
      held.current = { pointer: e.pointerId, id: button.dataset.layerId as ShapeId, ids: null, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, at: null, frame: 0 };
    },
    onPointerMove: (e: PointerEvent) => {
      const h = held.current, list = live.current.list.current;
      if (!h || h.pointer !== e.pointerId || !list) return;
      if (e.buttons === 0) { end(false); return; }
      h.x = e.clientX; h.y = e.clientY;
      if (!h.ids) {
        if (Math.hypot(h.x - h.x0, h.y - h.y0) < PULL) return;
        const ids = live.current.on ? live.current.carry(h.id) : [];
        if (!ids.length) { held.current = null; return; }
        h.ids = ids;
        spent.current = true;
        try { list.setPointerCapture(h.pointer); } catch { /* a pointer that is already gone */ }
        list.dataset.dragging = "";
        for (const li of rows()) if (ids.includes(idOf(li))) li.dataset.held = "";
        window.addEventListener("keydown", onEscape, true);
        h.frame = requestAnimationFrame(roll);
      }
      aim(h);
    },
    onPointerUp: (e: PointerEvent) => { if (held.current?.pointer === e.pointerId) end(true); },
    onPointerCancel: (e: PointerEvent) => { if (held.current?.pointer === e.pointerId) end(false); },
    onClickCapture: (e: MouseEvent) => {
      if (!spent.current) return;
      spent.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
