// "Change it by pointing" inside the Island (CONTRACT § 5, "Pointing at an app's parts"). The Island app draws the island in the
// middle of the top bar, not in a pane; while it does, the shell asks this frame what is under the pointer (and, for Tab and the
// arrows, for every named part on screen) when the person points at the top bar's middle, as it asks a pane's app. Keyed by the
// regions ui/Dock.tsx marks (`data-mini-region`). Only the parts the Island's own settings shape are named: the pill, whose small
// icons and +n follow Entries shown and which carries the Voice button, and the Voice button itself. The card that opens from the
// pill lists every entry whatever Entries shown says, so it stays the island. Naming a part only shows and opens settings.
import { mini, type MiniPoint, type PointPartDef } from "@mini/sdk";

export const ISLAND_POINT_PARTS: Readonly<Record<string, PointPartDef>> = {
  pill: { label: "Activity pill", section: "settings", row: "maxVisible", rows: ["voiceButton"] },
  "voice-button": { label: "Voice button", section: "settings", row: "voiceButton" },
};

/** Name the Island's parts for pointing. Harmless with an SDK or shell that has no pointing: nothing is asked, nothing is sent. */
export function watchPointParts(point: Partial<MiniPoint> | undefined = (mini as { point?: MiniPoint }).point): () => void {
  return point?.parts?.(ISLAND_POINT_PARTS) ?? (() => {});
}
