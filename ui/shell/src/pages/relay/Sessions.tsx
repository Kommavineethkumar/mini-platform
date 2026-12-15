import { ago, Button, ErrorNote, Pill } from "@mini/kit";
import { api } from "../../api/client";
import { askConfirm } from "../../state/store";
import { fullTime } from "../common/format";
import { useAction, useLoad, useVisiblePoll } from "../common/hooks";
import { ErrorState } from "../common/ui";
import { Setting, SettingGroup } from "../settings/SettingsUi";
import type { RelaySession } from "./model";

/** A recent moment as relative words ("5 min ago", "just now") in tabular figures, with the full date and time on hover. */
export function RelayTime({ ms }: { ms: number }) {
  const words = ago(ms);
  // `ago` starts these two with a capital for a column of their own; here they follow "Last seen" mid-sentence.
  const text = words === "Just now" || words === "Yesterday" ? words.toLowerCase() : words;
  const valid = Math.abs(ms) <= 8.64e15;
  return <time class="num" dateTime={valid ? new Date(ms).toISOString() : undefined} title={fullTime(ms)}>{text}</time>;
}

export function RelaySessions({ count, onRevoke }: { count: number; onRevoke: () => Promise<void> }) {
  const load = useLoad(() => api.relaySessions(), [count]);
  const action = useAction();
  useVisiblePoll(load.reload, 5000, !load.error && !load.loading && !action.busy);
  // Revoking signs a device out at once and it must pair again, so it asks first, as Forget does in Remembered devices.
  const revoke = (session: RelaySession) => askConfirm({
    title: `Revoke ${session.label || "this device"}?`,
    body: `${session.label || "This device"} is signed out now${session.remembered ? " and forgotten" : ""}, and must pair again to reconnect.`,
    confirm: "Revoke",
    danger: true,
    run: async () => {
      await action.run(async () => {
        await api.revokeRelaySession(session.id);
        await load.reload();
        await onRevoke();
      });
    },
  });
  return <SettingGroup id="relay-sessions" title="Paired devices" sub="Revoking a session signs that device out, and forgets it if it was remembered. It must pair again to reconnect.">
    {load.error && !load.data
      ? <div class="set-row" style={{ flexDirection: "column", alignItems: "stretch" }}><ErrorState error={load.error} cause={load.cause} onRetry={load.reload} title="Mini cannot list paired devices" safe="No device was signed out or forgotten." /><ErrorNote error={action.error} /></div>
      : (load.error || action.error) && <div class="set-row" style={{ flexDirection: "column", alignItems: "stretch" }}><ErrorNote error={load.error} /><ErrorNote error={action.error} /></div>}
    {!load.data && !load.error && <div class="set-row muted" style={{ fontSize: "var(--fs-sm)" }}>Loading paired devices…</div>}
    {load.data?.sessions.length === 0 && <div class="set-row muted" style={{ fontSize: "var(--fs-sm)" }}>No paired devices.</div>}
    {load.data?.sessions.map((session) => (
      <Setting key={session.id} title={<>{session.label || "Unnamed device"} <Pill>{session.scope === "full" ? "Full access" : "Read-only"}</Pill>{session.remembered && <Pill kind="ok">Remembered</Pill>}</>}
        sub={<>Paired {new Date(session.createdAt).toLocaleString()} · Last seen <RelayTime ms={session.lastSeenAt} /><br />Expires {new Date(session.expiresAt).toLocaleString()}</>}
        control={<Button disabled={action.busy || !!load.error} onClick={() => revoke(session)}>Revoke {session.label || "device"}</Button>} />
    ))}
    <div class="set-row" style={{ justifyContent: "flex-end" }}><Button disabled={load.loading || action.busy} onClick={() => void load.reload()}>Refresh devices</Button></div>
  </SettingGroup>;
}
