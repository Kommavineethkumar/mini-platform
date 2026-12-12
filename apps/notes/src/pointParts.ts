// "Change it by pointing" inside Notes (CONTRACT § 5, "Pointing at an app's parts"): while the person points at parts of Mini,
// the shell asks what is under the pointer and outlines the named part here instead of the whole pane. Keyed by the regions
// App.tsx already marks for the layout editor (`data-mini-region`). Only the list has a setting of Notes' own (Sort notes by),
// so only the list's parts are named; anywhere else (the editor) stays the pane, whose own settings (text size, contrast) style it.
import { mini, type MiniPoint, type PointPartDef } from "@mini/sdk";

export const NOTES_POINT_PARTS: Readonly<Record<string, PointPartDef>> = {
  "note-list": { label: "Notes list", section: "settings", row: "sort" },
  "note-list/header": { label: "Notes list header", section: "settings", row: "sort" },
  "note-list/items": { label: "Notes", section: "settings", row: "sort" },
};

/** Name Notes' parts for pointing. Harmless with an SDK or shell that has no pointing: nothing is asked, nothing is sent. */
export function watchPointParts(point: Partial<MiniPoint> | undefined = (mini as { point?: MiniPoint }).point): () => void {
  return point?.parts?.(NOTES_POINT_PARTS) ?? (() => {});
}
