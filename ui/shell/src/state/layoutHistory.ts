// One-step undo for pane arrangement changes (restore default, preset, saved layout, move, swap, dock). Pure: the store
// keeps the value in a signal and passes it through these functions. Bounded, so a long session cannot grow it.
import { columns, dockOf, type ShellLayout, type ViewItem } from "./layout";

/** How many arrangements are remembered; the oldest falls off first. */
export const HISTORY_LIMIT = 20;

export interface LayoutHistory { readonly past: readonly ShellLayout[] }
export const emptyHistory: LayoutHistory = { past: [] };

/** Structural equality of two arrangements (ids, slots, sizes, params), so a no-op change leaves no undo step. */
export const sameLayout = (a: ShellLayout, b: ShellLayout) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * Remember `l` as the state to return to. A repeat of the newest entry is not worth a step. No panes at all is the home page
 * (docs/design/home.md), a place to go back to like any other: without its step, Undo after a desk was set up from there
 * went to an older desk, or was not offered.
 */
export function pushLayout(h: LayoutHistory, l: ShellLayout): LayoutHistory {
  const top = h.past[h.past.length - 1];
  if (top && sameLayout(top, l)) return h;
  return { past: [...h.past, l].slice(-HISTORY_LIMIT) };
}

/** The newest remembered arrangement and the history without it, or null when there is nothing to undo. */
export function popLayout(h: LayoutHistory): { history: LayoutHistory; layout: ShellLayout } | null {
  const layout = h.past[h.past.length - 1];
  return layout ? { history: { past: h.past.slice(0, -1) }, layout } : null;
}

export const canUndoLayout = (h: LayoutHistory) => h.past.length > 0;

const plain = (i: ViewItem): ViewItem => {
  const { col: _c, size: _s, ...rest } = i;
  return { ...rest, slot: "pane" };
};

/**
 * "Restore default layout". The default is what a fresh profile gets (`emptyLayout()`, then the first view opened as
 * one pane): one column, no dock, even sizes, no custom column placement.
 *
 * Decision: no view is closed. A pane holds exactly one view (there are no tabs), so the pane in front (`focusId`, else
 * the first) becomes the one visible column and every other pane, and the docked view, stays open as a *hidden column*
 * behind it: the same state the shell already uses when the window is too narrow for the columns it has. Its frame
 * stays alive, and any split or three-column arrangement (or Undo) brings it back. Views in the sidebar panel are not
 * part of the pane arrangement and are left alone.
 */
export function restoreDefaultLayout(l: ShellLayout, focusId?: string | null): ShellLayout {
  const panes = columns(l);
  const dock = dockOf(l);
  const front = panes.find((p) => p.id === focusId) ?? panes[0] ?? dock;
  const order = [front, ...panes.filter((p) => p !== front), ...(dock && dock !== front ? [dock] : [])].filter((i): i is ViewItem => !!i);
  const rest = l.items.filter((i) => i.slot === "sidebar-panel");
  return { mode: 1, items: [...order.map(plain), ...rest] };
}

/** How many views a restore keeps out of sight, for the sentence that announces it. */
export const hiddenAfterRestore = (l: ShellLayout) => columns(l).length - 1;
