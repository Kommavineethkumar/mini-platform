// AGT-09 · The run row menu on the Tasks page: Pause (or Resume), Take over (or Hand back) and Stop, each with the one
// sentence that says what it does. Which ones a row offers follows the controls the row always had; nothing new is allowed.
import type { RunSummary } from "../core/types";

export type RunControlId = "pause" | "cancel-pause" | "resume" | "take-over" | "hand-back" | "stop";

export interface RunControl {
  id: RunControlId;
  label: string;
  /** One sentence under the label in the menu. */
  help: string;
  icon: string;
}

const CONTROLS: Record<RunControlId, Omit<RunControl, "id">> = {
  pause: { label: "Pause", icon: "pause", help: "Lets the step that is going finish, then holds before the next one." },
  "cancel-pause": { label: "Cancel pause", icon: "play", help: "Lets it carry on instead of holding at its next step." },
  resume: { label: "Resume", icon: "play", help: "Carries on from the step where it holds." },
  "take-over": { label: "Take over", icon: "hand", help: "Pauses it and gives you its chat and browser tab to steer yourself." },
  "hand-back": { label: "Hand back", icon: "play", help: "Gives the run back; it carries on from where it paused." },
  stop: { label: "Stop", icon: "stop", help: "Ends the run. What it finished stays; its chat says what was left." },
};

/** The controls a run row offers, in menu order. Empty for a run that is not going (it has nothing to pause or stop). */
export function runControls(r: Pick<RunSummary, "status" | "paused" | "takenOver">, pausing: boolean): RunControl[] {
  if (r.status !== "running" && r.status !== "waiting") return [];
  const ids: RunControlId[] = [];
  if (r.takenOver) ids.push("hand-back");
  else {
    ids.push(r.paused ? "resume" : pausing ? "cancel-pause" : "pause");
    ids.push("take-over");
  }
  ids.push("stop");
  return ids.map((id) => ({ id, ...CONTROLS[id] }));
}
