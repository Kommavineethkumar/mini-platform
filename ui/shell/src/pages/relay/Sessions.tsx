import { useEffect } from "preact/hooks";
import { Button, ErrorNote, Pill, Section } from "@mini/kit";
import { api } from "../../api/client";
import { useAction, useLoad } from "../common/hooks";

export function RelaySessions({ count, onRevoke }: { count: number; onRevoke: () => Promise<void> }) {
  const load = useLoad(() => api.relaySessions(), [count]);
  const action = useAction();
  useEffect(() => {
    if (load.error || load.loading || action.busy) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await load.reload();
      if (live) timer = setTimeout(poll, 5000);
    };
    timer = setTimeout(poll, 5000);
    return () => { live = false; clearTimeout(timer); };
  }, [load.error, load.loading, load.reload, action.busy]);
  const revoke = (id: string) => action.run(async () => {
    await api.revokeRelaySession(id);
    await load.reload();
    await onRevoke();
  });
  return <Section title="Paired devices" sub="Revoking a session signs that device out, and forgets it if it was remembered. It must pair again to reconnect.">
    <ErrorNote error={load.error} />
    <ErrorNote error={action.error} />
    {!load.data && !load.error && <div class="muted">Loading paired devices…</div>}
    {load.data?.sessions.length === 0 && <div class="muted">No paired devices.</div>}
    {load.data?.sessions.map((session) => <div key={session.id} style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
      <div style={{ flex: 1, minWidth: 180 }}>
        <div>{session.label || "Unnamed device"} <Pill>{session.scope === "full" ? "Full access" : "Read-only"}</Pill>{session.remembered && <> <Pill kind="ok">Remembered</Pill></>}</div>
        <div class="hint">Paired {new Date(session.createdAt).toLocaleString()} · Last seen {new Date(session.lastSeenAt).toLocaleString()}</div>
        <div class="hint">Expires {new Date(session.expiresAt).toLocaleString()}</div>
      </div>
      <Button disabled={action.busy || !!load.error} onClick={() => void revoke(session.id)}>Revoke {session.label || "device"}</Button>
    </div>)}
    <div><Button disabled={load.loading || action.busy} onClick={() => void load.reload()}>Refresh devices</Button></div>
  </Section>;
}
