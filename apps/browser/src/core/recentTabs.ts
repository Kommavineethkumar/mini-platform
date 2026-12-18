// Ctrl+Tab's list of recent tabs: pure ordering and stepping. The UI (ui/useRecentTabs.ts) owns the keys, the timer and the screen.
import type { Tab } from "./types";

/** Rows in the list, the current tab included. */
export const RECENT_LIMIT = 5;

export interface Switcher { ids: string[]; index: number }

/**
 * The rows for the list: the current tab first, then the others by when they were last in front, newest first, at most `limit`.
 * Tabs last in front at the same moment keep strip order. `candidates` is what keyboard switching may reach (`switchableTabs()`).
 */
export function recentTabs(candidates: readonly Tab[], activeId: string | null, limit = RECENT_LIMIT): Tab[] {
  const current = candidates.find(t => t.id === activeId);
  const rest = candidates.filter(t => t !== current).sort((a, b) => b.lastActive - a.lastActive);
  return (current ? [current, ...rest] : rest).slice(0, limit);
}

/** The list as it opens: on the previous tab (or the oldest row going back). Null when there is nothing to switch to. */
export function openSwitcher(rows: readonly Tab[], activeId: string | null, back: boolean): Switcher | null {
  if (rows.length < 2) return null;
  const ids = rows.map(t => t.id);
  return { ids, index: back ? ids.length - 1 : ids[0] === activeId ? 1 : 0 };
}

/** One step forward or back through the rows, wrapping at the ends. */
export function stepSwitcher(s: Switcher, back: boolean): Switcher {
  const n = s.ids.length;
  return { ids: s.ids, index: (s.index + (back ? n - 1 : 1)) % n };
}
