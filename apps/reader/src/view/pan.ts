// The page view's pointer and wheel input, as pure state: drag-to-pan and the one-page wheel turn. The wiring in
// `PageScroller` stays thin and the rules are tested without a browser.
import type { Tool } from "../core";

/** A wheel event that comes this long or more after the previous one starts a new swipe. One swipe's stream of events, a
 *  trackpad's momentum included, keeps every gap well under it. */
export const TURN_REST_MS = 400;

/** The swipe under way in one-page mode: when its last event came, which way it goes, whether the row was already at its
 *  limit that way when it started (`armed`), and whether it has turned. */
export interface WheelTurn { last: number; dir: 1 | -1; armed: boolean; turned: boolean }

/**
 * What one plain wheel event does in one-page mode: `"turn"` to the neighbouring row, `"hold"` (swallowed), or `"pass"`
 * (the pane scrolls natively). A swipe starts after a rest of `TURN_REST_MS`, or when the direction changes, and notes then
 * whether the row is already at its limit in its direction. Only such a swipe turns, on its first event and once; the rest
 * of it is held, so its momentum neither turns another row nor scrolls the new one. A swipe that starts inside the row
 * scrolls natively to the end and stops there: turning on takes a second swipe. A row shorter than the pane is at its
 * limit both ways, so it turns at once. `time` is the event's timestamp; `atLimit` is the row's state at this event.
 */
export function wheelTurn(s: WheelTurn | null, e: { time: number; dir: 1 | -1; atLimit: boolean }): { state: WheelTurn; act: "turn" | "hold" | "pass" } {
  const fresh = !s || e.time - s.last >= TURN_REST_MS || e.dir !== s.dir;
  const state: WheelTurn = fresh ? { last: e.time, dir: e.dir, armed: e.atLimit, turned: false } : { ...s!, last: e.time };
  if (!state.armed) return { state, act: "pass" };
  if (state.turned) return { state, act: "hold" };
  return { state: { ...state, turned: true }, act: "turn" };
}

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
