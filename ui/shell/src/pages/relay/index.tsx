import { useEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Field, Icon, Pill, Section, Segmented, Select, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { useAction } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { Body, Code, ErrorState, Loading, Page } from "../common/ui";
import { SectionHead } from "../settings/SettingsUi";
import { DNS_OPTIONS, TUNNEL_OPTIONS, relayBody, validateRelay, type RelayConfig, type RelayTest, type RelayWarpTest } from "./model";
import { deriveRelayProgress } from "./progressModel";
import { RelayPairing } from "./Pairing";
import { RelayPersistentLink } from "./PersistentLink";
import { RelaySessions } from "./Sessions";
import { RelayDevices } from "./Devices";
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
  const [accounts, setAccounts] = useState<{ id: string; portalUrl?: string; user?: { email?: string } }[]>([]);
  const direct = (draft.mode ?? load.data?.config.mode) === "direct";
  // Only direct mode needs the list, for the sign-in account picker.
  useEffect(() => {
    if (!direct) return;
    let live = true;
    api.accounts().then((list) => { if (live) setAccounts(list); }, () => { if (live) setAccounts([]); });
    return () => { live = false; };
  }, [direct]);

  const data = load.data;
  if (load.unavailable) return <Section title="Mini Relay"><div class="muted">Manage Mini Relay from the local shell on the host computer. Relay management is unavailable in this session.</div></Section>;
  if (!data) return load.error ? <ErrorState title="Mini Relay is unavailable" error={load.error} onRetry={load.reload} /> : <Loading />;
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
  const unsupported = (config.dnsEnabled && !capabilities.dnsProtocols.includes(config.dnsProtocol)) || !capabilities.tunnelProtocols.includes(config.tunnelProtocol);

  return <>
    <SectionHead title="Mini Relay" sub="Reach this Mini from another device through a Cloudflare Tunnel."
      right={<Button size="sm" onClick={() => props.navigate(props.dedicated ? "settings" : "relay", props.dedicated ? { section: "relay" } : undefined)}>{props.dedicated ? "Relay settings" : "Open Mini Relay"}</Button>} />
    <Section title="Choose your connection" sub="Open your full desktop workspace or a focused control deck."><div style={{display:"flex",gap:12,flexWrap:"wrap"}}><Button onClick={() => props.navigate("library")}>Open Full Mini</Button><Button kind="primary" onClick={() => openView({appId:"dev.mini.remote",viewId:"main"})}>Remote Control</Button></div></Section>
    <Section title="Connection" right={<span role="status" aria-live="polite"><Pill dot kind={status.state === "running" ? "ok" : status.state === "error" ? "danger" : "neutral"}>{({ stopped: "Stopped", starting: "Starting…", running: "Running", error: "Error" })[status.state]}</Pill></span>}>
      <ErrorNote error={load.error ? `Live status could not refresh: ${load.error}` : undefined} />
      <ErrorNote error={status.error ?? undefined} />
      {!capabilities.cloudflaredAvailable && <ErrorNote error={capabilities.reason || "cloudflared is not available. Install Cloudflare Tunnel on this computer, then refresh."} />}
      {status.url && status.state === "running" ? <>
        <div class="lbl">Public URL</div><Code>{status.url}</Code>
        <div class="hint">This is the current tunnel address. For a new browser, use Pair another device. For a bookmark that follows this computer, use Persistent link.</div>
        <div><Button icon="copy" disabled={blocked} onClick={() => void copy(status.url!, "Public URL copied")}>Copy public URL</Button></div>
      </> : <div class="muted">{status.state === "starting" ? "Waiting for Cloudflare to connect and report the public URL…" : "Start a tunnel to make Mini available remotely."}</div>}
      {(() => {
        const prog = deriveRelayProgress(status, config, capabilities);
        if (!prog.visible) return null;
        return (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "10px 12px", borderRadius: 10, background: "var(--fill)", border: "1px solid var(--hair)" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: "var(--fs-sm)" }}>
              <span style={{ fontWeight: 500 }}>{prog.summary}</span>
              <span class="num muted">{prog.percent}%</span>
            </div>
            <div role="progressbar" aria-valuenow={prog.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Relay startup progress" style={{ height: 5, borderRadius: 999, background: "var(--hair2)", overflow: "hidden" }}>
              <div style={{ width: `${prog.percent}%`, height: "100%", borderRadius: 999, background: status.state === "error" ? "var(--danger)" : status.state === "running" ? "var(--ok)" : "var(--accent)", transition: "width 240ms ease" }} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 6 }}>
              {prog.steps.map((step) => {
                const color = step.state === "done" ? "var(--ok)" : step.state === "error" ? "var(--danger)" : step.state === "active" ? "var(--accent)" : "var(--muted)";
                const icon = step.state === "done" ? "check" : step.state === "error" ? "x" : step.state === "active" ? "refresh" : "dot";
                return (
                  <div key={step.id} style={{ display: "flex", alignItems: "flex-start", gap: 6, minWidth: 0 }}>
                    <span style={{ color, marginTop: 2, flex: "none" }}><Icon name={icon} size={12} /></span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: "var(--fs-xs)", fontWeight: 600, color: step.state === "pending" ? "var(--muted)" : "var(--ink)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{step.label}</div>
                      <div style={{ fontSize: "var(--fs-xs)", color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{step.detail}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {active ? <Button disabled={stopAction.busy} onClick={() => void stop()}>Stop tunnel</Button>
            : <Button kind="primary" disabled={blocked || unsupported || !capabilities.cloudflaredAvailable} onClick={() => void save(true)}>Start tunnel</Button>}
          <Button icon="refresh" disabled={load.loading || stopAction.busy} onClick={() => void load.reload()}>Refresh status</Button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>Protocol</span>
          <Segmented
            label="Tunnel protocol"
            value={config.tunnelProtocol}
            items={tunnelOptions.map((o) => ({ value: o.value, label: o.label }))}
            onChange={(tunnelProtocol) => change({ tunnelProtocol })}
          />
        </div>
      </div>
      {active && <div class="hint">Saving connection settings restarts the tunnel and disconnects remote devices. Startup and keep-awake preferences preserve paired sessions.</div>}
      <div class="hint">{status.sessions ?? 0} paired remote sessions. Stopping the relay revokes all remote sessions.</div>
    </Section>
    <ErrorNote error={act.error} />
    <ErrorNote error={stopAction.error} />
    <details><summary style={{cursor:"pointer",padding:"12px 0"}}>Advanced connection settings · DNS, WARP and tunnel token</summary>
    <Section title="Tunnel" sub="Quick tunnels use a temporary address. Named tunnels use your Cloudflare hostname.">
      <Select label="Tunnel mode" value={config.mode} disabled={blocked} options={[{ value: "quick", label: "Quick tunnel" }, { value: "named", label: "Named tunnel" }, { value: "direct", label: "Your own address" }]}
        onChange={(mode) => { change({ mode }); setToken(""); }} />
      {config.mode === "quick" ? <div class="hint">Quick tunnels do not support Server-Sent Events (SSE), so live streaming features may not work. A named tunnel provides a fixed hostname and supports SSE.</div> : config.mode === "direct" ? <>
        <Field label="Public address" value={config.publicUrl ?? ""} disabled={blocked} onInput={(publicUrl) => change({ publicUrl })} placeholder="https://mini.example.com" hint="The https address where your own web server or reverse proxy reaches Mini. No tunnel is started." />
        <Select label="Sign-in account" value={config.signInAccount ?? ""} disabled={blocked} options={[{ value: "", label: "The only connected account" }, ...accounts.map((a) => ({ value: a.id, label: a.user?.email ?? a.portalUrl ?? a.id }))]}
          onChange={(signInAccount) => change({ signInAccount })} hint="The account whose password signs people in from the browser." />
        <div class="hint">Point your reverse proxy at the Mini gateway below.</div>
        <Code>{status.originPort || config.originPort ? `http://127.0.0.1:${status.originPort || config.originPort}` : "Refresh status to get the Mini gateway port."}</Code>
      </> : <>
        <Field label="Public hostname" value={config.publicHostname} disabled={blocked} onInput={(publicHostname) => change({ publicHostname })} placeholder="mini.example.com" hint="Configure this hostname in your Cloudflare tunnel." />
        <Field label="Tunnel token" type="password" value={token} disabled={blocked} onInput={setToken} placeholder={status.tokenConfigured ? "Token set — leave blank to keep it" : "Paste your Cloudflare tunnel token"}
          hint="Stored securely on this computer for future starts. Mini never returns the saved token; leave this field blank to keep it. This field clears after saving." />
        <div class="hint">In the Cloudflare dashboard, set this hostname's service to the Mini gateway below. Named tunnel ingress is controlled by Cloudflare.</div>
        <Code>{status.originPort || config.originPort ? `http://127.0.0.1:${status.originPort || config.originPort}` : "Refresh status to get the Mini gateway port."}</Code>
      </>}
      {config.mode !== "direct" && <Select label="Tunnel transport" value={config.tunnelProtocol} options={tunnelOptions} disabled={blocked} onChange={(tunnelProtocol) => change({ tunnelProtocol })}
        hint="QUIC and HTTP/2 are tunnel transports. The DNS transport is configured separately below." />}
    </Section>
    <Section title="Startup and availability">
      <label style={{ display: "flex", gap: 10, alignItems: "center" }}><Toggle label="Start Relay when Mini starts" on={config.autoStart} disabled={blocked} onChange={(autoStart) => change({ autoStart })} />Start Relay when Mini starts</label>
      <label style={{ display: "flex", gap: 10, alignItems: "center" }}><Toggle label="Keep this computer awake while Relay runs" on={config.preventSleep} disabled={blocked || !capabilities.keepAwakeSupported} onChange={(preventSleep) => change({ preventSleep })} />Keep this computer awake while Relay runs</label>
      {!capabilities.keepAwakeSupported && <div class="hint">Keeping this computer awake is not supported on this platform.</div>}
      {status.keepAwakeActive && <div role="status" class="hint">Mini is keeping this computer awake while Relay is active.</div>}
      <ErrorNote error={status.keepAwakeError ? `Could not keep this computer awake: ${status.keepAwakeError}` : undefined} />
      <div class="hint">Mini requests a temporary sleep inhibitor only while Relay is active. Closing Mini or stopping Relay releases it.</div>
    </Section>
    <Section title="Cloudflare DNS" sub="Use Cloudflare 1.1.1.1 for tunnel edge resolution and provisioning.">
      <Toggle label="Use Cloudflare DNS in Mini" on={config.dnsEnabled} disabled={blocked} onChange={(dnsEnabled) => change({ dnsEnabled })} />
      <Toggle label="Use Cloudflare IPv6 resolvers" on={config.dnsIpv6 ?? false} disabled={blocked || !config.dnsEnabled} onChange={(dnsIpv6) => change({ dnsIpv6 })} />
      <Select label="DNS transport" value={config.dnsProtocol} options={dnsOptions} disabled={blocked || !config.dnsEnabled} onChange={(dnsProtocol) => change({ dnsProtocol })}
        hint="Automatic tries HTTP/3, HTTP/2, UDP, then TCP. Its fallback can use unencrypted DNS; choose HTTP/3 or DNS over HTTPS to require encryption." />
      <div class="hint">Only Mini uses this setting. Your system DNS settings and other apps are untouched.</div>
      <div class="hint">Some ancillary cloudflared diagnostics may still use system DNS. This is not a VPN or WARP traffic-routing service.</div>
      {unsupported && <ErrorNote error="The selected transport is unavailable on this host. Choose a supported transport before saving or starting." />}
      <div><Button disabled={blocked || !dirty || unsupported} onClick={() => void save(false)}>Save settings</Button></div>
    </Section>
    <Section title="Diagnostics" sub="Test the saved DNS configuration without changing system DNS.">
      <div><Button disabled={blocked || dirty} onClick={() => void act.run(async () => { setDiagnostic(undefined); setDiagnostic(await api.testRelay()); })}>Test connection</Button></div>
      {dirty && <div class="hint">Save your changes before testing.</div>}
      {diagnostic && <div role="status" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div><Pill kind={diagnostic.ok ? "ok" : "danger"}>{diagnostic.ok ? "DNS test passed" : "DNS test failed"}</Pill></div>
        <div>{diagnostic.protocol} · {diagnostic.elapsedMs} ms</div>
        {!!diagnostic.addresses.length && <Code>{diagnostic.addresses.join("\n")}</Code>}
        <ErrorNote error={diagnostic.error} />
      </div>}
      <div><Button disabled={blocked} onClick={() => void act.run(async () => { setWarpDiagnostic(undefined); setWarpDiagnostic(await api.testRelayWarp()); })}>Test WARP endpoint</Button></div>
      <div class="hint">Native connectivity probe only. This does not enable WARP or route cloudflared. Tests 162.159.197.3:443 (engage.cloudflareclient.com).</div>
      {warpDiagnostic && <div role="status" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div>{warpDiagnostic.endpoint} · {warpDiagnostic.serverName}</div>
        {warpDiagnostic.attempts.map((attempt) => <div key={attempt.protocol}>
          <Pill kind={attempt.transportReachable ? "ok" : "danger"}>{attempt.protocol.toUpperCase()}: {attempt.transportReachable ? "Transport reachable" : "Connection failed"}</Pill>
          <span> · {attempt.elapsedMs} ms{attempt.httpStatus !== null ? ` · HTTP ${attempt.httpStatus}` : ""}</span>
          <ErrorNote error={attempt.error ?? undefined} />
        </div>)}
        <div class="hint">Endpoint connectivity only; no authenticated WARP tunnel and no cloudflared routing.</div>
      </div>}
      <details><summary>Recent tunnel logs</summary><Code>{status.logs.join("\n") || "No tunnel logs yet."}</Code></details>
    </Section>
    </details>
    <RelayPersistentLink relayRunning={status.state === "running"} disabled={blocked} toast={props.toast} />
    <RelayPairing key={`${status.state}:${status.url}:${pairEpoch}:${!!load.error}`} enabled={!blocked && status.state === "running" && !!status.url} toast={props.toast} />
    {(status.state === "running" || (status.sessions ?? 0) > 0) && !load.error && <RelaySessions count={status.sessions ?? 0} onRevoke={load.reload} />}
    <RelayDevices sessions={status.sessions ?? 0} />
  </>;
}
