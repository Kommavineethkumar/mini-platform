import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Field, Icon, Pill, ProgressLine, Select, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { useAction } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { Body, Code, ErrorState, Loading, Page } from "../common/ui";
import { Choice, ChoiceGroup, MoreOptions, SectionHead, Setting, SettingGroup } from "../settings/SettingsUi";
import { CONNECTION_KINDS, DNS_OPTIONS, NAMED_UNSUPPORTED, QUICK_TUNNEL_LIMIT, TUNNEL_OPTIONS, accountOptions, needsFirst, pairedSessionsText, relayBody, restartsRelay, tunnelGates, type AccountChoice, tunnelReadout, validateRelay, type RelayConfig, type RelayTest, type RelayWarpTest } from "./model";
import { deriveRelayProgress, type CheckpointState } from "./progressModel";
import "../settings/settingsPages.css";
import { RelayPairing } from "./Pairing";
import { RelayPersistentLink } from "./PersistentLink";
import { RelaySessions } from "./Sessions";
import { RelayDevices } from "./Devices";
import { RelayFollowHostApps } from "./FollowHostApps";
import { openView } from "../../state/store";
import { useRelayStatus } from "./useRelayStatus";

const QUICK_KIND = CONNECTION_KINDS.find((k) => k.value === "quick");

/** A startup step's state in words, for a screen reader: on screen only its icon and colour say it. */
const STEP_STATE: Record<CheckpointState, string> = { done: "Done", error: "Failed", active: "In progress", pending: "Not started" };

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
  // The two ways that need a server or a Cloudflare account wait behind one button, unless one of them is the one in use.
  const [otherWays, setOtherWays] = useState(false);
  const kindGroup = useRef<HTMLDivElement>(null);
  const showOtherWays = useRef(false);
  // The button goes once pressed: the keyboard moves on to the chosen card.
  useLayoutEffect(() => {
    if (!otherWays || !showOtherWays.current) return;
    showOtherWays.current = false;
    kindGroup.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
  }, [otherWays]);
  const direct = (draft.mode ?? load.data?.config.mode) === "direct";
  // Only direct mode needs the list, for the sign-in account picker.
  useEffect(() => {
    if (!direct) return;
    let live = true;
    api.accounts().then((list) => { if (live) { setAccounts(list); setAccountsFailed(false); } }, () => { if (live) { setAccounts([]); setAccountsFailed(true); } });
    return () => { live = false; };
  }, [direct]);

  const data = load.data;
  if (load.unavailable) return <><SectionHead title="Use Mini remotely" sub="Open this Mini from your phone or another computer." /><SettingGroup><div class="set-row muted" style={{ fontSize: "var(--fs-sm)" }}>Remote access can only be changed on the computer Mini runs on, not from this device.</div></SettingGroup><RelayFollowHostApps /></>;
  if (!data) return <><SectionHead title="Use Mini remotely" sub="Open this Mini from your phone or another computer." />{load.error ? <ErrorState title="Mini cannot read remote access" error={load.error} cause={load.cause} onRetry={load.reload} safe="Your devices and settings were not changed." /> : <Loading />}</>;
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
      if (restartsRelay(draft, token)) setPairEpoch((epoch) => epoch + 1);
      try {
        await api.saveRelay(relayBody(config, token));
        setToken(""); setDraft({}); setDiagnostic(undefined);
        // Stop can cancel a pending save/restart; never follow it with a late start.
        if (id !== operation.current) return;
        if (start) await api.startRelay();
        if (id === operation.current) props.toast(start ? "Turning on remote access…" : "Remote access settings saved");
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
  // What is missing is said first, over everything else. A saved choice this computer cannot run is one of those, so Turn on is no dead end.
  const needs = active ? [] : needsFirst(config, capabilities, !!token.trim() || status.tokenConfigured);
  const cannotRun = unsupported || !!gates.cloudflared || (namedUnavailable && config.mode === "named");
  // Mini's defaults: HTTP/2 (what the host starts with) or automatic tunnel transport, the system's own DNS.
  const advancedSet = config.tunnelProtocol === "quic" || config.dnsEnabled || !!config.dnsIpv6 || config.dnsProtocol !== "auto";

  const prog = deriveRelayProgress(status, config, capabilities);
  const statusText = status.state === "running" ? "Other devices can open this Mini."
    : status.state === "starting" ? "Getting an address…"
    : needs.length ? "Finish the steps below first." : "Nobody can reach this Mini from outside. Turn it on to connect a device.";
  const on = status.state === "running";
  // Nothing can connect while it is off, so the ways in and what is connected wait until there is something to show.
  const devicesNow = (status.sessions ?? 0) > 0 && <Setting id="relay-protocol" title="Devices now" sub={pairedSessionsText(status.sessions ?? 0)} />;
  const pairing = <RelayPairing key={`${status.state}:${status.url}:${pairEpoch}:${!!load.error}`} enabled={!blocked && on && !!status.url} sessions={status.sessions ?? 0} toast={props.toast} />;
  return <>
    <SectionHead title="Use Mini remotely" sub="Open this Mini from your phone or another computer."
      right={<Button size="sm" onClick={() => props.navigate(props.dedicated ? "settings" : "relay", props.dedicated ? { section: "relay" } : undefined)}>{props.dedicated ? "Show in Settings" : "Open on its own page"}</Button>} />
    <SettingGroup id="relay-connection">
      <Setting id="relay-status" title="Remote access" sub={statusText}
        control={<div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap", justifyContent: "flex-end" }}>
          <span role="status" aria-live="polite"><Pill dot kind={status.state === "running" ? "ok" : status.state === "error" ? "danger" : "neutral"}>{({ stopped: "Off", starting: "Starting…", running: "On", error: "Not working" })[status.state]}</Pill></span>
          {active ? <Button disabled={stopAction.busy} onClick={() => void stop()}>Turn off</Button>
            : <Button kind="primary" disabled={blocked || cannotRun} onClick={() => void save(true)}>Turn on remote access</Button>}
          {(load.error || cannotRun) && <Button icon="refresh" disabled={load.loading || stopAction.busy} onClick={() => void load.reload()}>Check again</Button>}
        </div>} />
      {needs.length > 0 && <div class="set-row" data-testid="relay-needs" style={{ display: "block" }}>
        <div class="tx"><div class="ti">Do this first</div>
          <ol class="relay-needs">{needs.map((n) => <li key={n}>{n}</li>)}</ol>
        </div>
      </div>}
      {(load.error || status.error || stopAction.error || (act.error && !dirty)) && <div class="set-row" style={{ flexDirection: "column", alignItems: "stretch" }}>
        <ErrorNote error={load.error ? `Mini cannot read what remote access is doing now. ${load.error}` : undefined} />
        <ErrorNote error={status.error ?? undefined} />
        <ErrorNote error={stopAction.error} />
        {/* With something unsaved, it is said in the bar at the bottom, which stays in sight. */}
        {!dirty && <ErrorNote error={act.error} />}
      </div>}
      {/* The steps are for while it starts, or to see where it stopped; once it is on, the line above says so. */}
      {prog.visible && status.state !== "running" && <div class="set-row" style={{ display: "block" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", padding: "var(--sp-25) var(--sp-3)", borderRadius: "var(--r-lg)", background: "var(--fill)", border: "1px solid var(--hair)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
            <span style={{ fontWeight: "var(--fw-medium)" }}>{prog.summary}</span>
            <span class="num muted">{prog.percent}%</span>
          </div>
          {/* The kit's progress line: its fill follows Reduce Motion, which a hand-made width transition did not. */}
          <ProgressLine value={prog.percent / 100} label="Turning on remote access"
            color={status.state === "error" ? "var(--danger)" : "var(--accent)"} />
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(calc(112px * var(--text-scale)), 1fr))", gap: "var(--sp-15)" }}>
            {prog.steps.map((step) => {
              const color = step.state === "done" ? "var(--ok)" : step.state === "error" ? "var(--danger)" : step.state === "active" ? "var(--accent)" : "var(--muted)";
              const icon = step.state === "done" ? "check" : step.state === "error" ? "x" : step.state === "active" ? "refresh" : "clock";
              return (
                <div key={step.id} style={{ display: "flex", alignItems: "flex-start", gap: "var(--sp-15)", minWidth: 0 }}>
                  <span aria-hidden="true" style={{ color, marginTop: "var(--sp-05)", flex: "none" }}><Icon name={icon} size={12} /></span>
                  <div style={{ minWidth: 0 }}>
                    {/* The icon and its colour show the step's state to the eye; these words say it to a screen reader. */}
                    <div style={{ fontSize: "var(--fs-meta)", fontWeight: "var(--fw-semibold)", color: step.state === "pending" ? "var(--muted)" : "var(--ink)", overflowWrap: "anywhere" }}><span class="sr-only">{STEP_STATE[step.state]}: </span>{step.label}</div>
                    <div style={{ fontSize: "var(--fs-micro)", color: "var(--muted)", overflowWrap: "anywhere" }}>{step.detail}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>}
    </SettingGroup>
    {/* On: letting a device in is what comes next, so it is straight after Turn off; how it is reached is set up by then. */}
    {on && <>
      {pairing}
      <SettingGroup id="relay-address">
        {status.url && (
          <Setting id="relay-url" title="Address" sub={<><Code>{status.url}</Code><div style={{ marginTop: "var(--sp-1)" }}>{data.config.mode === "direct" ? "Open it in a browser on the other device to sign in or connect." : "To let a new device in, use Connect another device above. For a bookmark that keeps working, use Persistent link."}</div></>}
            control={<Button icon="copy" disabled={blocked} onClick={() => void copy(status.url!, "Address copied")}>Copy address</Button>} />
        )}
        {devicesNow}
      </SettingGroup>
    </>}
    <SettingGroup id="relay-kind" title="How devices reach this computer">
      {config.mode === "quick" && !otherWays && QUICK_KIND && (
        <Setting title={QUICK_KIND.title} sub={QUICK_KIND.sub}
          control={<Button kind="ghost" expanded={false} disabled={blocked} onClick={() => { showOtherWays.current = true; setOtherWays(true); }}>Other ways to connect</Button>} />
      )}
      {/* Arrow keys choose between the cards, as in any radio group, skipping one the host cannot run; the choice is a
          draft until Save or Start, so moving through them costs nothing. */}
      {(config.mode !== "quick" || otherWays) && <div ref={kindGroup}><ChoiceGroup label="How devices reach this computer" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))", gap: "var(--sp-25)", padding: "var(--sp-2) 0 var(--sp-3)" }}>
        {CONNECTION_KINDS.map((k) => (
          <Choice name={k.value} selected={config.mode === k.value} title={k.title} sub={k.value === "named" && namedUnavailable ? NAMED_UNSUPPORTED : k.sub} disabled={blocked || (k.value === "named" && namedUnavailable)}
            onClick={() => { setOtherWays(true); if (config.mode !== k.value) { change({ mode: k.value }); setToken(""); } }} />
        ))}
      </ChoiceGroup></div>}
      {config.mode === "quick" && <p class="relay-kind-note">{QUICK_TUNNEL_LIMIT}</p>}
      {direct && <div class="set-row" style={{ flexDirection: "column", alignItems: "stretch" }}>
        <Field label="Address" value={config.publicUrl ?? ""} disabled={blocked} onInput={(publicUrl) => change({ publicUrl })} placeholder="https://mini.example.com" hint="The https address of your server, which passes visits on to Mini." />
        <Select label="Sign-in account" value={config.signInAccount ?? ""} disabled={blocked} options={accountOptions(accounts, config.signInAccount ?? "")}
          onChange={(signInAccount) => change({ signInAccount })} hint={accountsFailed ? "Could not load your connected accounts, so the saved choice is shown as is." : "The account whose password signs people in from the browser."} />
        <div class="hint">Have your server pass visits on to this address on this computer:</div>
        <Code>{status.originPort || config.originPort ? `http://127.0.0.1:${status.originPort || config.originPort}` : "Shown once Mini knows it."}</Code>
      </div>}
      {config.mode === "named" && <div class="set-row" style={{ flexDirection: "column", alignItems: "stretch" }}>
        <Field label="Public hostname" value={config.publicHostname} disabled={blocked} onInput={(publicHostname) => change({ publicHostname })} placeholder="mini.example.com" hint="The name you set up for the tunnel in Cloudflare." />
        <Field label="Tunnel token" type="password" value={token} disabled={blocked} onInput={setToken} placeholder={status.tokenConfigured ? "Saved. Leave empty to keep it" : "Paste your Cloudflare tunnel token"}
          hint="Stored securely on this computer. Mini never shows it again; leave this empty to keep the saved one." />
        <div class="hint">In Cloudflare, set the service of this hostname to this address:</div>
        <Code>{status.originPort || config.originPort ? `http://127.0.0.1:${status.originPort || config.originPort}` : "Shown once Mini knows it."}</Code>
      </div>}
    </SettingGroup>
    {(status.sessions ?? 0) > 0 && !load.error && <RelaySessions count={status.sessions ?? 0} onRevoke={load.reload} />}
    <RelayDevices sessions={status.sessions ?? 0} />
    <SettingGroup id="relay-startup" title="When Mini runs">
      <Setting id="relay-autostart" title="Turn on remote access when Mini starts"
        control={<Toggle label="Turn on remote access when Mini starts" on={config.autoStart} disabled={blocked} onChange={(autoStart) => change({ autoStart })} />} />
      <Setting id="relay-awake" title="Keep this computer awake while remote access is on"
        sub={!capabilities.keepAwakeSupported ? "Mini cannot keep this kind of computer awake." : status.keepAwakeActive ? "Mini is keeping this computer awake now." : "A computer that sleeps cannot be reached."}
        control={<Toggle label="Keep this computer awake while remote access is on" on={config.preventSleep} disabled={blocked || !capabilities.keepAwakeSupported} onChange={(preventSleep) => change({ preventSleep })} />} />
      {status.keepAwakeError && <div class="set-row"><ErrorNote error={`Could not keep this computer awake: ${status.keepAwakeError}`} /></div>}
    </SettingGroup>
    {data.config.mode !== "direct" && <RelayPersistentLink relayRunning={status.state === "running"} disabled={blocked} toast={props.toast} />}
    {/* Simple first: how the connection and its DNS are carried is for people who know they need it, so the exact words are here. Open
        by itself once one of these differs from Mini's default, or the chosen one is not available here. */}
    <MoreOptions groups name="relay-advanced" summary={direct ? "More options · what to open" : "More options · what to open, how the connection is made, connection tests"} open={!direct && (advancedSet || unsupported)}>
        <SettingGroup id="relay-open" title="Open Mini" sub="What another device can show.">
          <Setting id="relay-full" title="Full Mini" sub="Your whole workspace, as it is on this computer." control={<Button onClick={() => props.navigate("library")}>Open full Mini</Button>} />
          <Setting id="relay-remote" title="Remote Control" sub="Large buttons for controlling this computer from a phone." control={<Button onClick={() => openView({ appId: "dev.mini.remote", viewId: "main" })}>Remote Control</Button>} />
        </SettingGroup>
      {!direct && <>
        <SettingGroup id="relay-tunnel" title="Connection to Cloudflare" sub="Automatic is right for almost everyone.">
          {data.config.mode !== "direct" && status.state === "running" && <Setting id="relay-tunnel-details" title="Tunnel details" sub={<span data-testid="relay-tunnel-readout">{tunnelReadout(data.config, status).map((r) => `${r.label}: ${r.value}`).join(" · ")}</span>} />}
          <Setting id="relay-transport" title="Tunnel transport" sub="How Mini talks to Cloudflare. Some networks only let HTTP/2 through."
            control={<Select ariaLabel="Tunnel transport" width={200} value={config.tunnelProtocol} options={tunnelOptions} disabled={blocked} onChange={(tunnelProtocol) => change({ tunnelProtocol })} />} />
        </SettingGroup>
        <SettingGroup id="relay-dns" title="Finding addresses (DNS)" sub="Only Mini uses this. Your system DNS settings and other apps are untouched. It is not a VPN.">
          <Setting id="relay-dns-on" title="Use Cloudflare DNS in Mini" sub="Mini asks Cloudflare (1.1.1.1), not your network, where to connect."
            help="Some of the connection program's own checks may still use your system DNS."
            control={<Toggle label="Use Cloudflare DNS in Mini" on={config.dnsEnabled} disabled={blocked} onChange={(dnsEnabled) => change({ dnsEnabled })} />} />
          <Setting id="relay-dns-v6" title="Use Cloudflare IPv6 resolvers"
            control={<Toggle label="Use Cloudflare IPv6 resolvers" on={config.dnsIpv6 ?? false} disabled={blocked || !config.dnsEnabled} onChange={(dnsIpv6) => change({ dnsIpv6 })} />} />
          <Setting id="relay-dns-transport" title="DNS transport" sub="Automatic tries HTTP/3, HTTP/2, UDP, then TCP. Its fallback can use unencrypted DNS; choose HTTP/3 or DNS over HTTPS to require encryption."
            control={<Select ariaLabel="DNS transport" width={200} value={config.dnsProtocol} options={dnsOptions} disabled={blocked || !config.dnsEnabled} onChange={(dnsProtocol) => change({ dnsProtocol })} />} />
        </SettingGroup>
        <SettingGroup id="relay-diagnostics" title="Connection tests">
          <Setting id="relay-test" title="Test DNS" sub={dirty ? "Save your changes before testing." : "Looks up Cloudflare's address with the saved settings."}
            control={<Button disabled={blocked || dirty} onClick={() => void act.run(async () => { setDiagnostic(undefined); setDiagnostic(await api.testRelay()); })}>Test connection</Button>} />
          {diagnostic && <div class="set-row" style={{ display: "block" }}>
  {diagnostic && <div role="status" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
        <div><Pill kind={diagnostic.ok ? "ok" : "danger"}>{diagnostic.ok ? "DNS test passed" : "DNS test failed"}</Pill></div>
        <div>{diagnostic.protocol} · {diagnostic.elapsedMs} ms</div>
        {!!diagnostic.addresses.length && <Code>{diagnostic.addresses.join("\n")}</Code>}
        <ErrorNote error={diagnostic.error} />
      </div>}
          </div>}
          <Setting id="relay-warp" title="WARP endpoint" sub="Only checks that this computer can reach it (162.159.197.3:443, engage.cloudflareclient.com). It does not turn WARP on."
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
            <details><summary>Recent connection logs</summary><Code>{status.logs.join("\n") || "No logs yet."}</Code></details>
          </div>
        </SettingGroup>
      </>}
    </MoreOptions>
    {/* Only while there is something to save; it then stays in sight at the bottom of the pane, however long the page is. */}
    {dirty && <div class="relay-save">
      <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>You have unsaved changes.{active && restartsRelay(draft, token) ? " Saving restarts remote access and signs connected devices out." : ""}</span>
      <Button kind="primary" disabled={blocked || unsupported} onClick={() => void save(false)}>Save settings</Button>
      <ErrorNote error={act.error} />
    </div>}
  </>;
}
