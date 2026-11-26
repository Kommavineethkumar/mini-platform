// The sheet's pull-aside, its pure part: how far the sheet moves right and whether the list shows. Nothing here touches the DOM
// (SheetFrame.tsx wires the events).
//
// Wide: pinning keeps the list beside the sheet (the sheet's left edge moves by the list's width); peeking (a mouse resting on the
// strip) moves the sheet the same distance for as long as the pointer stays in the under-layer. Narrow (max-width 760px): pinning
// is disabled and the list opens as an overlay over a sheet that does not move.

/** The list's width, and so how far the sheet moves aside, px (the mock's 268). */
export const PULL = 268;
/** How long a mouse rests on the strip before the list peeks, ms. */
export const PEEK_DELAY = 140;
/** How long the pointer may be away from the under-layer before a peek closes, ms. */
export const UNPEEK_DELAY = 280;
/** The width at or under which the window is narrow, px (the mock's max-width: 760px). */
export const NARROW_MAX = 760;

export interface PullState {
  /** The list is pinned open beside the sheet. */
  pinned: boolean;
  /** The list is peeking: a mouse rested on the strip, or the keys opened it. */
  peek: boolean;
  /** The window is narrow. */
  narrow: boolean;
}

export interface Pull {
  /** How far the sheet's left edge moves right, px. */
  pull: 0 | 268;
  /** The list is showing. */
  listShown: boolean;
  /** The list is drawn over the sheet (with a scrim) rather than beside it. */
  overlay: boolean;
}

/** What the sheet and its list do for a state. A pin made at a wider width does nothing while narrow. */
export function sheetPull({ pinned, peek, narrow }: PullState): Pull {
  if (narrow) return { pull: 0, listShown: peek, overlay: peek };
  const listShown = pinned || peek;
  return { pull: listShown ? PULL : 0, listShown, overlay: false };
}

/** Whether the pin key can be pressed. */
export const canPin = (narrow: boolean): boolean => !narrow;

/** The pin key's title: its action, or why it cannot be pressed. */
export function pinTitle(pinned: boolean, narrow: boolean): string {
  if (narrow) return "The window is too narrow to keep the list open";
  return pinned ? "Let the list fold away" : "Keep the list open";
}
