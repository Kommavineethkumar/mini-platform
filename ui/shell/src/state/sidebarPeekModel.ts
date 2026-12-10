// Edge reveal (flow TAB-27, the last step): with the sidebar hidden, resting the pointer at the window's edge slides it over the
// panes as an overlay. Pure rules here; the signals are in state/sidebarPeek.ts and the drawing in frame/Frame.tsx.

/** How long the pointer rests at the edge (or on the rail) before the sidebar slides out, in ms. */
export const PEEK_DELAY_MS = 150;

export interface EdgeRevealFacts {
  /** Settings › Appearance › Sidebar hover reveal. */
  setting: boolean;
  /** Mini is locked. */
  locked: boolean;
  /** The Presenting switch. */
  presenting: boolean;
  /** Glance-safe (Labs) says someone else may be looking. */
  glance: boolean;
}

/** Why the pointer may not reveal the sidebar right now, or null when it may. The keyboard shortcut is never blocked here. */
export function edgeRevealBlock(f: EdgeRevealFacts): "off" | "locked" | "presenting" | "glance" | null {
  if (!f.setting) return "off";
  if (f.locked) return "locked";
  if (f.presenting) return "presenting";
  if (f.glance) return "glance";
  return null;
}

/** Which physical edge reveals the sidebar: the left one, or the right one in a right-to-left layout. */
export function peekEdge(direction: string | null | undefined): "left" | "right" {
  return (direction ?? "").trim().toLowerCase() === "rtl" ? "right" : "left";
}
