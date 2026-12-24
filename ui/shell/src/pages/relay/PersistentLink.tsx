import { useState } from "preact/hooks";
import { Button, ErrorNote, Pill, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { useAction, useLoad, useVisiblePoll } from "../common/hooks";
import { Code, ConfirmDialog } from "../common/ui";
import { MoreOptions, Setting, SettingGroup } from "../settings/SettingsUi";
import { linkStatus } from "./model";

/** One bookmark that keeps finding this computer. The registry only ever holds ciphertext; this link is the key. */
export function RelayPersistentLink({ relayRunning, disabled, toast }: { relayRunning: boolean; disabled: boolean; toast: (message: string) => void }) {
  const act = useAction();
  const [asking, setAsking] = useState(false);
  const load = useLoad(() => api.relayLink(), []);
  const data = load.data;
  const enabled = !!data?.enabled;
  // Follow publishing → published while the link is on; stop entirely when it is off.
  useVisiblePoll(load.reload, 3000, enabled);
  // A remote session or an older host has no link endpoint: show nothing rather than an error.
  if (!data) return null;
  // Off, and nothing to link to yet: it waits until remote access is on.
  if (!enabled && !relayRunning && !act.error) return null;
  const status = linkStatus(data, relayRunning);
  const set = (body: { enabled: boolean; rotate?: boolean }) => act.run(async () => { await api.setRelayLink(body); await load.reload(); });
  const copy = () => act.run(async () => { if (!data.link) return; await navigator.clipboard.writeText(data.link); toast("Persistent link copied"); });
  return <SettingGroup id="relay-link" title="Persistent link" sub="One bookmark that always finds this computer, even after it gets a new address.">
    <Setting id="relay-link-on" title="Keep a persistent link for this computer"
      sub="Anyone with this link can find this computer. Treat it like a password."
      control={<div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
        {enabled && <span role="status" aria-live="polite"><Pill dot kind={status.kind}>{status.label}</Pill></span>}
        <Toggle label="Persistent link" on={enabled} disabled={disabled || act.busy} onChange={(on) => void set({ enabled: on })} />
      </div>} />
    {(act.error || (enabled && data.error)) && <div class="set-row" style={{ flexDirection: "column", alignItems: "stretch" }}>
      <ErrorNote error={act.error} />
      {enabled && <ErrorNote error={data.error ?? undefined} />}
    </div>}
    {enabled && data.link && (
      <Setting id="relay-link-url" title="Your link" sub={<><Code>{data.link}</Code><div style={{ marginTop: "var(--sp-1)" }}>Bookmark it on the other device. The first time, paste a pairing link there too.</div></>}
        control={<div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap", justifyContent: "flex-end" }}>
          <Button icon="copy" disabled={act.busy} onClick={() => void copy()}>Copy persistent link</Button>
          <Button icon="refresh" disabled={disabled || act.busy} onClick={() => setAsking(true)}>Replace link</Button>
        </div>} />
    )}
    {/* The exact steps, and what the registry can see. */}
    <MoreOptions name="relay-link-how" summary="Technical details">
      <div class="relay-link-how">
      <div class="hint">Open and bookmark the full persistent link on your other device. Here, select Create pairing link, then Copy pairing link. Send that link to the other device and paste it into Pairing code on the bookmarked page.</div>
      <div class="hint">Your address is encrypted on this computer before it leaves it, with a key that exists only in this link and in this computer's secure credential store. The registry (Firebase) stores unreadable data, so neither it nor anyone browsing its database can see your address or name. Treat the link like a password: anyone who has it can see where this computer is. Turning it off or replacing it deletes the stored record.</div>
      </div>
    </MoreOptions>
    {asking && (
      <ConfirmDialog title="Replace the persistent link?" sub="Bookmarks to the old link stop working." confirm="Replace link" busy={act.busy}
        onClose={() => setAsking(false)} onConfirm={() => { setAsking(false); void set({ enabled: true, rotate: true }); }} />
    )}
  </SettingGroup>;
}
