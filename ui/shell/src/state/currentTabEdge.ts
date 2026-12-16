// The "Current tab" chip: when it shows, which edge it sits on, and its words. Pure; the observer lives in frame/sidebar/CurrentTabChip.tsx.
import type { Audience } from "./glanceSafe";
import type { SbEntry } from "./sidebarModel";

export type Edge = "above" | "below";
interface Span { top: number; bottom: number }

/** The chip shows once less than this share of the selected row is in view. */
export const MIN_SHOWN = 0.5;

/** Which edge of the list the row left by, or null while enough of it is in view (or it is not drawn). */
export function edgeOfRow(row: Span, list: Span, minShown = MIN_SHOWN): Edge | null {
  const height = row.bottom - row.top;
  if (!(height > 0)) return null;
  const shown = Math.max(0, Math.min(row.bottom, list.bottom) - Math.max(row.top, list.top));
  if (shown / height >= minShown) return null;
  return row.top < list.top ? "above" : "below";
}

export interface CurrentTabWords { label: string; text: string; generic: boolean }

/** A redacted row, or any row while the audience is away, shows no real title or icon: a generic globe and "Current tab". */
export function currentTabWords(e: SbEntry, audience: Audience): CurrentTabWords {
  if (e.redacted || audience === "away") return { label: "Show current tab", text: "Current tab", generic: true };
  return { label: `Show current tab: ${e.title}`, text: e.title, generic: false };
}
