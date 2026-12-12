// "Change it by pointing" inside the Editor (CONTRACT § 5, "Pointing at an app's parts"): while the person points at parts of Mini,
// the shell asks what is under the pointer (or, for Tab and the arrows, for every named part on screen) and outlines the named part
// here instead of the whole pane. Keyed by the regions App.tsx already marks for the layout editor (`data-mini-region`). Only the
// editor area has a setting of the Editor's own (Wrap long lines), so only it is named; the rest stays the pane.
import { mini, type MiniPoint, type PointPartDef } from "@mini/sdk";

export const EDITOR_POINT_PARTS: Readonly<Record<string, PointPartDef>> = {
  "editor-area": { label: "Editor area", section: "settings", row: "wrapLines" },
};

/** Name the Editor's parts for pointing. Harmless with an SDK or shell that has no pointing: nothing is asked, nothing is sent. */
export function watchPointParts(point: Partial<MiniPoint> | undefined = (mini as { point?: MiniPoint }).point): () => void {
  return point?.parts?.(EDITOR_POINT_PARTS) ?? (() => {});
}
