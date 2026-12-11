import { ErrorNote, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { relayFollowHostApps, relaySessionId, setRelayFollowHostApps } from "../../state/store";
import { useAction } from "../common/hooks";
import { Setting, SettingGroup } from "../settings/SettingsUi";

/**
 * Follow host apps (SYN-11), for a shell that runs over a Relay session: when the host computer changes app, this view
 * switches with it. The choice is the session's own (`set_relay_follow`, the command the Remote app sends); the host answers
 * with a `remote.command` that sets it here and opens the host's current app. Shows nothing outside a Relay session.
 */
export function RelayFollowHostApps() {
  const sid = relaySessionId.value;
  const action = useAction();
  if (!sid) return null;
  const on = relayFollowHostApps.value;
  const change = (enabled: boolean) => void action.run(async () => {
    setRelayFollowHostApps(sid, enabled);
    try { await api.setRelayFollow(enabled); } catch (error) {
      // The host did not take it: show the choice as it still is.
      setRelayFollowHostApps(sid, !enabled);
      throw error;
    }
  });
  return <SettingGroup id="relay-follow-group" title="This session">
    <Setting id="relay-follow" title="Follow host apps" sub="When the host computer changes app, this view switches with it. Turn it off to move around on your own."
      control={<Toggle label="Follow host apps" on={on} disabled={action.busy} onChange={change} />} />
    {action.error && <div class="set-row"><ErrorNote error={`Follow host apps was not changed: ${action.error}`} /></div>}
  </SettingGroup>;
}
