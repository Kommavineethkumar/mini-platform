import { Button, ErrorNote, Pill } from "@mini/kit";
import { api } from "../../api/client";
import { useAction, useLoad } from "../common/hooks";
import { Setting, SettingGroup } from "../settings/SettingsUi";

/** Devices allowed to reconnect without a new pairing code. Shows nothing until one exists. */
export function RelayDevices({ sessions }: { sessions: number }) {
  const load = useLoad(() => api.relayDevices(), [sessions]);
  const action = useAction();
  const devices = load.data?.devices ?? [];
  if (!devices.length) return null;
  const forget = (id: string) => action.run(async () => { await api.forgetRelayDevice(id); await load.reload(); });
  return <SettingGroup id="relay-devices" title="Remembered devices" sub="These devices can sign back in after Relay restarts, without a new pairing code. Forgetting one means it must pair again.">
    {(load.error || action.error) && <div class="set-row" style={{ flexDirection: "column", alignItems: "stretch" }}><ErrorNote error={load.error} /><ErrorNote error={action.error} /></div>}
    {devices.map((device) => (
      <Setting key={device.id} title={<>{device.label || "Unnamed device"} <Pill>{device.scope === "full" ? "Full access" : "Read-only"}</Pill></>}
        sub={<>Remembered {new Date(device.createdAt).toLocaleDateString()} · Last used {new Date(device.lastUsedAt).toLocaleString()}<br />Forgotten automatically after {new Date(device.expiresAt).toLocaleDateString()} unless used again</>}
        control={<Button disabled={action.busy} onClick={() => void forget(device.id)}>Forget {device.label || "device"}</Button>} />
    ))}
  </SettingGroup>;
}
