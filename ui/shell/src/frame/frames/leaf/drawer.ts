// The leaf's pure part (LeafFrame.tsx): whether the narrow-width drawer is open. Nothing here touches the DOM.

/** The width at and below which the leaf folds into a 44px strip and opens as a drawer (the shell's breakpoint). */
export const NARROW_MAX = 720;

/** The strip's width, px: the drawer never covers it. */
export const STRIP = 44;

/** The drawer's widest, px: `min(300px, 100% - 44px)`, as the mock's. */
export const DRAWER_MAX = 300;

/** How wide the open drawer is in a window `viewport` px wide. */
export const drawerWidth = (viewport: number): number => Math.max(0, Math.min(DRAWER_MAX, viewport - STRIP));

export type DrawerEvent =
  /** The strip button was pressed. */
  | { type: "toggle" }
  /** Escape was pressed while the drawer was open. Focus goes back to the strip button. */
  | { type: "escape" }
  /** A press landed on the stage, outside the drawer. */
  | { type: "stage" }
  /** A row in the drawer was chosen. */
  | { type: "pick" }
  /** The window was resized; `width` is its new inner width. */
  | { type: "resize"; width: number };

/** The drawer's next state. A wide window has no drawer, so it is never open there. */
export function reduceDrawer(open: boolean, e: DrawerEvent): boolean {
  switch (e.type) {
    case "toggle": return !open;
    case "escape":
    case "stage":
    case "pick": return false;
    case "resize": return open && e.width <= NARROW_MAX;
  }
}
