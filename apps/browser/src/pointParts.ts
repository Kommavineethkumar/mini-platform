// "Change it by pointing" inside the Browser (CONTRACT § 5, "Pointing at an app's parts"): while the person points at parts of Mini,
// the shell asks what is under the pointer (or, for Tab and the arrows, for every named part on screen) and outlines the named part
// here instead of the whole pane. Keyed by the regions the UI already marks for the layout editor (`data-mini-region`). Each part
// is one the Browser's own settings shape: the tab strip (when it shows, and how long its tabs stay awake) and the address bar
// (with Engine as a lens's ring), whose typed words go to the search
// engine. The page itself is drawn by the host, not by this document, so it stays the pane.
import type { MiniPoint, PointPartDef } from "@mini/sdk";
import { mini } from "./mini";

export const BROWSER_POINT_PARTS: Readonly<Record<string, PointPartDef>> = {
  "tab-strip": { label: "Tab strip", section: "settings", row: "tabStrip", rows: ["sleepAfterMinutes", "maxLiveTabs"] },
  "address-bar": { label: "Address bar", section: "settings", row: "searchEngine", rows: ["labsLens"] },
};

/** Name the Browser's parts for pointing. Harmless with an SDK or shell that has no pointing: nothing is asked, nothing is sent. */
export function watchPointParts(point: Partial<MiniPoint> | undefined = (mini as { point?: MiniPoint }).point): () => void {
  return point?.parts?.(BROWSER_POINT_PARTS) ?? (() => {});
}
