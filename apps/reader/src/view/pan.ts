// Drag-to-pan for the page view: pure state, so the pointer wiring in `PageScroller` stays thin and the rules are tested
// without a browser.
import type { Tool } from "../core";

/** CSS px a press may move before it becomes a drag. A press that never goes further is a click and is left alone, so
 *  links and selection still get it. */
export const DRAG_SLOP = 4;

/** Where the press started (client px), the pane's scroll at that moment, and whether it has become a drag. */
export interface PanState { x: number; y: number; left: number; top: number; dragging: boolean }

export function panStart(e: { clientX: number; clientY: number }, scroll: { left: number; top: number }): PanState {
  return { x: e.clientX, y: e.clientY, left: scroll.left, top: scroll.top, dragging: false };
}

/**
 * The scroll for the pointer now: the content follows the pointer, so moving left scrolls right. Until the press has gone
 * past `DRAG_SLOP` it is not a drag and the starting scroll comes back unchanged; once a drag, it stays one.
 */
export function panMove(s: PanState, e: { clientX: number; clientY: number }): { state: PanState; left: number; top: number } {
  const dx = e.clientX - s.x, dy = e.clientY - s.y;
  const dragging = s.dragging || Math.hypot(dx, dy) > DRAG_SLOP;
  const state = dragging === s.dragging ? s : { ...s, dragging };
  return dragging ? { state, left: s.left - dx, top: s.top - dy } : { state, left: s.left, top: s.top };
}

/** The hand tool pans with the primary button; the middle button pans with either tool. Touch never pans here: the
 *  browser already scrolls the pane under a finger. */
export function shouldPan(tool: Tool, e: { button: number; pointerType: string }): boolean {
  if (e.pointerType === "touch") return false;
  return e.button === 1 || (e.button === 0 && tool === "hand");
}
