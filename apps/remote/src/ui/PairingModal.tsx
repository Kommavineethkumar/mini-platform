// Connect a phone through a connected or custom portal, or a direct link, then show
// the QR code, link and code, rotate or stop sharing, and revoke paired phones.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, ConnectionPill, Icon, Pill, Spinner, encodeQr, qrPath, useFocusScope } from "@mini/kit";
import type { PairingStatus, StartPairingRequest } from "../protocol";
import { fmtCountdown, friendlyError } from "../model";
import { phoneEnds, untilWords } from "../phones";
import type { PhoneItem } from "../tophone";
import { agoWithin, useNow } from "./bits";
import type { RemoteCtl } from "./state";

export function QrCodeSvg({ text, size = 200 }: { text: string; size?: number }) {
  const qr = useMemo(() => {
    try {
      const code = encodeQr(text);
      const border = 4;
      return { version: code.version, dim: code.size + border * 2, path: qrPath(code, border) };
    } catch {
      return null;
    }
  }, [text]);
  if (!qr) return <p class="muted">This link is too long for a QR code. Copy it instead.</p>;
  return (
    <svg class="qr" width={size} height={size} viewBox={`0 0 ${qr.dim} ${qr.dim}`} shape-rendering="crispEdges" role="img" aria-label="QR code to connect a phone" data-version={qr.version}>
      <rect width={qr.dim} height={qr.dim} fill="#fff" />
      <path d={qr.path} fill="#000" />
    </svg>
  );
}

function PairExpiry({ expiresAt }: { expiresAt: number }) {
  const now = useNow(true, 1000);
  const left = expiresAt - now;
  return (
    <span class={`muted${left < 60_000 ? " soon" : ""}`}>
      {left > 0 ? `Expires in ${fmtCountdown(left)}` : "This code has expired. Choose Get a new code for a new one."}
    </span>
  );
}

function isPhoneUrl(value: string): boolean {
  // Require an explicit authority. URL alone repairs inputs such as https:///portal.
  if (!/^https?:\/\/[^/?#\\]/i.test(value) || /[\s\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/\.$/, "");
    if (url.username || url.password || url.port === "0") return false;
    // URL canonicalizes IP literals, including the last 32 bits of IPv4-mapped IPv6.
    if (host.startsWith("[")) {
      return host !== "[::]" && host !== "[::1]" && host !== "[::ffff:0:0]"
        && !/^\[::ffff:7f[0-9a-f]{2}:/.test(host);
    }
    if (host === "localhost" || host.endsWith(".localhost") || host === "0.0.0.0" || /^127\.\d+\.\d+\.\d+$/.test(host)) return false;
    return host.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
  } catch { return false; }
}

function isPortalUrl(value: string): boolean {
  // The mobile page loads its assets and API from the portal origin.
  return isPhoneUrl(value) && !/[?#]/.test(value) && new URL(value).pathname === "/";
}

/** How long a phone may stay paired, in minutes and in words. */
const STAYS = [[30, "30 minutes"], [240, "4 hours"], [720, "12 hours"], [1440, "24 hours"]] as const;

const BAD_ADDRESS = "Enter the HTTPS portal base URL, such as https://mini.example.com, without a path.";

/** `waiting`: what is kept for the phone (Send to my phone), newest first. It goes to the phone paired here. */
export function PairingModal({ ctl, onClose, waiting }: { ctl: RemoteCtl; onClose: () => void; waiting?: readonly Pick<PhoneItem, "title" | "seen">[] }) {
  const api = ctl.source.pairing;
  const p = ctl.pairing;
  const [busy, setBusy] = useState<string | null>(null);
  const changingPairing = useRef(false);
  const activeDialog = useRef(true);
  const close = () => { activeDialog.current = false; onClose(); };
  const [error, setError] = useState<string | null>(null);
  const [portal, setPortal] = useState<string>("");
  const [scope,setScope] = useState<NonNullable<StartPairingRequest["scope"]>>("full");
  const [duration,setDuration] = useState(240);
  const [selectedApps,setSelectedApps] = useState<string[]>([]);
  const [custom, setCustom] = useState("");
  const [copied, setCopied] = useState(false);
  /** What a press here or a phone did, for a screen reader: said in a line that is there from the start. */
  const [said, setSaid] = useState("");
  // "More options" folds the duration and the other-network (relay) choices away.
  const [moreOpen, setMoreOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Focus goes to the first choice, stays in the dialog, and goes back to the button that opened it; Escape closes.
  useFocusScope(ref, { onEscape: close, trap: true, first: ".modal-body select, .modal-body input, .modal-body button" });
  useLayoutEffect(() => {
    activeDialog.current = true;
    // While open and visible, pick up phones as they connect (the host may also push them with remote.state).
    const fetchStatus = () => { void api?.status().catch(() => null); };
    let poll: ReturnType<typeof setInterval> | null = null;
    const start = () => { if (!poll) poll = setInterval(fetchStatus, 4000); };
    const stop = () => { if (poll) { clearInterval(poll); poll = null; } };
    const onVis = () => {
      if (document.hidden) stop();
      else { fetchStatus(); start(); }
    };
    if (!document.hidden) { fetchStatus(); start(); }
    document.addEventListener("visibilitychange", onVis);
    return () => {
      activeDialog.current = false;
      document.removeEventListener("visibilitychange", onVis);
      stop();
    };
  }, []);
  // Starting or stopping sharing swaps the whole body: focus goes on to what came, not out of the dialog.
  const sharing = !!p?.active;
  // The phone that connected while this was open: say so, and that nothing more is needed here.
  const known = useRef<Set<string> | null>(null);
  if (!known.current && p) known.current = new Set(p.devices.map((d) => d.id));
  const joined = p?.devices.find((d) => !known.current?.has(d.id)) ?? null;
  useLayoutEffect(() => {
    const now = document.activeElement;
    if ((!now || now === document.body) && document.hasFocus()) ref.current?.querySelector<HTMLElement>(".pair-live input, .pair-start select")?.focus({ preventScroll: true });
  }, [sharing]);
  const kept = waiting?.[0] ? { what: `“${waiting[0].title}”${waiting.length > 1 ? ` and ${waiting.length - 1} more` : ""}`, many: waiting.length > 1, seen: waiting.every((x) => x.seen) } : null;
  // A phone paired for approvals or for some apps is never handed what the person sent (../tophone.ts `reachOf`).
  const shows = (s: string | undefined) => s !== "approvals_only" && s !== "selected_apps";
  const portals = p?.availablePortals.filter(x => (x.status === "online" || x.status === "connected") && isPortalUrl(x.url)) ?? [];
  const selectedPortal = portals.find(x => x.url === portal) ?? portals[0];
  // Open the fold by itself (never close it) once it holds something in use: a connected portal, a changed duration
  // or a typed portal address. A layout effect, so it never paints closed first.
  const moreInUse = portals.length > 0 || duration !== 240 || custom.trim() !== "";
  useLayoutEffect(() => { if (moreInUse) setMoreOpen(true); }, [moreInUse]);

  const endOf = (d: PairingStatus["devices"][number]) => { const at = p ? phoneEnds(d, p) : null; return at === null ? "" : ` · connected until ${untilWords(at, Date.now())}`; };

  const joinedSaid = joined ? `${joined.name} is connected.${kept && shows(p?.scope) ? ` ${kept.what} ${kept.many ? "are" : "is"} ${kept.seen ? "on it now" : `on ${kept.many ? "their" : "its"} way to it`}.` : " You can close this and use Mini from your phone."}` : "";
  useEffect(() => { if (joinedSaid) setSaid(joinedSaid); }, [joinedSaid]);

  async function act(label: string, fn: () => Promise<PairingStatus>, done?: (now: PairingStatus) => string) {
    if (!activeDialog.current || changingPairing.current) return;
    changingPairing.current = true; setBusy(label); setError(null); setSaid("");
    try { const now = await fn(); if (done && activeDialog.current) setSaid(done(now)); } catch (e) { if (activeDialog.current) setError(friendlyError(e)); }
    finally { changingPairing.current = false; if (activeDialog.current) setBusy(null); }
  }
  const start = (req: StartPairingRequest, label: string) => act(label, () => api!.start({ ttlMinutes: 10, scope, deviceTtlMinutes:duration, selectedApps, ...req }));

  const candidate = p?.pairingUrl ?? (p?.mode === "direct" ? p.directPairingUrl : null);
  const link = candidate && isPhoneUrl(candidate) ? candidate : null;
  const copy = async () => {
    if (!link) return;
    try { await navigator.clipboard.writeText(link); setCopied(true); setSaid("Link copied."); setTimeout(() => { setCopied(false); setSaid((now) => (now === "Link copied." ? "" : now)); }, 1600); }
    catch { setError("Could not copy. Select the link and copy it yourself."); }
  };

  return (
    <div class="modal-wrap">
      <div class="scrim" aria-hidden="true" onClick={close} />
      <div ref={ref} class="modal pairing" role="dialog" aria-modal="true" aria-label="Connect a phone">
        <header class="modal-head">
          <Icon name="qr" size={16} />
          <div><strong>Connect a phone</strong><span class="muted">See and control Mini from your phone, and send things to it.</span></div>
          <button type="button" class="tb-btn icon" aria-label="Close" title="Close" onClick={close}><Icon name="x" size={14} /></button>
        </header>
        <p class="sr-only" role="status">{said}</p>
        <div class="modal-body">
          {!api && <p class="muted">This Mini cannot connect a phone yet.</p>}
          {error && <p id="pair-error" class="field-err" role="alert">{error}</p>}
          {joined ? (
            <div class="pair-joined">
              <span class="pair-joined-ic"><Icon name="check" size={16} /></span>
              <span class="pair-joined-text">{joinedSaid}</span>
              <Button size="sm" kind="primary" onClick={close}>Done</Button>
            </div>
          ) : kept && api && !p?.devices.length ? (
            <p class="muted pair-waiting">{shows(p?.active ? p.scope : scope)
              ? `${kept.what} ${kept.many ? "are" : "is"} kept here and ${kept.many ? "go" : "goes"} to the phone you connect now.`
              : `${kept.what} ${kept.many ? "stay" : "stays"} here: a phone with this access does not show what you send to it. Choose Full access or Read only for that.`}</p>
          ) : null}

          {api && p?.active ? (
            <div class="pair-live">
              {link && <div class="qr-box"><QrCodeSvg text={link} /></div>}
              <div class="pair-info">
                <span class="pair-conn">
                  {p.mode === "relay"
                    ? <ConnectionPill state={p.relayConnected ? "live" : p.relayError ? "offline" : "reconnecting"} label="Relay" />
                    : <Pill>Same network</Pill>}
                  <span class="muted">{p.mode === "relay" ? (p.relayConnected ? "Works from anywhere" : p.relayError ? friendlyError(p.relayError) : "Connecting to the relay") : "For a phone on the same Wi-Fi or network as this computer"}</span>
                </span>
                {/* Selected on a press, not on focus: the dialog gives this field focus, and words selected bring Mini's menu over the code. */}
                {link ? <label class="field">
                  <span class="field-label">Link for the phone</span>
                  <span class="copy-row">
                    <input type="text" readOnly value={link} aria-label="Link for the phone" onClick={(e) => e.currentTarget.select()} />
                    <Button size="sm" icon={copied ? "check" : "copy"} onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</Button>
                  </span>
                </label> : <p class="field-err" role="alert">No link for the phone is available. Stop sharing and try again with a LAN address or a portal your phone can reach.</p>}
                {p.pairCode && (
                  <div class="pair-code" aria-label="Code for the phone">
                    <span class="field-label">Code</span>
                    <span class="code num">{p.pairCode}</span>
                    {p.pairExpiresAt && <PairExpiry expiresAt={p.pairExpiresAt} />}
                  </div>
                )}
                <div class="row-btns">
                  <Button size="sm" icon="refresh" onClick={() => void act("rotate", () => api.rotate(), (now) => (now.pairCode ? `The new code is ${now.pairCode}.` : "There is a new code."))} disabled={!!busy}>{busy === "rotate" ? "Getting a new code…" : "Get a new code"}</Button>
                  <Button size="sm" kind="danger" icon="stop" onClick={() => void act("stop", () => api.stop(), () => "Sharing has stopped.")} disabled={!!busy}>{busy === "stop" ? "Stopping…" : "Stop sharing"}</Button>
                </div>
              </div>
            </div>
          ) : api ? (
            <div class="pair-start">
              <label class="field">What this phone may do<select aria-label="What this phone may do" value={scope} onChange={e=>{const v=e.currentTarget.value;if(v==="full"||v==="read_only"||v==="approvals_only"||v==="selected_apps")setScope(v);}}><option value="full">Full access</option><option value="read_only">Read only</option><option value="approvals_only">Approvals only</option><option value="selected_apps">Selected apps</option></select></label>
              {scope==="selected_apps"&&<fieldset><legend>Apps this device may control</legend>{ctl.snapshot.apps.map(app=><Checkbox key={app.id} checked={selectedApps.includes(app.id)} onChange={on=>setSelectedApps(ids=>on?[...ids,app.id]:ids.filter(id=>id!==app.id))} label={app.name}/>)}</fieldset>}
              <h3>On the same network</h3>
              <p class="muted">Your phone and this Mini on the same Wi-Fi or network. It stays connected for {STAYS.find(([m]) => m === duration)?.[1]}, or until you stop sharing.</p>
              <Button kind="primary" size="sm" icon="link" onClick={() => void start({ mode: "direct" }, "direct")} disabled={!!busy}>{busy === "direct" ? "Starting…" : "Connect on this network"}</Button>
              <details class="set-disc pair-more" open={moreOpen} onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}>
                <summary>More options</summary>
                <div class="pair-more-body">
                  <label class="field">Stays connected for<select aria-label="Stays connected for" value={duration} onChange={e=>setDuration(Number(e.currentTarget.value))}>{STAYS.map(([m, words]) => <option key={m} value={m}>{words}</option>)}</select></label>
                  <h3>From another network</h3>
                  <p class="muted">Choose a connected portal or enter its HTTPS address. Both devices need to be able to reach it.</p>
                  {selectedPortal && (
                    <div class="copy-row">
                      <select aria-label="Relay portal" value={selectedPortal.url} onChange={(e) => setPortal(e.currentTarget.value)}>
                        {portals.map((x) => <option key={x.id} value={x.url}>{new URL(x.url).host}</option>)}
                      </select>
                      <Button size="sm" onClick={() => void start({ mode: "relay", relayUrl: selectedPortal.url }, "portal")} disabled={!!busy}>Connect through this portal</Button>
                    </div>
                  )}
                  <form class="copy-row" noValidate onSubmit={(e) => {
                    e.preventDefault();
                    const u = custom.trim();
                    if (!isPortalUrl(u) || new URL(u).protocol !== "https:") { setError(BAD_ADDRESS); return; }
                    void start({ mode: "relay", relayUrl: u }, "custom");
                  }}>
                    <input type="url" aria-label="Custom relay URL" placeholder="https://relay.example.com" value={custom} aria-invalid={error === BAD_ADDRESS || undefined} aria-describedby={error === BAD_ADDRESS ? "pair-error" : undefined}
                      onInput={(e) => { setCustom(e.currentTarget.value); if (error === BAD_ADDRESS) setError(null); }} />
                    <Button size="sm" type="submit" disabled={!!busy || !custom.trim()}>Connect through this address</Button>
                  </form>
                </div>
              </details>
              {busy && <Spinner />}
            </div>
          ) : null}

          {/* Before a code is showing and with no phone paired there is nothing to list. */}
          {api && (p?.active || !!p?.devices.length) && (
            <section class="devices" aria-label="Connected mobile devices">
              <h3>Connected phones</h3>
              {p?.devices.length ? (
                <ul>
                  {p.devices.map((d) => (
                    <li key={d.id} class="dev-row">
                      <Icon name="mobile" size={14} />
                      <span class="dev-text"><strong>{d.name}</strong><span class="muted">{d.via === "relay" ? "Another network" : "Same network"} · seen {agoWithin(d.lastSeenAt)}{endOf(d)}</span></span>
                      <Button size="sm" kind="danger" label={`Disconnect ${d.name}`} onClick={() => void act(`revoke:${d.id}`, () => api.revoke(d.id), () => `${d.name} is no longer connected.`)} disabled={!!busy}>Disconnect</Button>
                    </li>
                  ))}
                </ul>
              ) : <p class="muted">No phone has connected yet. Scan the code or open the link on your phone.</p>}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
