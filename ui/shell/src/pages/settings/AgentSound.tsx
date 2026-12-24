// Settings > Notifications > "Play a sound when an agent finishes": a soft chime in Mini's own window when an agent's run ends,
// next to the "finished" toast. Off by default. The choice is the core setting agents.finishedSound (state/agentAttention.ts).
import { ErrorNote, Toggle } from "@mini/kit";
import { finishedSound, setFinishedSound } from "../../state/agentAttention";
import { useAction } from "../common/hooks";
import { Setting, SettingGroup } from "./SettingsUi";

export function AgentSound() {
  const act = useAction();
  const on = finishedSound.value;
  return (
    <>
      <SettingGroup id="agent-sound">
        <Setting id="agent-finished-sound" title="Play a sound when an agent finishes"
          sub={on ? "On: a soft chime plays when an agent's run ends." : "Off: a finished run shows a message only."}
          help="The chime plays inside Mini, together with the message. It does not play for runs that were already finished when Mini opened."
          control={<Toggle label="Play a sound when an agent finishes" on={on} disabled={act.busy} onChange={(v) => void act.run(() => setFinishedSound(v))} />} />
      </SettingGroup>
      <ErrorNote error={act.error} />
    </>
  );
}
