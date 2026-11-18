import { useEffect } from "preact/hooks";
import { Button, ErrorNote, Pill, Section, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { useAction, useLoad } from "../common/hooks";
import { Code } from "../common/ui";
import { linkStatus } from "./model";

/** One bookmark that keeps finding this computer. The registry only ever holds ciphertext; this link is the key. */
export function RelayPersistentLink({ relayRunning, disabled, toast }: { relayRunning: boolean; disabled: boolean; toast: (message: string) => void }) {
  const act = useAction();
  const load = useLoad(() => api.relayLink(), []);
  const data = load.data;
  const enabled = !!data?.enabled;
  // Follow publishing → published while the link is on; stop entirely when it is off.
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => void load.reload(), 3000);
    return () => clearInterval(timer);
  }, [enabled, load.reload]);
  // A remote session or an older host has no link endpoint: show nothing rather than an error.
  if (!data) return null;
  const status = linkStatus(data, relayRunning);
  const set = (body: { enabled: boolean; rotate?: boolean }) => act.run(async () => { await api.setRelayLink(body); await load.reload(); });
  const copy = () => act.run(async () => { if (!data.link) return; await navigator.clipboard.writeText(data.link); toast("Persistent link copied"); });
  return <Section title="Persistent link" right={enabled ? <span role="status" aria-live="polite"><Pill dot kind={status.kind}>{status.label}</Pill></span> : undefined}
    sub="One bookmark that always finds this computer, even after a quick tunnel gets a new address.">
    <label style={{ display: "flex", gap: 10, alignItems: "center" }}>
      <Toggle label="Persistent link" on={enabled} disabled={disabled || act.busy} onChange={(on) => void set({ enabled: on })} />Keep a persistent link for this computer
    </label>
    <ErrorNote error={act.error} />
    {enabled && <ErrorNote error={data.error ?? undefined} />}
    {enabled && data.link && <>
      <Code>{data.link}</Code>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Button icon="copy" disabled={act.busy} onClick={() => void copy()}>Copy persistent link</Button>
        <Button icon="refresh" disabled={disabled || act.busy} onClick={() => { if (confirm("Replace the link? Bookmarks to the old one will stop working.")) void set({ enabled: true, rotate: true }); }}>Replace link</Button>
      </div>
    </>}
    <div class="hint">Open and bookmark the full persistent link on your other device. Here, select Create pairing link, then Copy pairing link. Send that link to the other device and paste it into Pairing code on the bookmarked page.</div>
    <div class="hint">Your address is encrypted on this computer before it leaves it, with a key that exists only in this link and in this computer's secure credential store. The registry (Firebase) stores unreadable data, so neither it nor anyone browsing its database can see your address or name. Treat the link like a password: anyone who has it can see where this computer is.</div>
    <div class="hint">Turning it off or replacing it deletes the stored record.</div>
  </Section>;
}
