// The bar's dock, its pure part: where a drag of the tray leaves the bar. Nothing here touches the DOM (SheetFrame.tsx wires the pointer).

export type Dock = "top" | "bottom";

/** A drag shorter than this, px, is a press: the dock stays. */
export const DOCK_SLOP = 4;
/** The bar's height, px. */
export const BAR_HEIGHT = 64;

/** The other dock. */
export const otherDock = (d: Dock): Dock => (d === "top" ? "bottom" : "top");

/**
 * Where the bar docks after a drag of `dy` px (down is positive). `barTop` is the bar's top edge after the drag; `sheetTop` and
 * `sheetHeight` are the sheet's. The bar goes to the half of the sheet its middle is in.
 */
export function dockAfterDrag(current: Dock, dy: number, barTop: number, sheetTop: number, sheetHeight: number): Dock {
  if (Math.abs(dy) < DOCK_SLOP) return current;
  return barTop + BAR_HEIGHT / 2 < sheetTop + sheetHeight / 2 ? "top" : "bottom";
}

/** The dock a pack's `dock` option names; anything else is the default, the bottom. */
export const dockOption = (v: unknown): Dock => (v === "top" ? "top" : "bottom");
