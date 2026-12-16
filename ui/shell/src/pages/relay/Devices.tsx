import { Button, ErrorNote, Pill } from "@mini/kit";
import { api } from "../../api/client";
import { askConfirm } from "../../state/store";
import { useAction, useLoad } from "../common/hooks";
import { Setting, SettingGroup } from "../settings/SettingsUi";
import { deviceOnline } from "./model";
import { RelayTime } from "./Sessions";

/** Devices allowed to reconnect without a new pairing code. Shows nothing until one exists. */
export function RelayDevices({ sessions }: { sessions: number }) {
  const load = useLoad(() => api.relayDevices(), [sessions]);
  // Whether a remembered device is signed in now: read from the session list (a session a remembered device opened carries
  // its label and the `remembered` flag). A failure only leaves the state out; the list itself still shows.
  const live = useLoad(() => api.relaySessions().catch(() => undefined), [sessions]);
  const action = useAction();
  const devices = load.data?.devices ?? [];
  if (!devices.length) return null;
  const name = (label: string) => label || "this device";
  const forget = (id: string, label: string) => askConfirm({
    title: `Forget ${name(label)}?`,
    body: `${label || "This device"} will need a new pairing code to connect again. It is signed out now if it is connected.`,
    confirm: "Forget",
    danger: true,
    run: async () => { await action.run(async () => { await api.forgetRelayDevice(id); await load.reload(); }); },
  });
  return <SettingGroup id="relay-devices" title="Remembered devices" sub="These devices can sign back in after Relay restarts, without a new pairing code. Forgetting one means it must pair again.">
    {(load.error || action.error) && <div class="set-row" style={{ flexDirection: "column", alignItems: "stretch" }}><ErrorNote error={load.error} /><ErrorNote error={action.error} /></div>}
    {devices.map((device) => {
      const online = live.data ? deviceOnline(device, devices, live.data.sessions) : undefined;
      return (
        <Setting key={device.id} title={<>{device.label || "Unnamed device"} <Pill>{device.scope === "full" ? "Full access" : "Read-only"}</Pill>{online !== undefined && <Pill dot kind={online ? "ok" : "neutral"}>{online ? "Connected" : "Not connected"}</Pill>}</>}
          sub={<>Remembered {new Date(device.createdAt).toLocaleDateString()} · Last used <RelayTime ms={device.lastUsedAt} /><br />Forgotten automatically after {new Date(device.expiresAt).toLocaleDateString()} unless used again{online === false && <><br />It can sign back in without a new pairing code.</>}</>}
          control={<Button disabled={action.busy} onClick={() => forget(device.id, device.label)}>Forget {device.label || "device"}</Button>} />
      );
    })}
  </SettingGroup>;
}
