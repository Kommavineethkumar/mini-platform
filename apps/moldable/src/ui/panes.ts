// The inspector dock's state and the one rule that changes it: what happens to the panes when something is opened.
import { preview } from "../core/views";

export interface PaneState { id: number; value: unknown; label: string; pinned: boolean }
/** `grab`: a fresh object asks the inspector to move focus to that pane. */
export interface DockState { panes: PaneState[]; open: boolean; grab: { id: number } | null }

export const MAX_PANES = 8;
let seq = 0;

/**
 * Opens `value` in a new last pane. Unpinned panes right of `from` (all unpinned panes when `from` is undefined) are replaced;
 * over the limit, the oldest unpinned pane drops.
 */
export function pushPane(panes: PaneState[], value: unknown, label?: string, from?: number): PaneState[] {
  const next = panes.filter((p, i) => p.pinned || (from !== undefined && i <= from));
  next.push({ id: ++seq, value, label: label ?? preview(value, 40), pinned: false });
  while (next.length > MAX_PANES) {
    const i = next.findIndex((p) => !p.pinned);
    next.splice(i >= 0 && i < next.length - 1 ? i : 0, 1);
  }
  return next;
}
