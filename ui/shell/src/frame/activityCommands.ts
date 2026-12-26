// "In progress" (pages/progress), "What changed" (frame/TeamActivity.tsx) and two ways into the Activity page, in the command bar. Always commands, so a person can give them keys of their own in Settings.
import { navigate, openCore, paletteOpen } from "../state/store";
import { openActivity } from "../state/teamActivity";
import { sharedPlace } from "../state/teamSize";

export const ACTIVITY_COMMANDS: Record<string, () => void> = {
  openInProgress: () => { paletteOpen.value = false; navigate("progress"); },
  openWhatChanged: () => { paletteOpen.value = false; openActivity(); },
  openWentWrong: () => { paletteOpen.value = false; openCore("activity", "", { result: "failed" }); },
  openByTask: () => { paletteOpen.value = false; openCore("activity", "", { view: "tasks" }); },
};
export const ACTIVITY_PALETTE_COMMANDS = [{
  name: "openInProgress", title: "In progress", sub: "The page with everything that is running, its steps, and what ended lately",
  keywords: ["in", "progress", "live", "activities", "activity", "running", "now", "working", "download", "downloads", "timer", "countdown", "background", "tasks", "ended", "finished"], icon: "layers", available: () => true,
}, {
  name: "openWhatChanged", title: "What changed", sub: "What your teammates did in this workspace, in every app",
  keywords: ["what", "changed", "changes", "activity", "news", "team", "teammates", "away", "history", "since"], icon: "history", available: () => !!sharedPlace.value,
}, {
  name: "openWentWrong", title: "What did not work", sub: "Activity, with only what failed", keywords: ["activity", "failed", "failure", "error", "errors", "wrong", "problem", "problems", "log"], icon: "warn", available: () => true,
}, {
  name: "openByTask", title: "Activity by task", sub: "What each task did, step by step", keywords: ["activity", "task", "tasks", "runs", "agent", "steps", "log", "history"], icon: "history", available: () => true,
}];
