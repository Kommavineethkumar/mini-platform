// "Change it by pointing" inside the Canvas (CONTRACT § 5, "Pointing at an app's parts"): while the person points at parts of Mini,
// the shell asks what is under the pointer (or, for Tab and the arrows, for every named part on screen) and outlines the named part
// here instead of the whole pane. Keyed by the regions the UI already marks for the layout editor (`data-mini-region`). The Canvas's
// own settings are its Labs switches, so only the parts a switch shapes are named: the Comments panel (Tag a bot on the board puts
// its bots there, Comments to the Agent sends from it) and Inspect (Review round). The board, the toolbar, the layers and the chat have no setting of their own, so they
// stay the pane.
import { mini, type MiniPoint, type PointPartDef } from "@mini/sdk";

export const CANVAS_POINT_PARTS: Readonly<Record<string, PointPartDef>> = {
  feedback: { label: "Comments", section: "settings", row: "labsTagBots", rows: ["labsAnnotate"] },
  inspect: { label: "Inspect", section: "settings", row: "labsReviewRound" },
};

/** Name the Canvas's parts for pointing. Harmless with an SDK or shell that has no pointing: nothing is asked, nothing is sent. */
export function watchPointParts(point: Partial<MiniPoint> | undefined = (mini as { point?: MiniPoint }).point): () => void {
  return point?.parts?.(CANVAS_POINT_PARTS) ?? (() => {});
}
