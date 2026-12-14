import { useEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Field, Icon, Pill, Select, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { useAction } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { Body, Code, ErrorState, Loading, Page } from "../common/ui";
import { Choice, MoreOptions, SectionHead, Setting, SettingGroup } from "../settings/SettingsUi";
import { CONNECTION_KINDS, DNS_OPTIONS, NAMED_UNSUPPORTED, TUNNEL_OPTIONS, accountOptions, relayBody, tunnelGates, type AccountChoice, tunnelReadout, validateRelay, type RelayConfig, type RelayTest, type RelayWarpTest } from "./model";
import { deriveRelayProgress } from "./progressModel";
import { RelayPairing } from "./Pairing";
import { RelayPersistentLink } from "./PersistentLink";
import { RelaySessions } from "./Sessions";
import { RelayDevices } from "./Devices";
import { RelayFollowHostApps } from "./FollowHostApps";
import { openView } from "../../state/store";
import { useRelayStatus } from "./useRelayStatus";

export function RelayPage(props: PageProps) {
  return <Page><Body max={920} gap={20}><RelayPanel {...props} dedicated /></Body></Page>;
}

export function RelayPanel(props: PageProps & { dedicated?: boolean }) {
  const act = useAction();
  const stopAction = useAction();
  const operation = useRef(0);
  const load = useRelayStatus();
  const [draft, setDraft] = useState<Partial<RelayConfig>>({});
  const [token, setToken] = useState("");
  const [diagnostic, setDiagnostic] = useState<RelayTest>();
  const [warpDiagnostic, setWarpDiagnostic] = useState<RelayWarpTest>();
  const [pairEpoch, setPairEpoch] = useState(0);
  const [accounts, setAccounts] = useState<AccountChoice[]>([]);
  const [accountsFailed, setAccountsFailed] = useState(false);
  const direct = (draft.mode ?? load.data?.config.mode) === "direct";
  // Only direct mode needs the list, for the sign-in account picker.
  useEffect(() => {
    if (!direct) return;
    let live = true;
    api.accounts().then((list) => { if (live) { setAccounts(list); setAccountsFailed(false); } }, () => { if (live) { setAccounts([]); setAccountsFailed(true); } });
    return () => { live = false; };
  }, [direct]);

  const data = load.data;
  if (load.unavailable) return <><SectionHead title="Use Mini remotely" sub="Mini Relay lets you reach this Mini from another device, through Cloudflare or your own HTTPS address." /><SettingGroup><div class="set-row muted" style={{ fontSize: "var(--fs-sm)" }}>Manage Mini Relay from the local shell on the host computer. Relay management is unavailable in this session.</div></SettingGroup><RelayFollowHostApps /></>;
  if (!data) return load.error ? <ErrorState title="Mini Relay is unavailable" error={load.error} cause={load.cause} onRetry={load.reload} safe="Paired devices and Relay’s settings were not changed." /> : <Loading />;
  const { status, capabilities } = data;
  const config = { ...data.config, ...draft };
  const active = status.state === "running" || status.state === "starting";
  const dirty = Object.keys(draft).length > 0 || !!token;
  const blocked = act.busy || stopAction.busy || !!load.error;
  const change = (patch: Partial<RelayConfig>) => { setDraft((d) => ({ ...d, ...patch })); setDiagnostic(undefined); };
  const save = async (start: boolean) => {
    const error = validateRelay(config, token, status.tokenConfigured);
    if (error) { act.setError(error); return; }
    await act.run(async () => {
      const id = ++operation.current;
      if (token || Object.keys(draft).some((key) => key !== "autoStart" && key !== "preventSleep")) setPairEpoch((epoch) => epoch + 1);
      try {
        await api.saveRelay(relayBody(config, token));
        setToken(""); setDraft({}); setDiagnostic(undefined);
        // Stop can cancel a pending save/restart; never follow it with a late start.
        if (id !== operation.current) return;
        if (start) await api.startRelay();
        if (id === operation.current) props.toast(start ? "Relay start requested" : "Relay settings saved");
      } catch (error) {
        if (id === operation.current) throw error;
      } finally { await load.reload(); }
    });
  };
  const stop = () => stopAction.run(async () => {
    operation.current++;
    setPairEpoch((epoch) => epoch + 1);
    await api.stopRelay();
    await load.reload();
  });
  const copy = (value: string, message: string) => act.run(async () => { await navigator.clipboard.writeText(value); props.toast(message); });
  const dnsOptions = DNS_OPTIONS.filter((o) => capabilities.dnsProtocols.includes(o.value) || o.value === config.dnsProtocol);
  const tunnelOptions = TUNNEL_OPTIONS.filter((o) => capabilities.tunnelProtocols.includes(o.value) || o.value === config.tunnelProtocol);
  const gates = tunnelGates(config, capabilities);
  const unsupported = !!gates.transport;
  const namedUnavailable = capabilities.namedSupported === false;
  // A saved named setting on a host that cannot run it stays visible, with the reason, so Start is not a dead end.
  const namedGate = namedUnavailable && config.mode === "named" ? NAMED_UNSUPPORTED : null;
  // Mini's defaults: automatic tunnel transport, the system's own DNS.
  const advancedSet = config.tunnelProtocol !== "auto" || config.dnsEnabled || !!config.dnsIpv6 || config.dnsProtocol !== "auto";

  const statusText = status.url && status.state === "running" ? "Remote devices reach this Mini at the public URL below."
    : direct ? "Start Relay to use your own HTTPS address."
    : status.state === "starting" ? "Waiting for Cloudflare to connect and report the public URL…" : "Start a tunnel to make Mini available remotely.";
  return <>
    <SectionHead title="Use Mini remotely" sub="Mini Relay lets you reach this Mini from another device, through Cloudflare or your own HTTPS address."
      right={<Button size="sm" onClick={() => props.navigate(props.dedicated ? "settings" : "relay", props.dedicated ? { section: "relay" } : undefined)}>{props.dedicated ? "Relay settings" : "Open Mini Relay"}</Button>} />
    <SettingGroup id="relay-kind" title="How devices reach this computer" sub="Start Relay to connect devices. Pair with a code or sign in through your own address.">
      <div role="radiogroup" aria-label="Tunnel mode" onKeyDown={(e) => {
        // Arrow keys move between the cards, as in any radio group; the choice is a draft until Save or Start.
        const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
        if (!step || blocked) return;
        e.preventDefault();
        const group = e.currentTarget as HTMLElement;
        const offered = CONNECTION_KINDS.filter((k) => !(k.value === "named" && namedUnavailable));
        const at = offered.findIndex((k) => k.value === config.mode);
        const next = offered[(at + step + offered.length) % offered.length];
        if (!next) return;
        if (next.value !== config.mode) { change({ mode: next.value }); setToken(""); }
        requestAnimationFrame(() => group.querySelector<HTMLElement>(`[data-name="${next.value}"]`)?.focus());
      }} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "var(--sp-25)", padding: "var(--sp-2) 0 var(--sp-3)" }}>
        {CONNECTION_KINDS.map((k) => (
          <Choice name={k.value} selected={config.mode === k.value} title={k.title} sub={k.value === "named" && namedUnavailable ? NAMED_UNSUPPORTED : k.sub} disabled={blocked || (k.value === "named" && namedUnavailable)}
            onClick={() => { if (config.mode !== k.value) { change({ mode: k.value }); setToken(""); } }} />
        ))}
      </div>
      {direct && <div class="set-row" style={{ flexDirection: "column", alignItems: "stretch" }}>
        <Field label="Public address" value={config.publicUrl ?? ""} disabled={blocked} onInput={(publicUrl) => change({ publicUrl })} placeholder="https://mini.example.com" hint="The https address where your own web server or reverse proxy reaches Mini. No tunnel is started." />
        <Select label="Sign-in account" value={config.signInAccount ?? ""} disabled={blocked} options={accountOptions(accounts, config.signInAccount ?? "")}
          onChange={(signInAccount) => change({ signInAccount })} hint={accountsFailed ? "Could not load your connected accounts, so the saved choice is shown as is." : "The account whose password signs people in from the browser."} />
        <div class="hint">Point your reverse proxy at the Mini gateway below.</div>
        <Code>{status.originPort || config.originPort ? `http://127.0.0.1:${status.originPort || config.originPort}` : "Refresh status to get the Mini gateway port."}</Code>
      </div>}
      {config.mode === "named" && <div class="set-row" style={{ flexDirection: "column", alignItems: "stretch" }}>
        <Field label="Public hostname" value={config.publicHostname} disabled={blocked} onInput={(publicHostname) => change({ publicHostname })} placeholder="mini.example.com" hint="Configure this hostname in Cloudflare for the named tunnel." />
        <Field label="Tunnel token" type="password" value={token} disabled={blocked} onInput={setToken} placeholder={status.tokenConfigured ? "Token set — leave blank to keep it" : "Paste your Cloudflare tunnel token"}
          hint="Stored securely on this computer for future starts. Mini never returns the saved token; leave this field blank to keep it. This field clears after saving." />
        <div class="hint">In the Cloudflare dashboard, set this hostname's service to the Mini gateway below. Named tunnel ingress is controlled by Cloudflare.</div>
        <Code>{status.originPort || config.originPort ? `http://127.0.0.1:${status.originPort || config.originPort}` : "Refresh status to get the Mini gateway port."}</Code>
      </div>}
    </SettingGroup>
    <SettingGroup id="relay-connection" title="Connection">
      <Setting id="relay-status" title={direct ? "Relay" : "Tunnel"} sub={statusText}
        control={<div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap", justifyContent: "flex-end" }}>
          <span role="status" aria-live="polite"><Pill dot kind={status.state === "running" ? "ok" : status.state === "error" ? "danger" : "neutral"}>{({ stopped: "Stopped", starting: "Starting…", running: "Running", error: "Error" })[status.state]}</Pill></span>
          {active ? <Button disabled={stopAction.busy} onClick={() => void stop()}>{data.config.mode === "direct" ? "Stop Relay" : "Stop tunnel"}</Button>
            : <Button kind="primary" disabled={blocked || unsupported || !!gates.cloudflared || !!namedGate} onClick={() => void save(true)}>{direct ? "Start Relay" : "Start tunnel"}</Button>}
          <Button icon="refresh" disabled={load.loading || stopAction.busy} onClick={() => void load.reload()}>Refresh status</Button>
        </div>} />
      {(load.error || status.error || !!gates.cloudflared || !!namedGate) && <div class="set-row" style={{ flexDirection: "column", alignItems: "stretch" }}>
        <ErrorNote error={load.error ? `Live status could not refresh: ${load.error}` : undefined} />
        <ErrorNote error={status.error ?? undefined} />
        {gates.cloudflared && <ErrorNote error={gates.cloudflared} />}
        {namedGate && <ErrorNote error={namedGate} />}
      </div>}
      {status.url && status.state === "running" && (
        <Setting id="relay-url" title="Public URL" sub={<><Code>{status.url}</Code><div style={{ marginTop: "var(--sp-1)" }}>{data.config.mode === "direct" ? "Open this address in your browser to sign in or pair a device." : "This is the current tunnel address. For a new browser, use Pair another device. For a bookmark that follows this computer, use Persistent link."}</div></>}
          control={<Button icon="copy" disabled={blocked} onClick={() => void copy(status.url!, "Public URL copied")}>Copy public URL</Button>} />
      )}
      {deriveRelayProgress(status, config, capabilities).visible && <div class="set-row" style={{ display: "block" }}>
        {(() => {
          const prog = deriveRelayProgress(status, config, capabilities);
          if (!prog.visible) return null;
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", padding: "var(--sp-25) var(--sp-3)", borderRadius: "var(--r-lg)", background: "var(--fill)", border: "1px solid var(--hair)" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
                <span style={{ fontWeight: "var(--fw-medium)" }}>{prog.summary}</span>
                <span class="num muted">{prog.percent}%</span>
              </div>
              <div role="progressbar" aria-valuenow={prog.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Relay startup progress" style={{ height: 5, borderRadius: "var(--r-pill)", background: "var(--hair2)", overflow: "hidden" }}>
                <div style={{ width: `${prog.percent}%`, height: "100%", borderRadius: "var(--r-pill)", background: status.state === "error" ? "var(--danger)" : status.state === "running" ? "var(--ok)" : "var(--accent)", transition: "width 240ms ease" }} />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: "var(--sp-15)" }}>
                {prog.steps.map((step) => {
                  const color = step.state === "done" ? "var(--ok)" : step.state === "error" ? "var(--danger)" : step.state === "active" ? "var(--accent)" : "var(--muted)";
                  const icon = step.state === "done" ? "check" : step.state === "error" ? "x" : step.state === "active" ? "refresh" : "dot";
                  return (
                    <div key={step.id} style={{ display: "flex", alignItems: "flex-start", gap: "var(--sp-15)", minWidth: 0 }}>
                      <span style={{ color, marginTop: "var(--sp-05)", flex: "none" }}><Icon name={icon} size={12} /></span>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: "var(--fs-micro)", fontWeight: "var(--fw-semibold)", color: step.state === "pending" ? "var(--muted)" : "var(--ink)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{step.label}</div>
                        <div style={{ fontSize: "var(--fs-micro)", color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{step.detail}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}
      </div>}
      <Setting id="relay-protocol" title="Paired sessions" sub={`${status.sessions ?? 0} paired remote sessions. Stopping the relay revokes all remote sessions.${active ? " Saving connection settings restarts Relay and disconnects remote devices. Startup and keep-awake preferences preserve paired sessions." : ""}`} />
    </SettingGroup>
    <SettingGroup id="relay-startup" title="Startup and availability" sub="Mini asks the system to stay awake only while Relay is active. Closing Mini or stopping Relay releases it.">
      <Setting id="relay-autostart" title="Start Relay when Mini starts"
        control={<Toggle label="Start Relay when Mini starts" on={config.autoStart} disabled={blocked} onChange={(autoStart) => change({ autoStart })} />} />
      <Setting id="relay-awake" title="Keep this computer awake while Relay runs"
        sub={!capabilities.keepAwakeSupported ? "Keeping this computer awake is not supported on this platform." : status.keepAwakeActive ? "Mini is keeping this computer awake while Relay is active." : undefined}
        control={<Toggle label="Keep this computer awake while Relay runs" on={config.preventSleep} disabled={blocked || !capabilities.keepAwakeSupported} onChange={(preventSleep) => change({ preventSleep })} />} />
      {status.keepAwakeError && <div class="set-row"><ErrorNote error={`Could not keep this computer awake: ${status.keepAwakeError}`} /></div>}
    </SettingGroup>
    {/* Simple first: how the tunnel and its DNS are carried is for people who know they need it. Open by itself once one of
        these differs from Mini's default, or the chosen transport is not available here. */}
    {!direct && <MoreOptions groups name="relay-advanced" summary="Advanced connection options · tunnel transport, DNS, connection tests and logs" open={advancedSet || unsupported}>
        <SettingGroup id="relay-tunnel" title="Tunnel" sub="How the tunnel carries traffic. Choose a quick or named tunnel above.">
          {data.config.mode !== "direct" && status.state === "running" && <Setting id="relay-tunnel-details" title="Tunnel details" sub={<span data-testid="relay-tunnel-readout">{tunnelReadout(data.config, status).map((r) => `${r.label}: ${r.value}`).join(" · ")}</span>} />}
          <Setting id="relay-transport" title="Tunnel transport" sub="QUIC and HTTP/2 are tunnel transports. The DNS transport is set separately below."
            control={<Select ariaLabel="Tunnel transport" width={200} value={config.tunnelProtocol} options={tunnelOptions} disabled={blocked} onChange={(tunnelProtocol) => change({ tunnelProtocol })} />} />
        </SettingGroup>
        <SettingGroup id="relay-dns" title="Cloudflare DNS" sub="Only Mini uses this setting. Your system DNS settings and other apps are untouched. Some cloudflared diagnostics may still use system DNS; this is not a VPN or WARP traffic-routing service.">
          <Setting id="relay-dns-on" title="Use Cloudflare DNS in Mini" sub="Cloudflare 1.1.1.1 resolves the tunnel's edge and provisioning."
            control={<Toggle label="Use Cloudflare DNS in Mini" on={config.dnsEnabled} disabled={blocked} onChange={(dnsEnabled) => change({ dnsEnabled })} />} />
          <Setting id="relay-dns-v6" title="Use Cloudflare IPv6 resolvers"
            control={<Toggle label="Use Cloudflare IPv6 resolvers" on={config.dnsIpv6 ?? false} disabled={blocked || !config.dnsEnabled} onChange={(dnsIpv6) => change({ dnsIpv6 })} />} />
          <Setting id="relay-dns-transport" title="DNS transport" sub="Automatic tries HTTP/3, HTTP/2, UDP, then TCP. Its fallback can use unencrypted DNS; choose HTTP/3 or DNS over HTTPS to require encryption."
            control={<Select ariaLabel="DNS transport" width={200} value={config.dnsProtocol} options={dnsOptions} disabled={blocked || !config.dnsEnabled} onChange={(dnsProtocol) => change({ dnsProtocol })} />} />
        </SettingGroup>
        <SettingGroup id="relay-diagnostics" title="Diagnostics" sub="Test the saved DNS configuration without changing system DNS.">
          <Setting id="relay-test" title="DNS" sub={dirty ? "Save your changes before testing." : "Resolve the tunnel's address with the saved settings."}
            control={<Button disabled={blocked || dirty} onClick={() => void act.run(async () => { setDiagnostic(undefined); setDiagnostic(await api.testRelay()); })}>Test connection</Button>} />
          {diagnostic && <div class="set-row" style={{ display: "block" }}>
  {diagnostic && <div role="status" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
        <div><Pill kind={diagnostic.ok ? "ok" : "danger"}>{diagnostic.ok ? "DNS test passed" : "DNS test failed"}</Pill></div>
        <div>{diagnostic.protocol} · {diagnostic.elapsedMs} ms</div>
        {!!diagnostic.addresses.length && <Code>{diagnostic.addresses.join("\n")}</Code>}
        <ErrorNote error={diagnostic.error} />
      </div>}
          </div>}
          <Setting id="relay-warp" title="WARP endpoint" sub="Native connectivity probe only. This does not enable WARP or route cloudflared. Tests 162.159.197.3:443 (engage.cloudflareclient.com)."
            control={<Button disabled={blocked} onClick={() => void act.run(async () => { setWarpDiagnostic(undefined); setWarpDiagnostic(await api.testRelayWarp()); })}>Test WARP endpoint</Button>} />
          {warpDiagnostic && <div class="set-row" style={{ display: "block" }}>
  {warpDiagnostic && <div role="status" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
        <div>{warpDiagnostic.endpoint} · {warpDiagnostic.serverName}</div>
        {warpDiagnostic.attempts.map((attempt) => <div key={attempt.protocol}>
          <Pill kind={attempt.transportReachable ? "ok" : "danger"}>{attempt.protocol.toUpperCase()}: {attempt.transportReachable ? "Transport reachable" : "Connection failed"}</Pill>
          <span> · {attempt.elapsedMs} ms{attempt.httpStatus !== null ? ` · HTTP ${attempt.httpStatus}` : ""}</span>
          <ErrorNote error={attempt.error ?? undefined} />
        </div>)}
        <div class="hint">Endpoint connectivity only; no authenticated WARP tunnel and no cloudflared routing.</div>
      </div>}
          </div>}
          <div class="set-row" style={{ display: "block" }}>
            <details><summary>Recent tunnel logs</summary><Code>{status.logs.join("\n") || "No tunnel logs yet."}</Code></details>
          </div>
        </SettingGroup>
    </MoreOptions>}
    {unsupported && <ErrorNote error="The selected transport is unavailable on this host. Choose a supported transport before saving or starting." />}
    <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: "var(--sp-25)" }}>
      {dirty && <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>You have unsaved changes.</span>}
      <Button kind={dirty ? "primary" : undefined} disabled={blocked || !dirty || unsupported} onClick={() => void save(false)}>Save settings</Button>
    </div>
    <ErrorNote error={act.error} />
    <ErrorNote error={stopAction.error} />
    <RelayPairing key={`${status.state}:${status.url}:${pairEpoch}:${!!load.error}`} enabled={!blocked && status.state === "running" && !!status.url} toast={props.toast} />
    {(status.state === "running" || (status.sessions ?? 0) > 0) && !load.error && <RelaySessions count={status.sessions ?? 0} onRevoke={load.reload} />}
    <RelayDevices sessions={status.sessions ?? 0} />
    {data.config.mode !== "direct" && <RelayPersistentLink relayRunning={status.state === "running"} disabled={blocked} toast={props.toast} />}
    <SettingGroup id="relay-open" title="Open Mini" sub="Open your full desktop workspace or a focused control deck.">
      <Setting id="relay-full" title="Full Mini" sub="Your whole workspace, as it is on this computer." control={<Button onClick={() => props.navigate("library")}>Open Full Mini</Button>} />
      <Setting id="relay-remote" title="Remote Control" sub="A focused deck of controls for another device." control={<Button onClick={() => openView({ appId: "dev.mini.remote", viewId: "main" })}>Remote Control</Button>} />
    </SettingGroup>
  </>;
}
