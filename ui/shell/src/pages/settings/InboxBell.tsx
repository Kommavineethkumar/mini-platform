// Settings > Notifications > "Count only what waits on you": what the inbox's bell counts of the team's updates (state/inboxBell.ts).
import { useEffect } from "preact/hooks";
import { Toggle } from "@mini/kit";
import { bellWaiting, setBellWaiting, wireBell } from "../../state/inboxBell";
import { Setting, SettingGroup } from "./SettingsUi";

export function InboxBell() {
  useEffect(wireBell, []);
  const on = bellWaiting.value;
  return (
    <SettingGroup id="team-updates" title="Updates from your team" sub="They are all in the inbox, behind the bell in the top bar.">
      <Setting id="inbox-waiting" title="Count only what waits on you"
        sub={on ? "On: the bell counts tasks, reviews and questions for you." : "Off: the bell counts every new update."}
        help="Tasks given to you, work to look at and questions to you wait on you. When this is on, other updates arrive in the inbox without a count, and Mini does not bring them up when you come back."
        control={<Toggle label="Count only what waits on you" on={on} onChange={(v) => void setBellWaiting(v)} />} />
    </SettingGroup>
  );
}
