// "What changed" in the command bar (frame/TeamActivity.tsx). Always a command, so a person can give it a key of their own in Settings.
import { activeTeamScope } from "../state/itemDiscussions";
import { paletteOpen } from "../state/store";
import { openActivity } from "../state/teamActivity";

export const ACTIVITY_COMMANDS: Record<string, () => void> = { openWhatChanged: () => { paletteOpen.value = false; openActivity(); } };
export const ACTIVITY_PALETTE_COMMANDS = [{
  name: "openWhatChanged", title: "What changed", sub: "What your teammates did in this workspace, in every app",
  keywords: ["what", "changed", "changes", "activity", "news", "team", "teammates", "away", "history", "since"], icon: "history", available: () => !!activeTeamScope.value,
}];
