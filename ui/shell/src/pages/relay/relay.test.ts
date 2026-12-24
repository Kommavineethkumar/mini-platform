// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, bootstrap, HostError } from "../../api/client";
import { RelayPanel } from "./index";
import { accountOptions, needsFirst, relayBody, restartsRelay, tunnelGates, validateRelay, type RelaySession, type RelaySnapshot } from "./model";
import { deriveRelayProgress } from "./progressModel";
import { searchSettings } from "../settings/search";
import { confirmDlg, eventTaps } from "../../state/store";
import { must } from "../../testSupport";

const snapshot = (): RelaySnapshot => ({
  config: { mode: "quick", autoStart: false, preventSleep: false, publicHostname: "", dnsEnabled: true, dnsProtocol: "auto", tunnelProtocol: "auto", originPort: 17411 },
  status: { state: "stopped", url: null, error: null, logs: [], tokenConfigured: false, keepAwakeActive: false, keepAwakeError: null },
  capabilities: { cloudflaredAvailable: true, keepAwakeSupported: true, dnsProtocols: ["auto", "udp", "tcp", "doh", "http3"], tunnelProtocols: ["auto", "quic", "http2"] },
});
let root: HTMLDivElement;
let current: RelaySnapshot;
let sessions: RelaySession[];
const toast = vi.fn();
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const mount = async () => { await act(() => render(h(RelayPanel, { navigate: vi.fn(), openApp: vi.fn(), toast }), root)); await settle(); };
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label)!;
const field = (label: string) => (root.querySelector(`[aria-label="${label}"]`) ?? document.getElementById([...root.querySelectorAll("label")].find((l) => l.textContent === label)!.htmlFor)) as HTMLInputElement;
const input = async (label: string, value: string) => { await act(() => { const el = field(label); el.value = value; el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true })); }); await settle(); };
const click = async (label: string) => { await act(() => button(label).click()); await settle(); };
/** Accepts the open confirmation, as its default button would. */
const confirm = async () => { await act(async () => { await confirmDlg.value?.run(); confirmDlg.value = null; }); await settle(); };
/** The connection cards (SYN-01): a radio group named "How devices reach this computer". */
const kinds = () => [...root.querySelectorAll<HTMLButtonElement>('[role="radiogroup"][aria-label="How devices reach this computer"] [role="radio"]')];
/** The cards for a server or a Cloudflare address wait behind one button while the temporary address is in use. */
const otherWays = async () => { if (button("Other ways to connect")) await click("Other ways to connect"); };
const pickKind = async (mode: RelaySnapshot["config"]["mode"]) => { await otherWays(); await act(() => kinds().find((b) => b.dataset.name === mode)?.click()); await settle(); };

beforeEach(() => {
  current = snapshot(); sessions = []; toast.mockReset();
  root = document.createElement("div"); document.body.appendChild(root);
  vi.spyOn(api, "accounts").mockResolvedValue([]);
  vi.spyOn(api, "relay").mockImplementation(async () => structuredClone(current));
  vi.spyOn(api, "saveRelay").mockImplementation(async (config) => {
    const { tunnelToken, ...saved } = config;
    current.config = saved;
    if (tunnelToken) current.status.tokenConfigured = true;
    return {};
  });
  vi.spyOn(api, "relayDevices").mockResolvedValue({ devices: [] });
  vi.spyOn(api, "relayLink").mockResolvedValue({ enabled: false, link: null, state: "off", error: null });
  vi.spyOn(api, "relaySessions").mockImplementation(async () => ({ sessions: structuredClone(sessions) }));
  vi.spyOn(api, "revokeRelaySession").mockImplementation(async (id) => { sessions = sessions.filter((s) => s.id !== id); current.status.sessions = sessions.length; return { revoked: true }; });
  vi.spyOn(api, "startRelay").mockImplementation(async () => { current.status.state = "starting"; return {}; });
  vi.spyOn(api, "stopRelay").mockImplementation(async () => { current.status.state = "stopped"; current.status.url = null; return {}; });
});
afterEach(() => { render(null, root); root.remove(); confirmDlg.value = null; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Mini Relay controls", () => {
  it("shows a tunnel readout from the saved settings while the tunnel runs (SYN-05)", async () => {
    current.config.tunnelProtocol = "quic";
    current.status = { ...current.status, state: "running", url: "https://mini.example.com", supportsSse: false, originPort: 17411 };
    await mount();
    const readout = root.querySelector('[data-testid="relay-tunnel-readout"]')?.textContent ?? "";
    expect(readout).toContain("Kind: Quick tunnel");
    expect(readout).toContain("Transport: QUIC");
    expect(readout).toContain("Live streaming: Not on quick tunnels");
    expect(readout).toContain("Gateway: 127.0.0.1:17411");
    // A draft transport is not what the tunnel runs with: the readout keeps the saved one.
    await input("Tunnel transport", "http2");
    expect(root.querySelector('[data-testid="relay-tunnel-readout"]')?.textContent).toContain("Transport: QUIC");
  });

  it("has no tunnel readout while the tunnel is stopped", async () => {
    await mount();
    expect(root.querySelector('[data-testid="relay-tunnel-readout"]')).toBeNull();
  });

  it("finds the new rows from Settings search", () => {
    for (const q of ["Follow host apps", "Remembered devices", "Tunnel details", "Named tunnel", "Quick tunnel"]) expect(searchSettings([{ value: "relay", label: "Mini Relay", icon: "link" }], q)[0]?.value).toBe("relay");
  });

  it("saves before starting and lets a starting tunnel be stopped", async () => {
    await mount(); await click("Turn on remote access");
    expect(api.saveRelay).toHaveBeenCalledWith(current.config);
    expect(vi.mocked(api.saveRelay).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.startRelay).mock.invocationCallOrder[0]!);
    expect(root.textContent).toContain("Starting…");
    expect(kinds().every((b) => !b.disabled)).toBe(true);
    await click("Turn off");
    expect(api.stopRelay).toHaveBeenCalledOnce();
    expect(root.textContent).toContain("Remote accessNobody can reach this Mini from outside. Turn it on to connect a device.Off");
  });
  it.each(["start", "restart"])("can poll and stop a slow %s before its request settles", async (mode) => {
    let resolve!: (value: unknown) => void;
    let reject!: (error: Error) => void;
    const pending = new Promise((ok, fail) => { resolve = ok; reject = fail; });
    if (mode === "restart") {
      current.status.state = "running";
      vi.mocked(api.saveRelay).mockImplementation(() => { current.status.state = "starting"; return pending; });
    } else {
      vi.mocked(api.startRelay).mockImplementation(() => { current.status.state = "starting"; return pending; });
    }
    await mount();
    if (mode === "restart") { await input("DNS transport", "tcp"); await click("Save settings"); }
    else await click("Turn on remote access");
    await new Promise((r) => setTimeout(r, 2100)); await settle();
    expect(root.textContent).toContain("Starting…");
    expect(api.relay).toHaveBeenCalledTimes(2);
    expect(button("Turn off").disabled).toBe(false);
    let finishStop!: () => void;
    vi.mocked(api.stopRelay).mockImplementation(() => new Promise((ok) => { finishStop = () => { current.status.state = "stopped"; ok({}); }; }));
    await click("Turn off");
    expect(api.stopRelay).toHaveBeenCalledOnce();
    expect(button("Turn off").disabled).toBe(true);
    await act(() => finishStop()); await settle();
    if (mode === "start") await act(() => reject(new Error("Start cancelled")));
    else await act(() => resolve({}));
    await settle();
    expect(root.textContent).toContain("Remote accessNobody can reach this Mini from outside. Turn it on to connect a device.Off");
    expect(root.textContent).not.toContain("Start cancelled");
    expect(toast).not.toHaveBeenCalledWith("Turning on remote access…");
    expect(api.startRelay).toHaveBeenCalledTimes(mode === "start" ? 1 : 0);
  });
  it("validates named tunnels and never fills or resends an existing token", async () => {
    current.config.mode = "named";
    await mount(); await click("Turn on remote access");
    expect(api.startRelay).not.toHaveBeenCalled();
    expect(root.textContent).toContain("Enter a public hostname");
    await input("Public hostname", "mini.example.com");
    await input("Tunnel token", "secret-tunnel-token");
    expect(field("Tunnel token").type).toBe("password");
    await click("Save settings");
    expect(api.saveRelay).toHaveBeenLastCalledWith(expect.objectContaining({ tunnelToken: "secret-tunnel-token" }));
    expect(field("Tunnel token").value).toBe("");
    expect(root.textContent).toContain("http://127.0.0.1:17411");
    expect(root.textContent).toContain("Stored securely on this computer");
    await click("Turn on remote access");
    expect(api.saveRelay).toHaveBeenLastCalledWith(expect.not.objectContaining({ tunnelToken: expect.anything() }));
  });
  it("keeps drafts through live refreshes and reports remote errors", async () => {
    await mount(); await pickKind("named"); await input("Public hostname", "draft.example.com");
    current.status.error = "Tunnel connection failed";
    await new Promise((r) => setTimeout(r, 2050)); await settle();
    expect(api.relay).toHaveBeenCalledTimes(2);
    expect(field("Public hostname").value).toBe("draft.example.com");
    expect(root.textContent).toContain("Tunnel connection failed");
    render(null, root);
    const count = vi.mocked(api.relay).mock.calls.length;
    await new Promise((r) => setTimeout(r, 2050));
    expect(api.relay).toHaveBeenCalledTimes(count);
  });
  it("reports failed saves without starting or discarding the input", async () => {
    vi.mocked(api.saveRelay).mockRejectedValue(new Error("Cannot save Relay"));
    await mount(); await pickKind("named"); await input("Public hostname", "mini.example.com"); await input("Tunnel token", "keep-me");
    await click("Turn on remote access");
    expect(api.startRelay).not.toHaveBeenCalled();
    expect(root.textContent).toContain("Cannot save Relay");
    expect(field("Tunnel token").value).toBe("keep-me");
  });
  it("shows missing cloudflared and offers only supported DNS transports", async () => {
    current.capabilities.cloudflaredAvailable = false;
    current.capabilities.reason = "Install cloudflared first";
    current.capabilities.dnsProtocols = ["auto", "doh"];
    await mount();
    expect(button("Turn on remote access").disabled).toBe(true);
    expect(root.textContent).toContain("Install cloudflared first");
    expect(button("Check again")).toBeDefined();
    expect([...field("DNS transport").querySelectorAll("option")].map((o) => o.value)).toEqual(["auto", "doh"]);
    expect(root.textContent).toContain("system DNS settings and other apps are untouched");
  });
  it("runs diagnostics on saved settings and shows failure details", async () => {
    const test = vi.spyOn(api, "testRelay").mockResolvedValue({ ok: false, protocol: "http3", addresses: [], elapsedMs: 1200, systemDnsUntouched: true, error: "UDP blocked" });
    await mount(); await click("Test connection");
    expect(test).toHaveBeenCalledOnce();
    expect(root.textContent).toContain("DNS test failed");
    expect(root.textContent).toContain("UDP blocked");
    await input("DNS transport", "tcp");
    expect(button("Test connection").disabled).toBe(true);
    expect(root.textContent).not.toContain("UDP blocked");
  });
  it("copies URLs honestly and hides pairing links when the tunnel stops", async () => {
    current.status = { ...current.status, state: "running", url: "https://mini.example.com" };
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    vi.spyOn(api, "pairRelay").mockResolvedValue({ token: "one-time", url: "https://mini.example.com/#pair=one-time", expiresAt: Date.now() + 300_000, scope: "full" });
    await mount(); await click("Copy address");
    expect(write).toHaveBeenCalledWith("https://mini.example.com");
    expect(toast).toHaveBeenCalledWith("Address copied");
    await click("Create pairing link");
    expect(root.textContent).toContain("everything you can do in this Mini");
    expect(root.textContent).toContain("#pair=one-time");
    write.mockRejectedValue(new Error("Clipboard blocked"));
    await click("Copy pairing link");
    expect(root.textContent).toContain("Clipboard blocked");
    expect(toast).not.toHaveBeenCalledWith("Pairing link copied");
    await click("Turn off");
    expect(root.textContent).not.toContain("#pair=one-time");
  });
  it("says which device came in once a link was used, and offers to see it", async () => {
    current.status = { ...current.status, state: "running", url: "https://mini.example.com", sessions: 1 };
    const old: RelaySession = { id: "s1", label: "Old laptop", scope: "full", createdAt: 1_000, lastSeenAt: 1_000, expiresAt: Date.now() + 1e9 } as RelaySession;
    sessions = [old];
    vi.spyOn(api, "pairRelay").mockResolvedValue({ token: "t", url: "https://mini.example.com/#pair=t", expiresAt: Date.now() + 300_000, scope: "read-only" });
    await mount();
    const joined = () => root.querySelector<HTMLElement>('[data-setting="relay-pair-joined"]');
    expect(joined()).toBeNull(); // a device that was here already is not news
    await click("Create pairing link");
    sessions = [old, { ...old, id: "s2", label: "Sam's phone", scope: "read-only", createdAt: 2_000 }];
    current.status.sessions = 2;
    await vi.waitFor(() => expect(joined()?.textContent).toContain("Sam's phone is connected"), { timeout: 5000 });
    expect(joined()?.closest('[role="status"]')).not.toBeNull();
    expect(joined()?.textContent).toContain("It can look, but not change settings or run actions.");
    expect(root.textContent).not.toContain("#pair=t"); // the link is used up
    await click("See connected devices");
    expect(root.querySelector('[data-setting="relay-sessions"]')?.classList.contains("set-flash")).toBe(true);
    await click("Connect another device");
    expect(joined()).toBeNull();
    expect(root.textContent).toContain("#pair=t");
  });
  it("expires pairing secrets without storing them", async () => {
    current.status = { ...current.status, state: "running", url: "https://mini.example.com" };
    vi.spyOn(api, "pairRelay").mockResolvedValue({ token: "short", url: "https://mini.example.com/#pair=short", expiresAt: Date.now() + 700, scope: "full" });
    const store = vi.spyOn(Storage.prototype, "setItem");
    await mount(); await click("Create pairing link");
    expect(root.textContent).toContain("#pair=short");
    await new Promise((r) => setTimeout(r, 1100)); await settle();
    expect(root.textContent).not.toContain("#pair=short");
    expect(store).not.toHaveBeenCalled();
  });
  it("saves startup and sleep preferences without exposing an existing token", async () => {
    await mount();
    for (const label of ["Turn on remote access when Mini starts", "Keep this computer awake while remote access is on"]) {
      await act(() => (root.querySelector(`[role="switch"][aria-label="${label}"]`) as HTMLButtonElement).click());
    }
    await click("Save settings");
    expect(api.saveRelay).toHaveBeenCalledWith(expect.objectContaining({ autoStart: true, preventSleep: true }));
    expect(api.saveRelay).toHaveBeenCalledWith(expect.not.objectContaining({ tunnelToken: expect.anything() }));
  });
  it("copies all formats with the selected scope, and clears the grant when scope changes", async () => {
    current.status = { ...current.status, state: "running", url: "https://mini.example.com" };
    const grant = { token: "test-+&/#", url: "https://mini.example.com/#pair=test-%2B%26%2F%23", expiresAt: Date.now() + 300_000, scope: "read-only" as const };
    const pair = vi.spyOn(api, "pairRelay").mockResolvedValue(grant);
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const store = vi.spyOn(Storage.prototype, "setItem");
    await mount(); await input("Device access", "read-only"); await click("Create pairing link");
    expect(pair).toHaveBeenCalledWith("read-only");
    expect(root.querySelector('svg[role="img"]')).not.toBeNull();
    await click("Copy pairing link");
    expect(write).toHaveBeenLastCalledWith(grant.url);
    // The two formats for Mini's own clients wait under "Other link formats", one press away.
    const formats = root.querySelector('details[data-more="relay-pair-formats"]') as HTMLDetailsElement;
    expect(formats.querySelector("summary")?.textContent).toBe("Other link formats");
    expect([...formats.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["Copy mini:// link", "Copy JSON bundle"]);
    await click("Copy mini:// link");
    const native = new URL(write.mock.calls.at(-1)![0]);
    expect(native.protocol).toBe("mini:"); expect(native.hostname).toBe("pair");
    expect(Object.fromEntries(native.searchParams)).toEqual({ ...grant, expiresAt: String(grant.expiresAt) });
    await click("Copy JSON bundle");
    expect(JSON.parse(write.mock.calls.at(-1)![0])).toEqual(grant);
    expect(fetcher).not.toHaveBeenCalled(); expect(store).not.toHaveBeenCalled();
    await input("Device access", "full");
    expect(root.textContent).not.toContain(grant.url);
    expect(root.querySelector('svg[role="img"]')).toBeNull();
  });
  it("does not copy an expired grant even before its timer fires", async () => {
    current.status = { ...current.status, state: "running", url: "https://mini.example.com" };
    const expiresAt = Date.now() + 300_000;
    vi.spyOn(api, "pairRelay").mockResolvedValue({ token: "expiry-test", url: "https://mini.example.com/#pair=expiry-test", expiresAt, scope: "full" });
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await mount(); await click("Create pairing link");
    vi.spyOn(Date, "now").mockReturnValue(expiresAt);
    await click("Copy JSON bundle");
    expect(write).not.toHaveBeenCalled();
    expect(root.querySelector('svg[role="img"]')).toBeNull();
  });
  it("clears pairing when settings restart a named tunnel at the same URL", async () => {
    current.status = { ...current.status, state: "running", url: "https://mini.example.com" };
    vi.spyOn(api, "pairRelay").mockResolvedValue({ token: "old", url: "https://mini.example.com/#pair=old", expiresAt: Date.now() + 300_000, scope: "full" });
    await mount(); await click("Create pairing link"); await input("DNS transport", "tcp"); await click("Save settings");
    expect(root.textContent).not.toContain("#pair=old");
    expect(root.querySelector('svg[role="img"]')).toBeNull();
  });
  it("does not revive a late pairing result after the tunnel stops", async () => {
    current.status = { ...current.status, state: "running", url: "https://mini.example.com" };
    let resolve!: (grant: Awaited<ReturnType<typeof api.pairRelay>>) => void;
    vi.spyOn(api, "pairRelay").mockImplementation(() => new Promise((r) => { resolve = r; }));
    await mount(); await click("Create pairing link"); await click("Turn off");
    await act(() => resolve({ token: "late", url: "https://mini.example.com/#pair=late", expiresAt: Date.now() + 300_000, scope: "full" }));
    await settle();
    expect(root.textContent).not.toContain("#pair=late");
    expect(root.querySelector('svg[role="img"]')).toBeNull();
  });
  it("lists device metadata and revokes only the selected session", async () => {
    current.status = { ...current.status, state: "running", url: "https://mini.example.com", sessions: 2 };
    const times = { createdAt: Date.now() - 1000, lastSeenAt: Date.now(), expiresAt: Date.now() + 30_000 };
    sessions = [{ ...times, id: "phone", label: "Phone", scope: "read-only" }, { ...times, id: "tablet", label: "Tablet", scope: "full" }];
    await mount();
    expect(root.textContent).toContain("Read-only"); expect(root.textContent).toContain("Last seen just now");
    // Last seen is relative, in tabular figures, with the full time a hover away (F9).
    const seen = root.querySelector<HTMLTimeElement>("time.num");
    expect(seen?.dateTime).toBe(new Date(times.lastSeenAt).toISOString());
    expect(seen?.title).not.toBe("");
    // Revoke asks first, naming the device, as Forget does: nothing is signed out until it is confirmed.
    await click("Revoke Phone");
    expect(api.revokeRelaySession).not.toHaveBeenCalled();
    expect(confirmDlg.value?.title).toBe("Revoke Phone?");
    expect(confirmDlg.value?.body).toContain("needs a new link");
    expect(confirmDlg.value?.confirm).toBe("Revoke");
    expect(confirmDlg.value?.danger).toBe(true);
    await confirm();
    expect(api.revokeRelaySession).toHaveBeenCalledWith("phone");
    expect(button("Revoke Phone")).toBeUndefined();
    expect(button("Revoke Tablet")).toBeDefined();
    expect(root.textContent).toContain("1 device is connected. Turning remote access off signs it out.");
    vi.mocked(api.revokeRelaySession).mockRejectedValue(new Error("Could not revoke session"));
    await click("Revoke Tablet"); await confirm();
    expect(root.textContent).toContain("Could not revoke session"); expect(button("Revoke Tablet")).toBeDefined();
  });
  it("keeps a session when its revoke is cancelled", async () => {
    current.status = { ...current.status, state: "running", url: "https://mini.example.com", sessions: 1 };
    sessions = [{ id: "phone", label: "Phone", scope: "full", createdAt: 1, lastSeenAt: 2, expiresAt: Date.now() + 30_000, remembered: true }];
    await mount();
    await click("Revoke Phone");
    expect(confirmDlg.value?.body).toContain("forgotten");
    await act(() => { confirmDlg.value = null; }); await settle();
    expect(api.revokeRelaySession).not.toHaveBeenCalled();
    expect(button("Revoke Phone")).toBeDefined();
  });
  it("does not poll or show management controls when a remote shell is refused", async () => {
    vi.mocked(api.relay).mockRejectedValue(new HostError(403, { code: "forbidden", message: "Local shell required" }));
    await mount();
    expect(root.textContent).toContain("on the computer Mini runs on");
    expect(button("Turn on remote access")).toBeUndefined();
    await new Promise((r) => setTimeout(r, 2100)); await settle();
    expect(api.relay).toHaveBeenCalledOnce(); expect(api.relaySessions).not.toHaveBeenCalled();
  });
  it("preserves pairing details on preference-only saves", async () => {
    current.status = { ...current.status, state: "running", url: "https://mini.example.com" };
    vi.spyOn(api, "pairRelay").mockResolvedValue({ token: "retained", url: "https://mini.example.com/#pair=retained", expiresAt: Date.now() + 300_000, scope: "full" });
    await mount(); await click("Create pairing link");
    await act(() => (root.querySelector('[aria-label="Turn on remote access when Mini starts"]') as HTMLButtonElement).click());
    expect(root.querySelector(".relay-save")?.textContent).not.toContain("signs connected devices out");
    await click("Save settings");
    expect(root.textContent).toContain("#pair=retained");
    await input("DNS transport", "tcp");
    expect(root.querySelector(".relay-save")?.textContent).toContain("Saving restarts remote access and signs connected devices out.");
  });
  it.each(["starting", "error"] as const)("shows retained sessions while %s", async (state) => {
    current.status = { ...current.status, state, sessions: 1 };
    sessions = [{ id: "retained", label: "Laptop", scope: "full", createdAt: 1, lastSeenAt: 2, expiresAt: Date.now() + 300_000 }];
    await mount();
    expect(button("Revoke Laptop")).toBeDefined();
    // Nothing new can connect until it is on again.
    expect(button("Create pairing link")).toBeUndefined();
  });
  it("shows unsupported keep-awake, failure and active feedback", async () => {
    current.capabilities.keepAwakeSupported = false;
    current.status.keepAwakeError = "Sleep inhibitor unavailable";
    await mount();
    expect(root.textContent).toContain("cannot keep this kind of computer awake");
    expect(root.textContent).toContain("Could not keep this computer awake: Sleep inhibitor unavailable");
    expect((root.querySelector('[aria-label="Keep this computer awake while remote access is on"]') as HTMLButtonElement).disabled).toBe(true);
    current.capabilities.keepAwakeSupported = true;
    current.status.keepAwakeError = null; current.status.keepAwakeActive = true;
    await act(() => { for (const tap of eventTaps) tap({ type: "relay.status" } as never); }); await settle();
    expect(root.textContent).toContain("Mini is keeping this computer awake");
    expect(root.textContent).not.toContain("Sleep inhibitor unavailable");
  });
  it("reports WARP transport evidence without claiming a working tunnel", async () => {
    const probe = vi.spyOn(api, "testRelayWarp").mockResolvedValue({
      endpoint: "162.159.197.3:443", serverName: "engage.cloudflareclient.com", scope: "endpointConnectivityOnly", authenticatedTunnel: false, cloudflaredRouted: false,
      attempts: [{ protocol: "https", transportReachable: true, elapsedMs: 20, httpStatus: 200, error: null }, { protocol: "quic", transportReachable: false, elapsedMs: 30, httpStatus: null, error: "TLS: client credentials required" }],
    });
    await mount(); await click("Test WARP endpoint");
    expect(probe).toHaveBeenCalledOnce();
    expect(root.textContent).toContain("HTTPS: Transport reachable");
    expect(root.textContent).toContain("HTTP 200");
    expect(root.textContent).toContain("QUIC: Connection failed");
    expect(root.textContent).toContain("TLS: client credentials required");
    expect(root.textContent).toContain("no authenticated WARP tunnel and no cloudflared routing");
    probe.mockRejectedValue(new Error("Probe unavailable"));
    await click("Test WARP endpoint");
    expect(root.textContent).toContain("Probe unavailable");
    expect(root.textContent).not.toContain("HTTPS: Transport reachable");
  });
});

describe("plain words and what comes first", () => {
  const order = () => [...root.querySelectorAll<HTMLElement>(".set-group[data-setting]")].map((g) => g.dataset.setting);
  const needs = () => [...root.querySelectorAll('[data-testid="relay-needs"] li')].map((li) => li.textContent);
  it("says what is missing for each way of connecting, in the order to do it", () => {
    const { config, capabilities } = snapshot();
    expect(needsFirst(config, capabilities, false)).toEqual([]);
    expect(needsFirst({ ...config, mode: "direct" }, capabilities, false)).toEqual(["Enter the address of your server below."]);
    expect(needsFirst({ ...config, mode: "direct", publicUrl: "https://a.example" }, { ...capabilities, cloudflaredAvailable: false }, false)).toEqual([]);
    const named = needsFirst({ ...config, mode: "named" }, { ...capabilities, cloudflaredAvailable: false, reason: "" }, false);
    expect(named.map((n) => /connection program|hostname|token/.exec(n)?.[0])).toEqual(["connection program", "hostname", "token"]);
    expect(needsFirst({ ...config, mode: "named" }, { ...capabilities, namedSupported: false }, false)).toEqual([expect.stringContaining("only on a Mac")]);
    expect([restartsRelay({ autoStart: true, preventSleep: true }, ""), restartsRelay({ dnsIpv6: true }, ""), restartsRelay({}, "t")]).toEqual([false, true, true]);
  });
  it("starts with turning it on, and lists the steps only until they are done", async () => {
    await mount();
    expect(order().slice(0, 3)).toEqual(["relay-connection", "relay-kind", "relay-startup"]);
    expect(needs()).toEqual([]);
    await pickKind("named");
    expect(needs()).toEqual(["Enter your public hostname below.", "Paste the tunnel token from Cloudflare below."]);
    await input("Public hostname", "mini.example.com");
    expect(needs()).toEqual(["Paste the tunnel token from Cloudflare below."]);
    await input("Tunnel token", "secret");
    expect(needs()).toEqual([]);
  });
  it("shows the ways in once it is on, and what is connected once something is", async () => {
    const has = (id: string) => root.querySelector(`[data-setting="${id}"]`) !== null;
    await mount();
    for (const id of ["relay-pair", "relay-link", "relay-sessions", "relay-protocol"]) expect(has(id), id).toBe(false);
    expect([...root.querySelectorAll("button.primary")].map((b) => b.textContent)).toEqual(["Turn on remote access"]);
    act(() => render(null, root));
    current.status = { ...current.status, state: "running", url: "https://mini.example.com", sessions: 1 };
    sessions = [{ id: "phone", label: "Phone", scope: "full", createdAt: 1, lastSeenAt: 2, expiresAt: Date.now() + 30_000 }];
    await mount();
    for (const id of ["relay-pair", "relay-link", "relay-sessions", "relay-protocol"]) expect(has(id), id).toBe(true);
  });
  it("once on, puts letting a device in straight after Turn off, with one main button", async () => {
    current.status = { ...current.status, state: "running", url: "https://mini.example.com" };
    vi.spyOn(api, "pairRelay").mockResolvedValue({ token: "t", url: "https://mini.example.com/#pair=t", expiresAt: Date.now() + 300_000, scope: "full" });
    await mount();
    expect(order().slice(0, 4)).toEqual(["relay-connection", "relay-pair", "relay-address", "relay-kind"]);
    const main = () => [...root.querySelectorAll(".btn.primary")].map((b) => b.textContent);
    expect(main()).toEqual(["Create pairing link"]);
    // What the device may do is said beside the button; changing it is one press away, and opens by itself once it is changed.
    expect(root.querySelector('[data-setting="relay-pair-link"]')?.textContent).toContain("everything you can do in this Mini");
    const more = must(root.querySelector<HTMLDetailsElement>('details[data-more="relay-pair-options"]'));
    expect(more.open).toBe(false);
    for (const id of ["relay-pair-scope", "relay-pair-remember"]) expect(more.querySelector(`[data-setting="${id}"]`), id).not.toBeNull();
    await click("Create pairing link");
    expect(root.querySelector('svg[role="img"]')).not.toBeNull();
    expect(main()).toEqual([]);
    expect(button("Create a new link")).toBeDefined();
    await input("Device access", "read-only");
    expect(more.open).toBe(true);
    expect(root.querySelector('[data-setting="relay-pair-link"]')?.textContent).toContain("The device can look, but not change settings");
  });
  it("keeps the technical words under More options", async () => {
    current.config = { ...current.config, dnsEnabled: false };
    current.status = { ...current.status, state: "running", url: "https://mini.example.com" };
    await mount();
    const more = must(root.querySelector<HTMLDetailsElement>('details[data-more="relay-advanced"]'));
    expect(more.open).toBe(false);
    for (const id of ["relay-transport", "relay-dns-on", "relay-warp", "relay-full"]) expect(more.querySelector(`[data-setting="${id}"]`), id).not.toBeNull();
    more.remove();
    expect(root.textContent).not.toMatch(/QUIC|WARP|DNS|HTTP\/|\bRelay\b|cloudflared|SSE|tunnel/i);
  });
});

describe("Choose your connection (SYN-01)", () => {
  it("disables the named card and says why where the host cannot run a named tunnel", async () => {
    current.capabilities.namedSupported = false;
    await mount(); await otherWays();
    const named = kinds().find((b) => b.dataset.name === "named");
    expect(named?.disabled).toBe(true);
    expect(named?.textContent).toContain("Your own domain works only on a Mac for now. A temporary address works here.");
    expect(kinds().filter((b) => b.dataset.name !== "named").every((b) => !b.disabled)).toBe(true);
  });

  it("explains a saved named setting on such a host and keeps Start off", async () => {
    current.capabilities.namedSupported = false;
    current.config.mode = "named";
    await mount();
    expect(root.textContent).toContain("Your own domain works only on a Mac for now. A temporary address works here.");
    expect(button("Turn on remote access").disabled).toBe(true);
  });

  it("offers the connection as cards, quick, named and direct, and leaves out the local-network choice the host cannot serve", async () => {
    await mount();
    // The easiest way leads on its own; the others are a press away, and the keyboard lands on the chosen card.
    expect(kinds()).toHaveLength(0);
    expect(root.querySelector('[data-setting="relay-kind"]')?.textContent).toContain("Temporary address (easiest)");
    await otherWays();
    expect(document.activeElement).toBe(kinds()[0]);
    expect(kinds().map((b) => b.dataset.name)).toEqual(["quick", "named", "direct"]);
    expect(kinds().map((b) => b.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
    expect(root.textContent).not.toContain("This network only");
    expect(root.textContent).toContain("some things may not update by themselves");
    // The named tunnel's fields show only with the named card chosen.
    expect(root.querySelector('[aria-label="Public hostname"]') ?? [...root.querySelectorAll("label")].find((l) => l.textContent === "Public hostname")).toBeFalsy();
    await pickKind("named");
    expect(kinds().map((b) => b.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    expect(field("Public hostname")).toBeTruthy();
    expect(root.textContent).toContain("You have unsaved changes.");
  });

  it("saves the card that was chosen, and the token field clears when the card changes", async () => {
    await mount(); await pickKind("named");
    await input("Public hostname", "mini.example.com"); await input("Tunnel token", "secret");
    await pickKind("quick"); await pickKind("named");
    expect(field("Tunnel token").value).toBe("");
    await input("Tunnel token", "secret");
    await click("Save settings");
    expect(api.saveRelay).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "named", publicHostname: "mini.example.com", tunnelToken: "secret" }));
  });

  it("moves between the cards with the arrow keys", async () => {
    await mount(); await otherWays();
    const group = root.querySelector<HTMLElement>('[role="radiogroup"][aria-label="How devices reach this computer"]');
    expect(group).not.toBeNull();
    await act(() => { group?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); }); await settle();
    expect(kinds().find((b) => b.getAttribute("aria-checked") === "true")?.dataset.name).toBe("named");
    await act(() => { group?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); }); await settle();
    expect(kinds().find((b) => b.getAttribute("aria-checked") === "true")?.dataset.name).toBe("direct");
    await act(() => { group?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); }); await settle();
    expect(kinds().find((b) => b.getAttribute("aria-checked") === "true")?.dataset.name).toBe("quick");
    expect(api.saveRelay).not.toHaveBeenCalled();
  });

  it("starts a direct gateway without cloudflared and clears the tunnel token when switching", async () => {
    current.capabilities.cloudflaredAvailable = false;
    await mount();
    await pickKind("named");
    await input("Tunnel token", "secret");
    await pickKind("direct");
    await input("Address", "https://mini.example.com");
    expect(api.accounts).toHaveBeenCalledTimes(1);
    expect(root.textContent).not.toContain("connection program");
    await click("Turn on remote access");
    expect(api.saveRelay).toHaveBeenCalledWith(expect.objectContaining({ mode: "direct", publicUrl: "https://mini.example.com" }));
    expect(vi.mocked(api.saveRelay).mock.calls[0]?.[0]).not.toHaveProperty("tunnelToken");
    expect(api.startRelay).toHaveBeenCalledTimes(1);
  });

  it("locks the cards while a change is being saved", async () => {
    let finish!: () => void;
    vi.mocked(api.saveRelay).mockImplementation(() => new Promise((ok) => { finish = () => ok({}); }));
    await mount(); await pickKind("named"); await input("Public hostname", "mini.example.com"); await input("Tunnel token", "t");
    await act(() => button("Save settings").click());
    expect(kinds().every((b) => b.disabled)).toBe(true);
    await act(() => finish()); await settle();
  });
});

describe("Relay contract", () => {
  it("omits blank/quick-mode tokens and rejects URLs masquerading as hostnames", () => {
    const config = { ...snapshot().config, mode: "named" as const, publicHostname: "mini.example.com" };
    expect(relayBody(config, " ")).not.toHaveProperty("tunnelToken");
    expect(relayBody(snapshot().config, "old-token")).not.toHaveProperty("tunnelToken");
    expect(validateRelay(config, "", true)).toBeUndefined();
    expect(validateRelay(config, "", false)).toContain("token");
    expect(validateRelay({ ...config, publicHostname: "https://mini.example.com" }, "tok", false)).toContain("hostname");
  });
  it("uses authenticated shell API requests for every Relay operation", async () => {
    vi.restoreAllMocks();
    vi.stubGlobal("__MINI__", { hostUrl: "https://mini.example.com", token: "shell-test-token" });
    await bootstrap();
    const fetcher = vi.fn().mockResolvedValue({ ok: true, text: async () => "{}" });
    vi.stubGlobal("fetch", fetcher);
    await api.relay(); await api.saveRelay(snapshot().config); await api.startRelay(); await api.stopRelay(); await api.testRelay(); await api.pairRelay("read-only"); await api.relaySessions(); await api.revokeRelaySession("device/a"); await api.testRelayWarp();
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["", "", "/start", "/stop", "/test", "/pair", "/sessions", "/sessions/device%2Fa", "/warp/test"].map((suffix) => `https://mini.example.com/api/v1/relay${suffix}`));
    expect(JSON.parse(fetcher.mock.calls[5]![1].body)).toEqual({ scope: "read-only" });
    expect(fetcher.mock.calls[7]![1].method).toBe("DELETE");
    expect(fetcher.mock.calls[8]![1].method).toBe("POST");
    expect(JSON.parse(fetcher.mock.calls[8]![1].body)).toEqual({});
    for (const [, options] of fetcher.mock.calls) expect(options.headers.Authorization).toBe("Bearer shell-test-token");
  });
  it("finds Relay settings by DNS and Cloudflare", () => {
    for (const q of ["DNS", "Cloudflare", "Pairing"]) expect(searchSettings([{ value: "relay", label: "Mini Relay", icon: "link" }], q)[0]?.value).toBe("relay");
  });
});

describe("Relay direct mode", () => {
  const direct = { ...snapshot().config, mode: "direct" as const, publicUrl: "https://mini.example.com", signInAccount: "" };
  it("direct_mode_requires_https_url", () => {
    expect(validateRelay(direct, "", false)).toBeUndefined();
    expect(validateRelay({ ...direct, publicUrl: "https://Mini.Example:8443/" }, "", false)).toBeUndefined();
    expect(validateRelay({ ...direct, publicUrl: "https://[::1]:8443" }, "", false)).toBeUndefined();
    // The host reads the port as a number, so leading zeros are fine; localhost is allowed.
    expect(validateRelay({ ...direct, publicUrl: "https://mini.example:000443" }, "", false)).toBeUndefined();
    expect(validateRelay({ ...direct, publicUrl: "https://localhost:8443" }, "", false)).toBeUndefined();
    for (const bad of ["https://mini.example:", "https://mini.example//", "https://:8443", "https://mini.example:65536", "https://mini.example:000", "https:// mini.example"]) {
      expect(validateRelay({ ...direct, publicUrl: bad }, "", false), bad).toContain("https://");
    }
    for (const bad of ["", "mini.example.com", "http://mini.example.com", "ftp://mini.example", "https://mini.example/app", "https://mini.example/?x=1", "https://mini.example#top", "https://user@mini.example", "https://user:pw@mini.example", "https://mini.example:99999", "https://mini.example:0", "https://mini example"]) {
      expect(validateRelay({ ...direct, publicUrl: bad }, "", false), bad).toContain("https://");
    }
  });
  it("direct_body_keeps_stored_tunnel_settings_and_never_sends_a_token", () => {
    // Tunnel settings are neither required nor validated here, and switching mode loses nothing: the host replaces the
    // whole config on save, so the stored hostname and protocol are sent back unchanged and a typed token is never sent.
    const stored = { ...direct, publicHostname: "kept.example.com", tunnelProtocol: "http2" as const };
    expect(validateRelay({ ...stored, publicHostname: "not a host" }, "", false)).toBeUndefined();
    const body = relayBody({ ...stored, publicUrl: " https://mini.example.com ", signInAccount: " acct_1 " }, "typed-token");
    expect(body).not.toHaveProperty("tunnelToken");
    expect(body).toMatchObject({ mode: "direct", publicUrl: "https://mini.example.com", signInAccount: "acct_1", publicHostname: "kept.example.com", tunnelProtocol: "http2" });
  });
  const noTunnel = { cloudflaredAvailable: false, reason: "", dnsProtocols: [] as string[], tunnelProtocols: [] as string[] };
  it("direct_mode_is_not_blocked_without_cloudflared", () => {
    expect(tunnelGates(direct, noTunnel)).toEqual({ cloudflared: null, transport: null });
  });
  it("tunnel_modes_are_still_blocked_without_cloudflared", () => {
    for (const mode of ["quick", "named"] as const) {
      const gates = tunnelGates({ ...direct, mode }, noTunnel);
      expect(gates.cloudflared, mode).toContain("connection program (cloudflared)");
      expect(gates.transport, mode).toContain("Choose Automatic");
    }
    expect(tunnelGates({ ...direct, mode: "quick" }, { ...noTunnel, cloudflaredAvailable: true, dnsProtocols: ["auto"], tunnelProtocols: ["auto"] })).toEqual({ cloudflared: null, transport: null });
  });
  it("direct_progress_has_no_tunnel_steps_and_shows_the_address", () => {
    const status = (state: RelaySnapshot["status"]["state"]): RelaySnapshot["status"] => ({ ...snapshot().status, state, logs: ["registered tunnel connection"] });
    for (const state of ["stopped", "starting", "running", "error"] as const) {
      const p = deriveRelayProgress(status(state), direct, { cloudflaredAvailable: false });
      expect(p.steps.map((x) => x.id), state).toEqual(["gateway", "url"]);
      expect(JSON.stringify(p), state).not.toMatch(/Connection program|Cloudflare|Temporary|cloudflared/);
      expect(p.steps[1].detail, state).toBe("https://mini.example.com");
    }
    expect(deriveRelayProgress(status("running"), direct, { cloudflaredAvailable: false })).toMatchObject({ visible: true, percent: 100 });
    expect(deriveRelayProgress(status("stopped"), { ...direct, mode: "quick" }, { cloudflaredAvailable: true }).steps[2].detail).toBe("Temporary address");
  });
  it("picker_keeps_a_saved_account_that_is_no_longer_connected", () => {
    const list = [{ id: "acct_1", user: { email: "ada@acme.test" } }];
    expect(accountOptions(list, "acct_1")).toEqual([{ value: "", label: "The only connected account" }, { value: "acct_1", label: "ada@acme.test" }]);
    expect(accountOptions(list, "acct_gone").at(-1)).toEqual({ value: "acct_gone", label: "acct_gone (not connected)" });
    expect(accountOptions([], "acct_gone")).toHaveLength(2);
    expect(accountOptions([], "")).toHaveLength(1);
  });
});
