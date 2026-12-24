import { useEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Select, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { expiresIn, formatCountdown } from "../common/format";
import { useAction, useNow } from "../common/hooks";
import { Code } from "../common/ui";
import { nativePairUrl, pairBundle, type RelayPair, type RelayScope } from "./model";
import { PairQr } from "./PairQr";
import { Setting, SettingGroup } from "../settings/SettingsUi";

export function RelayPairing({ enabled, toast }: { enabled: boolean; toast: (message: string) => void }) {
  const action = useAction();
  const [scope, setScope] = useState<RelayScope>("full");
  const [remember, setRemember] = useState(false);
  const [pair, setPair] = useState<RelayPair>();
  const request = useRef(0);
  const now = useNow(1000, !!pair);
  useEffect(() => () => { request.current++; }, []);
  useEffect(() => {
    if (!pair) return;
    const timer = setTimeout(() => setPair(undefined), Math.max(0, pair.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [pair]);
  const create = () => action.run(async () => {
    const id = ++request.current;
    setPair(undefined);
    const grant = remember ? await api.pairRelay(scope, true) : await api.pairRelay(scope);
    if (id === request.current && grant.expiresAt > Date.now()) setPair(grant);
  });
  const copy = (format: "browser" | "native" | "json") => action.run(async () => {
    if (!pair || Date.now() >= pair.expiresAt) { setPair(undefined); throw new Error("Pairing link expired. Create a new link."); }
    await navigator.clipboard.writeText(format === "browser" ? pair.url : format === "native" ? nativePairUrl(pair) : pairBundle(pair));
    toast(format === "browser" ? "Pairing link copied" : format === "native" ? "Native pairing link copied" : "Pairing bundle copied");
  });
  const at = Math.max(now, Date.now());
  const visible = enabled && pair && pair.expiresAt > at;
  return <SettingGroup id="relay-pair" title="Pair another device" sub="Choose the access this device will receive. Share pairing details only with a device you trust.">
    <Setting id="relay-pair-scope" title="Device access"
      sub={scope === "full" ? "This pairing link grants full user access to this Mini." : "Read-only access allows viewing supported data, but cannot change settings or run actions."}
      control={<Select ariaLabel="Device access" width={200} value={scope} disabled={!enabled || action.busy}
        options={[{ value: "full", label: "Full access" }, { value: "read-only", label: "Read-only access" }]}
        onChange={(value) => { request.current++; setPair(undefined); setScope(value); }} />} />
    <Setting id="relay-pair-remember" title="Let this device reconnect without a new code"
      sub={remember ? "After Relay restarts, the device can sign itself back in for 30 days since it was last used, with the same access. It appears under Remembered devices, where you can forget it. Off by default." : "Each device needs a fresh pairing code after Relay restarts."}
      control={<Toggle label="Remember this device" on={remember} disabled={!enabled || action.busy} onChange={(on) => { request.current++; setPair(undefined); setRemember(on); }} />} />
    <Setting id="relay-pair-link" title="Pairing link" sub={enabled ? "Open the pairing link on the other device to sign in once. It expires in five minutes." : "Start Relay above first. A link can be made while it runs."}
      control={<Button disabled={!enabled || action.busy} onClick={() => void create()}>Create pairing link</Button>} />
    {action.error && <div class="set-row"><ErrorNote error={action.error} /></div>}
    {visible && <div class="set-row" style={{ flexDirection: "column", alignItems: "stretch", gap: "var(--sp-2)" }}>
      {/* The live region says once that the link is ready; the countdown ticks every second beside it, hidden from assistive
          tech so it is not read out each second. A screen reader reads the minute-level `expiresIn` line instead. */}
      <div>
        <span role="status">Pairing link ready. Access: {pair.scope === "full" ? "Full" : "Read-only"}.</span>{" "}
        <span class="muted num" aria-hidden="true">Expires in {formatCountdown(pair.expiresAt, at)}</span>
        <span class="sr-only">Link {expiresIn(pair.expiresAt, at)}.</span>
      </div>
      <PairQr value={pair.url} />
      <div class="hint">Scan with the other device to pair now. If you opened your Mini Relay bookmark there, choose Copy pairing link here and paste it into Pairing code on that device.</div>
      <Code>{pair.url}</Code>
      <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
        <Button icon="copy" disabled={action.busy} onClick={() => void copy("browser")}>Copy pairing link</Button>
        <Button onClick={() => { request.current++; setPair(undefined); }}>Hide link</Button>
      </div>
      <div class="hint">Hiding a link does not revoke it; creating another link or stopping the tunnel does.</div>
      {/* The same link in the two forms only Mini's own clients read, one press away. */}
      <details class="set-disc" data-more="relay-pair-formats">
        <summary>Other link formats</summary>
        <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          <Button icon="copy" disabled={action.busy} onClick={() => void copy("native")}>Copy mini:// link</Button>
          <Button icon="copy" disabled={action.busy} onClick={() => void copy("json")}>Copy JSON bundle</Button>
        </div>
        <div class="hint">Native links and JSON bundles are for compatible Mini clients.</div>
      </details>
    </div>}
  </SettingGroup>;
}
