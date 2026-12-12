// "Change it by pointing" inside the Dashboard (CONTRACT § 5, "Pointing at an app's parts"): while the person points at parts of
// Mini, the shell asks what is under the pointer (or, for Tab and the arrows, for every named part on screen) and outlines the named
// part here instead of the whole pane. The Dashboard has one setting of its own, whether Approve and Deny show on each request in
// Needs you, so only the Needs you widget is named (ui/Grid.tsx marks its card); every other widget stays the pane. Naming a part
// only shows and opens settings. That setting decides what is approved from here, so the shell keeps it a link to the Dashboard's
// settings even with in-place changes on, and an organisation's policy may still decide it there.
import { mini, type MiniPoint, type PointPartDef } from "@mini/sdk";

export const DASHBOARD_POINT_PARTS: Readonly<Record<string, PointPartDef>> = {
  "needs-you": { label: "Needs you", section: "settings", row: "inlineApprovals" },
};

/** The attributes ui/Grid.tsx puts on the Needs you widget's card, so the region and its name come from the map above. */
export const NEEDS_YOU_REGION = {
  "data-mini-region": "needs-you",
  "data-mini-region-label": (DASHBOARD_POINT_PARTS["needs-you"] as PointPartDef).label,
} as const;

/** Name the Dashboard's parts for pointing. Harmless with an SDK or shell that has no pointing: nothing is asked, nothing is sent. */
export function watchPointParts(point: Partial<MiniPoint> | undefined = (mini as { point?: MiniPoint }).point): () => void {
  return point?.parts?.(DASHBOARD_POINT_PARTS) ?? (() => {});
}
