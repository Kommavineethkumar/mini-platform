// "Change it by pointing" inside System Monitor (CONTRACT § 5, "Pointing at an app's parts"): while the person points at parts of
// Mini, the shell asks what is under the pointer (or, for Tab and the arrows, for every named part on screen) and outlines the named
// part here instead of the whole pane. Keyed by the regions ui/Diagnostics.tsx and ui/Compact.tsx mark (`data-mini-region`). Only
// the parts System Monitor's own settings shape are named: the Diagnostics header (its "Updated" time follows Refresh every, and its
// Pond, List and Numbers choice is there with the pond lab) and the System status summary (also redrawn at Refresh every). The cards
// and charts below have no setting of their own, so they stay the pane. Naming a part only shows and opens settings.
import { mini, type MiniPoint, type PointPartDef } from "@mini/sdk";

export const SYSMON_POINT_PARTS: Readonly<Record<string, PointPartDef>> = {
  "page-head": { label: "Diagnostics header", section: "settings", row: "refresh", rows: ["labsPond"] },
  status: { label: "System status", section: "settings", row: "refresh" },
};

/** Name System Monitor's parts for pointing. Harmless with an SDK or shell that has no pointing: nothing is asked, nothing is sent. */
export function watchPointParts(point: Partial<MiniPoint> | undefined = (mini as { point?: MiniPoint }).point): () => void {
  return point?.parts?.(SYSMON_POINT_PARTS) ?? (() => {});
}
