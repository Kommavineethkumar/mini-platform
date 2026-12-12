// Living seams over native pages: when the drawn seam (frame/SeamMark.tsx) holds occlusion so its count and ledger show
// above a native page instead of under it. Pure; the mark feeds it what it measured and what state/occlusion.ts knows.
//
// The count straddles the 1 px divider and the ledger opens over the pane to its right, so both sit under a native page
// whenever one of the two panes shows one. Two holds, both with the liftable reason "seam" (their boxes are in
// OVERLAY_BOX_SELECTOR):
// - The open ledger holds, like a tooltip: on macOS the shell is lifted over the live pages, elsewhere the pages are
//   swapped for pictures while it is open, as for a menu.
// - The count at rest holds only where the desktop lifts (macOS). A lasting hold anywhere else would keep the pages as
//   pictures for as long as a seam is drawn. It never starts while the desktop is busy with another overlay, it starts
//   only when occlusion is quiet or the shell is already lifted, and it lets go as soon as something that needs pictures
//   holds (a lasting liftable hold would otherwise keep those pictures up until it ended).

/** The reason the seam's holds give `occlude`. In LIFTABLE_REASONS. */
export const SEAM_HOLD_REASON = "seam";

export interface SeamHoldState {
  /** The count, or the open ledger, overlaps a native page. */
  overPage: boolean;
  /** The ledger is open (hover, focus or pinned). */
  ledgerOpen: boolean;
  /** The desktop lifts the shell over live pages (`liftsAtRest`). */
  canLift: boolean;
  /** This mark holds now. */
  holding: boolean;
  /** Something holds that can only be shown with pictures. */
  unliftableHeld: boolean;
  /** Nothing holds, the desktop has been told so and no pictures are up. */
  idle: boolean;
  /** The shell is lifted over live pages now. */
  liftedNow: boolean;
  /** Pictures stand in for the pages now. */
  picturesUp: boolean;
}

/** Whether the mark should hold occlusion. */
export function seamHoldWanted(s: SeamHoldState): boolean {
  if (!s.overPage) return false;
  if (s.ledgerOpen) return true;
  if (!s.canLift || s.unliftableHeld || s.picturesUp) return false;
  return s.holding || s.idle || s.liftedNow;
}

export interface Box { x: number; y: number; w: number; h: number }

const hits = (a: Box, b: Box) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;

/** Does any of `boxes` overlap any of `pages` by more than a hairline? Empty boxes overlap nothing. */
export function overlapsAny(boxes: readonly Box[], pages: readonly Box[]): boolean {
  return boxes.some((b) => b.w > 0 && b.h > 0 && pages.some((p) => p.w > 0 && p.h > 0 && hits(b, p)));
}
