// "Change it by pointing" inside Remote (CONTRACT § 5, "Pointing at an app's parts"): while the person points at parts of Mini, the
// shell asks what is under the pointer (or, for Tab and the arrows, for every named part on screen) and outlines the named part here
// instead of the whole pane. Keyed by the regions ui/TouchBar.tsx, ui/Topbar.tsx and ui/Deck.tsx mark (`data-mini-region`). Only the
// parts Remote's own settings shape are named: the Touch Bar's focused app and the control deck's app rail (whether Remote follows the
// app in use), the top-bar alerts button and the Top bar and system list (whether the top bar's alerts show in Remote and on a paired
// phone), and the pair button (what a paired phone does: haptics, how much a request shows, Pocket Mini). Quick actions, widgets and
// runs have no setting of their own, so they stay the pane. Naming a part only shows and opens settings: which rows may change in
// place is the shell's to decide, and it holds back the ones that decide what a paired phone shows.
import { mini, type MiniPoint, type PointPartDef } from "@mini/sdk";

export const REMOTE_POINT_PARTS: Readonly<Record<string, PointPartDef>> = {
  "bar/app": { label: "Focused app", section: "settings", row: "followActiveByDefault" },
  rail: { label: "Apps to control", section: "settings", row: "followActiveByDefault" },
  "bar/alerts": { label: "Top-bar alerts", section: "settings", row: "showTopbarActivities" },
  topbar: { label: "Top bar and system", section: "settings", row: "showTopbarActivities" },
  "bar/pair": { label: "Connect a phone", section: "settings", row: "hapticFeedback", rows: ["requestDetails", "showTopbarActivities", "labsPocket"] },
};

/** Name Remote's parts for pointing. Harmless with an SDK or shell that has no pointing: nothing is asked, nothing is sent. */
export function watchPointParts(point: Partial<MiniPoint> | undefined = (mini as { point?: MiniPoint }).point): () => void {
  return point?.parts?.(REMOTE_POINT_PARTS) ?? (() => {});
}
