import { useEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Select, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { expiresIn, formatCountdown } from "../common/format";
import { useAction, useNow } from "../common/hooks";
import { Code } from "../common/ui";
import { nativePairUrl, pairBundle, type RelayPair, type RelayScope, type RelaySession } from "./model";
import { PairQr } from "./PairQr";
import { MoreOptions, Setting, SettingGroup, focusSetting } from "../settings/SettingsUi";

/** How long the card says who just came in. */
const JOINED_MS = 60_000;

export function RelayPairing({ enabled, sessions = 0, toast }: { enabled: boolean; /** How many devices are connected. */ sessions?: number; toast: (message: string) => void }) {
  const action = useAction();
  const [scope, setScope] = useState<RelayScope>("full");
  const [remember, setRemember] = useState(false);
  const [pair, setPair] = useState<RelayPair>();
  const request = useRef(0);
  const now = useNow(1000, !!pair);
  // A device came in while a link was out: the link is used up, so the card says who it was instead.
  const [joined, setJoined] = useState<Pick<RelaySession, "label" | "scope">>();
  const before = useRef(sessions);
  useEffect(() => {
    const more = sessions > before.current;
    before.current = sessions;
    if (!more || !pair) return;
    const id = ++request.current;
    void api.relaySessions().then((r) => r.sessions, () => []).then((list) => {
      if (id !== request.current) return;
      const last = list.reduce<RelaySession | undefined>((a, b) => (a && a.createdAt >= b.createdAt ? a : b), undefined);
      setPair(undefined);
      setJoined({ label: last?.label ?? "", scope: last?.scope ?? pair.scope });
    });
  }, [sessions, pair]);
  useEffect(() => {
    if (!joined) return;
    const timer = setTimeout(() => setJoined(undefined), JOINED_MS);
    return () => clearTimeout(timer);
  }, [joined]);
  useEffect(() => () => { request.current++; }, []);
  useEffect(() => {
    if (!pair) return;
    const timer = setTimeout(() => setPair(undefined), Math.max(0, pair.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [pair]);
  const create = () => action.run(async () => {
    const id = ++request.current;
    setPair(undefined); setJoined(undefined);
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
  return <SettingGroup id="relay-pair" title="Connect another device" sub="Make a link and open it on the other device. Share it only with a device you trust.">
    {/* The link first: making it is what the card is for. What the device may do is said here, and changed under the line below. */}
    <Setting id="relay-pair-link" title="Pairing link"
      sub={!enabled ? "Turn on remote access first." : visible ? "Scan the code, or open the link, on the other device." : `Works once, for five minutes. ${scope === "full" ? "The device can do everything you can do in this Mini." : "The device can look, but not change settings or run actions."}`}
      control={<Button kind={enabled && !visible && !joined ? "primary" : undefined} disabled={!enabled || action.busy} onClick={() => void create()}>{visible ? "Create a new link" : joined ? "Connect another device" : "Create pairing link"}</Button>} />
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
      <div class="hint">If you opened your persistent link there, copy this link and paste it into Pairing code on that device.</div>
      <Code>{pair.url}</Code>
      <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
        <Button icon="copy" disabled={action.busy} onClick={() => void copy("browser")}>Copy pairing link</Button>
        <Button onClick={() => { request.current++; setPair(undefined); }}>Hide link</Button>
      </div>
      <div class="hint">Hiding a link does not revoke it; making another link or turning remote access off does.</div>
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
    {/* Always here, so a screen reader hears it when it fills. */}
    <div role="status">{joined && <Setting id="relay-pair-joined" title={`${joined.label || "Your device"} is connected`}
      sub={joined.scope === "full" ? "It can do everything you can do in this Mini." : "It can look, but not change settings or run actions."}
      control={<Button onClick={() => focusSetting("relay-sessions", document, { focus: true })}>See connected devices</Button>} />}</div>
    <MoreOptions name="relay-pair-options" summary="More options · what the device can do, reconnecting" open={scope !== "full" || remember}>
      <Setting id="relay-pair-scope" title="Device access"
        sub={scope === "full" ? "The device can do everything you can do in this Mini." : "The device can look, but not change settings or run actions."}
        control={<Select ariaLabel="Device access" width={200} value={scope} disabled={!enabled || action.busy}
          options={[{ value: "full", label: "Full access" }, { value: "read-only", label: "Read-only access" }]}
          onChange={(value) => { request.current++; setPair(undefined); setScope(value); }} />} />
      <Setting id="relay-pair-remember" title="Let this device reconnect without a new code"
        sub={remember ? "The device can come back for 30 days after it was last used. You can forget it under Remembered devices." : "The device needs a new link each time remote access is turned on."}
        control={<Toggle label="Remember this device" on={remember} disabled={!enabled || action.busy} onChange={(on) => { request.current++; setPair(undefined); setRemember(on); }} />} />
    </MoreOptions>
  </SettingGroup>;
}
