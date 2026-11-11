// A roving tab stop over a grid of cards (NU7): the grid is one Tab stop; the arrows move in two dimensions, Home and End
// go to the ends of the row (of the grid with Ctrl or ⌘), and Enter or Space press the focused card's own button. Rows
// come from the cells' measured boxes at each key press (keys.ts `gridStep`), so a grid that reflows with the window
// (`repeat(auto-fill, …)`) steps the way it looks; pass `columns` when the column count is fixed.
//
//   const grid = useRovingGrid(items.length);
//   <div {...grid.props} role="list" aria-label="Apps">
//     {items.map((it, i) => <div role="listitem" data-grid-cell>
//       <button data-grid-focus tabIndex={grid.tabIndex(i)} onClick={…}>{it.name}</button>
//       <button tabIndex={grid.tabIndex(i)}>Get</button>   // a cell's own controls are reachable by Tab only in the active cell
//     </div>)}
//   </div>
import type { RefObject } from "preact";
import { useRef, useState } from "preact/hooks";
import { gridStep } from "./keys";

export interface RovingGridOptions {
  /** Cells per row, for a grid with a fixed column count. Without it the rows are measured. */
  columns?: number;
  /** The cells inside the container (default `[data-grid-cell]`), in item order. */
  cell?: string;
  /** The element inside a cell that takes focus (default `[data-grid-focus]`; the cell itself when it has none). */
  target?: string;
}

export interface RovingGrid<T extends HTMLElement> {
  /** Spread on the grid's container: its ref, the keys, and the tab stop following focus and presses. */
  props: {
    ref: RefObject<T>;
    onKeyDown: (e: KeyboardEvent) => void;
    onFocusIn: (e: FocusEvent) => void;
    onPointerDown: (e: PointerEvent) => void;
  };
  /** The cell that holds the grid's tab stop (-1 when there are no cells). */
  active: number;
  /** `tabIndex` for cell `i`'s focus target and its own controls: 0 in the active cell, -1 in the others. */
  tabIndex: (i: number) => 0 | -1;
}

// Keys typed into a field inside a cell belong to the field.
const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

export function useRovingGrid<T extends HTMLElement = HTMLDivElement>(count: number, options: RovingGridOptions = {}): RovingGrid<T> {
  const ref = useRef<T>(null);
  const [stop, setStop] = useState(0);
  // A list that shrank (a filter) keeps the tab stop on a cell that still exists.
  const active = count > 0 ? Math.min(Math.max(stop, 0), count - 1) : -1;
  const cells = (): HTMLElement[] => Array.from(ref.current?.querySelectorAll<HTMLElement>(options.cell ?? "[data-grid-cell]") ?? []);
  const cellOf = (list: HTMLElement[], t: EventTarget | null): number => (t instanceof Node ? list.findIndex((c) => c.contains(t)) : -1);
  const targetOf = (cell: HTMLElement): HTMLElement => {
    const sel = options.target ?? "[data-grid-focus]";
    return cell.matches(sel) ? cell : cell.querySelector<HTMLElement>(sel) ?? cell;
  };
  // A press moves the tab stop too: WebKit does not focus a button it clicks, so focus alone would miss it.
  const follow = (e: Event) => { const i = cellOf(cells(), e.target); if (i >= 0) setStop(i); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.shiftKey || e.isComposing) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key !== "Home" && e.key !== "End") return; // ⌘← and friends belong to the system
    if ((e.target as Element | null)?.closest?.(EDITABLE)) return;
    const list = cells();
    const from = cellOf(list, e.target);
    const box = ref.current;
    if (from < 0 || !box) return;
    const rtl = getComputedStyle(box).direction === "rtl";
    const rects = options.columns ? undefined : list.map((c) => c.getBoundingClientRect());
    const to = gridStep(e.key, from, list.length, { columns: options.columns, rects, rtl, ctrl });
    if (to === null) return;
    e.preventDefault(); // an arrow at the grid's edge must not scroll the page either
    if (to === from) return;
    setStop(to);
    targetOf(list[to]!).focus();
  };
  return { props: { ref, onKeyDown, onFocusIn: follow, onPointerDown: follow }, active, tabIndex: (i) => (i === active ? 0 : -1) };
}
