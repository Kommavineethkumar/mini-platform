import { Button, ErrorNote, Pill } from "@mini/kit";
import { api } from "../../api/client";
import { useAction, useLoad, useVisiblePoll } from "../common/hooks";
import { ErrorState } from "../common/ui";
import { Setting, SettingGroup } from "../settings/SettingsUi";

export function RelaySessions({ count, onRevoke }: { count: number; onRevoke: () => Promise<void> }) {
  const load = useLoad(() => api.relaySessions(), [count]);
  const action = useAction();
  useVisiblePoll(load.reload, 5000, !load.error && !load.loading && !action.busy);
  const revoke = (id: string) => action.run(async () => {
    await api.revokeRelaySession(id);
    await load.reload();
    await onRevoke();
  });
  return <SettingGroup id="relay-sessions" title="Paired devices" sub="Revoking a session signs that device out, and forgets it if it was remembered. It must pair again to reconnect.">
    {load.error && !load.data
      ? <div class="set-row" style={{ flexDirection: "column", alignItems: "stretch" }}><ErrorState error={load.error} cause={load.cause} onRetry={load.reload} title="Mini cannot list paired devices" safe="No device was signed out or forgotten." /><ErrorNote error={action.error} /></div>
      : (load.error || action.error) && <div class="set-row" style={{ flexDirection: "column", alignItems: "stretch" }}><ErrorNote error={load.error} /><ErrorNote error={action.error} /></div>}
    {!load.data && !load.error && <div class="set-row muted" style={{ fontSize: "var(--fs-sm)" }}>Loading paired devices…</div>}
    {load.data?.sessions.length === 0 && <div class="set-row muted" style={{ fontSize: "var(--fs-sm)" }}>No paired devices.</div>}
    {load.data?.sessions.map((session) => (
      <Setting key={session.id} title={<>{session.label || "Unnamed device"} <Pill>{session.scope === "full" ? "Full access" : "Read-only"}</Pill>{session.remembered && <Pill kind="ok">Remembered</Pill>}</>}
        sub={<>Paired {new Date(session.createdAt).toLocaleString()} · Last seen {new Date(session.lastSeenAt).toLocaleString()}<br />Expires {new Date(session.expiresAt).toLocaleString()}</>}
        control={<Button disabled={action.busy || !!load.error} onClick={() => void revoke(session.id)}>Revoke {session.label || "device"}</Button>} />
    ))}
    <div class="set-row" style={{ justifyContent: "flex-end" }}><Button disabled={load.loading || action.busy} onClick={() => void load.reload()}>Refresh devices</Button></div>
  </SettingGroup>;
}
