import { useEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Section, Select, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { useAction, useNow } from "../common/hooks";
import { Code } from "../common/ui";
import { nativePairUrl, pairBundle, type RelayPair, type RelayScope } from "./model";
import { PairQr } from "./PairQr";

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
  const visible = enabled && pair && pair.expiresAt > Math.max(now, Date.now());
  return <Section title="Pair another device" sub="Choose the access this device will receive. Share pairing details only with a device you trust.">
    <Select label="Device access" value={scope} disabled={!enabled || action.busy}
      options={[{ value: "full", label: "Full access" }, { value: "read-only", label: "Read-only access" }]}
      onChange={(value) => { request.current++; setPair(undefined); setScope(value); }} />
    <div class="hint">{scope === "full" ? "This pairing link grants full user access to this Mini." : "Read-only access allows viewing supported data, but cannot change settings or run actions."}</div>
    <label style={{ display: "flex", gap: "var(--sp-25)", alignItems: "center" }}>
      <Toggle label="Remember this device" on={remember} disabled={!enabled || action.busy} onChange={(on) => { request.current++; setPair(undefined); setRemember(on); }} />Let this device reconnect without a new code
    </label>
    <div class="hint">{remember ? "After Relay restarts, the device can sign itself back in for 30 days since it was last used, with the same access. It appears under Remembered devices, where you can forget it. Off by default." : "Each device needs a fresh pairing code after Relay restarts."}</div>
    <div class="hint">Open the pairing link on the other device to sign in once. It expires in five minutes.</div>
    <div><Button disabled={!enabled || action.busy} onClick={() => void create()}>Create pairing link</Button></div>
    <ErrorNote error={action.error} />
    {visible && <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
      <div role="status">Pairing link expires in {Math.ceil((pair.expiresAt - Math.max(now, Date.now())) / 1000)} seconds. Access: {pair.scope === "full" ? "Full" : "Read-only"}.</div>
      <PairQr value={pair.url} />
      <div class="hint">Scan with the other device to pair now. If you opened your Mini Relay bookmark there, choose Copy pairing link here and paste it into Pairing code on that device.</div>
      <Code>{pair.url}</Code>
      <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
        <Button icon="copy" disabled={action.busy} onClick={() => void copy("browser")}>Copy pairing link</Button>
        <Button icon="copy" disabled={action.busy} onClick={() => void copy("native")}>Copy mini:// link</Button>
        <Button icon="copy" disabled={action.busy} onClick={() => void copy("json")}>Copy JSON bundle</Button>
        <Button onClick={() => { request.current++; setPair(undefined); }}>Hide link</Button>
      </div>
      <div class="hint">Native links and JSON bundles are for compatible Mini clients. Hiding a link does not revoke it; creating another link or stopping the tunnel does.</div>
    </div>}
  </Section>;
}
