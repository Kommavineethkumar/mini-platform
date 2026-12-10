// "Change it by pointing" inside Voice (CONTRACT § 5, "Pointing at an app's parts"): while the person points at parts of Mini, the
// shell asks what is under the pointer (or, for Tab and the arrows, for every named part on screen) and outlines the named part here
// instead of the whole pane. Keyed by the regions ui/Main.tsx marks (`data-mini-region`). Only the parts that Voice's own settings
// shape are named: the talk card (the shortcut it shows, when a session starts listening, sending, what happens after an answer), the
// input level inside it (the microphone, noise and echo, transcription) and the words inside it (what was heard and the spoken reply).
// The target list and Recent have no setting of their own, so they stay the pane. Naming a part only shows and opens settings: which
// rows may change in place is the shell's to decide, and it holds back the ones that decide when Voice listens or sends.
import { mini, type MiniPoint, type PointPartDef } from "@mini/sdk";

export const VOICE_POINT_PARTS: Readonly<Record<string, PointPartDef>> = {
  talk: { label: "Talk card", section: "settings", row: "shortcut", rows: ["wake", "autoSend", "afterReply", "speakReplies"] },
  "talk/level": { label: "Input level", section: "settings", row: "inputDevice", rows: ["noiseGate", "provider", "language"] },
  "talk/words": { label: "Words heard and spoken", section: "settings", row: "speakReplies", rows: ["voice", "rate", "narrate", "language"] },
};

/** Name Voice's parts for pointing. Harmless with an SDK or shell that has no pointing: nothing is asked, nothing is sent. */
export function watchPointParts(point: Partial<MiniPoint> | undefined = (mini as { point?: MiniPoint }).point): () => void {
  return point?.parts?.(VOICE_POINT_PARTS) ?? (() => {});
}
