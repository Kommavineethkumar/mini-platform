import { Button, ErrorNote, Pill, Section } from "@mini/kit";
import { api } from "../../api/client";
import { useAction, useLoad } from "../common/hooks";

/** Devices allowed to reconnect without a new pairing code. Shows nothing until one exists. */
export function RelayDevices({ sessions }: { sessions: number }) {
  const load = useLoad(() => api.relayDevices(), [sessions]);
  const action = useAction();
  const devices = load.data?.devices ?? [];
  if (!devices.length) return null;
  const forget = (id: string) => action.run(async () => { await api.forgetRelayDevice(id); await load.reload(); });
  return <Section title="Remembered devices" sub="These devices can sign back in after Relay restarts, without a new pairing code. Forgetting one means it must pair again.">
    <ErrorNote error={load.error} />
    <ErrorNote error={action.error} />
    {devices.map((device) => <div key={device.id} style={{ display: "flex", gap: "var(--sp-3)", alignItems: "center", flexWrap: "wrap" }}>
      <div style={{ flex: 1, minWidth: 180 }}>
        <div>{device.label || "Unnamed device"} <Pill>{device.scope === "full" ? "Full access" : "Read-only"}</Pill></div>
        <div class="hint">Remembered {new Date(device.createdAt).toLocaleDateString()} · Last used {new Date(device.lastUsedAt).toLocaleString()}</div>
        <div class="hint">Forgotten automatically after {new Date(device.expiresAt).toLocaleDateString()} unless used again</div>
      </div>
      <Button disabled={action.busy} onClick={() => void forget(device.id)}>Forget {device.label || "device"}</Button>
    </div>)}
  </Section>;
}
