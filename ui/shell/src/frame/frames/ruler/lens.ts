// The ruler's pure parts (RulerFrame.tsx): the lens that swells the marks and names near the pointer, and whether the ruler
// is open. Nothing here touches the DOM.

/** How far from the pointer, in px, a row still swells: a row this far away or more is at rest. */
export const LENS_REACH = 64;

/** A row's lens, 0 at rest to 1 under the pointer: `max(0, 1 - (|centre - y| / reach)²)`, as the mock's. */
export function lensOf(centre: number, y: number, reach: number = LENS_REACH): number {
  const d = (centre - y) / reach;
  return Math.max(0, 1 - d * d);
}

/**
 * What holds the ruler open. `hovered`: a pointer that can hover is over it. `keyboard`: focus inside it came from the
 * keyboard (`:focus-visible`). `tapped`: the disclosure button opened it. `shut`: Escape, a press outside, a resize across the
 * narrow width or a picked row closed it, and it stays closed while the pointer and focus that opened it are still there.
 */
export interface RulerState { hovered: boolean; keyboard: boolean; tapped: boolean; shut: boolean }

export type RulerEvent =
  | { type: "hover"; on: boolean }
  /** Focus landed inside the ruler: `visible` when it is :focus-visible, `cover` when it is on the disclosure button. */
  | { type: "focus"; visible: boolean; cover: boolean }
  /** Focus left the ruler. */
  | { type: "blur" }
  /** The disclosure button was pressed. */
  | { type: "toggle" }
  /** Escape, a press outside, or the window crossing the narrow width. */
  | { type: "close" }
  /** A row was picked. */
  | { type: "pick" };

export const CLOSED: RulerState = { hovered: false, keyboard: false, tapped: false, shut: false };

export const isOpen = (s: RulerState): boolean => !s.shut && (s.hovered || s.keyboard || s.tapped);

const close = (s: RulerState): RulerState => ({ ...s, keyboard: false, tapped: false, shut: true });

export function reduceRuler(s: RulerState, e: RulerEvent): RulerState {
  switch (e.type) {
    // Leaving with the pointer lifts a close: what opens it next is whatever opens it next.
    case "hover": return e.on ? { ...s, hovered: true } : { ...s, hovered: false, shut: false };
    // The disclosure button opens it only when pressed: focus on it (Escape puts focus there) changes nothing.
    case "focus": return e.cover ? s : { ...s, keyboard: e.visible, shut: false };
    case "blur": return { ...s, keyboard: false };
    case "toggle": return isOpen(s) ? close(s) : { ...s, tapped: true, shut: false };
    case "close": return close(s);
    // A tap-opened ruler folds away once a row is picked; one held open by the pointer or the keyboard stays, as in the mock.
    case "pick": return s.tapped ? close(s) : s;
  }
}
