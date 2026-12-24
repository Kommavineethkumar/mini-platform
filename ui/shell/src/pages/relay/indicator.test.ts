// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, HostError } from "../../api/client";
import { RelayIndicator } from "../../frame/RelayIndicator";
import { TopBand } from "../../frame/TopBand";
import { takeover } from "../../frame/voice/hostState";
import { apps, navigate, topbarRelayChip, winW } from "../../state/store";
import { statusItems, type ShownStatus } from "../../state/status";
import { lockedNow } from "../../state/audience";
import { attachStage, enterSkin, enterStrip } from "../../state/stageMode";
import { must } from "../../testSupport";
import { useRelayStatus } from "./useRelayStatus";
import type { RelaySnapshot } from "./model";

vi.mock("../../state/store", async (orig) => ({ ...await orig<typeof import("../../state/store")>(), navigate: vi.fn() }));
vi.mock("../../state/audience", async (orig) => {
  const { signal } = await import("@preact/signals");
  return { ...await orig<typeof import("../../state/audience")>(), lockedNow: signal(false) };
});
vi.mock("../../frame/voice/IslandHost", () => ({ IslandHost: () => null }));
vi.mock("../../frame/Panes", () => ({ PaneHeader: () => null, startSoloMove: vi.fn() }));
// The audience module above supplies a mutable test signal in place of the computed value.
const locked = lockedNow as Signal<boolean>;
let root: HTMLDivElement;
let current: RelaySnapshot;
const mount = async () => { await act(() => render(h(TopBand, {}), root)); await tick(0); };
const indicator = () => root.querySelector<HTMLButtonElement>('[data-testid="relay-indicator"]');
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const visibility = async (state: DocumentVisibilityState) => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  await act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  await tick(0);
};
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  locked.value = false; takeover.value = "rest"; winW.value = 1400; attachStage();
  root = document.createElement("div"); document.body.append(root);
  current = {
    config: { mode: "quick", autoStart: false, preventSleep: false, publicHostname: "", dnsEnabled: true, dnsProtocol: "auto", tunnelProtocol: "auto" },
    status: { state: "starting", url: null, error: null, logs: [], tokenConfigured: false, keepAwakeActive: false, keepAwakeError: null, sessions: 0 },
    capabilities: { cloudflaredAvailable: true, keepAwakeSupported: true, dnsProtocols: [], tunnelProtocols: [] },
  };
  vi.spyOn(api, "relay").mockImplementation(async () => structuredClone(current));
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  locked.value = false; takeover.value = "rest"; attachStage();
  vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});

it("tracks starting, running, session counts, errors and stop, and opens Relay", async () => {
  await mount();
  expect(root.textContent).toContain("Starting…");
  current.status.state = "running"; current.status.sessions = 2;
  await tick(2100);
  expect(indicator()?.getAttribute("aria-label")).toContain("Use Mini remotely: Running, 2 devices connected");
  // The retired words (docs/dev/SIMPLE_FIRST.md) stay out of what the chip shows and says.
  expect(indicator()?.querySelector(".tb-st-t")?.textContent).toBe("2 running");
  expect(indicator()?.getAttribute("aria-label")).not.toMatch(/Relay/);
  vi.spyOn(api, "relaySessions").mockResolvedValue({ sessions: [
    { id: "mrs_1", label: "My iPhone", createdAt: 1, lastSeenAt: 2, expiresAt: 3, scope: "full" },
    { id: "mrs_2", label: "Studio iPad", createdAt: 1, lastSeenAt: 2, expiresAt: 3, scope: "read-only" },
  ] });
  // A press opens the chip's menu (SYN-07): what Relay is doing, the sessions by name, and Relay settings.
  await act(() => indicator()?.click()); await tick(0);
  expect(navigate).not.toHaveBeenCalled();
  expect(indicator()?.getAttribute("aria-expanded")).toBe("true");
  const menu = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="Use Mini remotely"]');
  expect(menu()?.textContent).toContain("Remote access is on");
  expect(menu()?.textContent).toContain("My iPhone");
  expect(menu()?.textContent).toContain("Studio iPad");
  expect(menu()?.textContent).toContain("Read-only");
  const settings = [...(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])].find((b) => b.textContent?.includes("Remote access settings…"));
  await act(() => settings?.click()); await tick(0);
  expect(navigate).toHaveBeenCalledWith("settings/relay");
  expect(menu()).toBeNull();
  current.status.state = "error";
  await tick(2100);
  expect(root.textContent).toContain("Error");
  expect(indicator()?.getAttribute("data-tint")).toBe("danger");
  current.status.state = "stopped";
  await tick(2100);
  expect(indicator()).toBeNull();
});
it("says in its menu that no device is connected, and when the devices could not be listed", async () => {
  current.status.state = "running"; current.status.sessions = 1;
  const sessions = vi.spyOn(api, "relaySessions").mockResolvedValue({ sessions: [] });
  await mount();
  const menu = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="Use Mini remotely"]');
  await act(() => indicator()?.click()); await tick(0);
  expect(menu()?.textContent).toContain("No devices connected");
  await act(() => indicator()?.click()); await tick(0);
  sessions.mockRejectedValue(new TypeError("Network unavailable"));
  await act(() => indicator()?.click()); await tick(0);
  expect(menu()?.textContent).toContain("Connected devices could not be listed.");
  // One word for them everywhere: what the button is called, its tooltip and its menu.
  expect(`${indicator()?.getAttribute("aria-label")} ${indicator()?.title} ${menu()?.textContent}`).not.toMatch(/session/i);
});
it.each([401, 403, 404])("stops polling on inaccessible management (%i)", async (status) => {
  vi.mocked(api.relay).mockRejectedValue(new HostError(status, { code: "forbidden", message: "Local shell only" }));
  await mount(); await tick(20_000);
  expect(api.relay).toHaveBeenCalledOnce();
  expect(indicator()).toBeNull();
  await visibility("hidden"); await visibility("visible");
  await act(() => { locked.value = true; });
  await act(() => { locked.value = false; });
  await tick(20_000);
  expect(api.relay).toHaveBeenCalledOnce();
});
it("does not overlap a slow initial request and cancels polling on unmount", async () => {
  let resolve!: (snapshot: RelaySnapshot) => void;
  vi.mocked(api.relay).mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
  await mount(); await tick(10_000);
  expect(api.relay).toHaveBeenCalledOnce();
  await act(async () => resolve(current));
  await tick(0);
  await tick(2100);
  expect(api.relay).toHaveBeenCalledTimes(2);
  render(null, root); await tick(10_000);
  expect(api.relay).toHaveBeenCalledTimes(2);
});
it("hides stale status after a transient failure and recovers", async () => {
  await mount();
  vi.mocked(api.relay).mockRejectedValueOnce(new TypeError("Network unavailable"));
  await tick(2100);
  expect(indicator()).toBeNull();
  await tick(2100);
  expect(root.textContent).toContain("Starting…");
});
it("hides the indicator while the shell is locked", async () => {
  await mount();
  await act(() => { locked.value = true; });
  expect(indicator()).toBeNull();
});

it("shares one request per interval across idle controls and the active indicator", async () => {
  await mount();
  expect(api.relay).toHaveBeenCalledOnce();
  await tick(2100);
  expect(api.relay).toHaveBeenCalledTimes(2);
  current.status.state = "running";
  await tick(2100);
  expect(api.relay).toHaveBeenCalledTimes(3);
  expect(indicator()).toBeNull();
  await act(() => root.querySelector<HTMLButtonElement>('[data-testid="topbar-controls"]')!.click());
  expect(document.body.textContent).toContain("Use Mini remotely");
  current.status.sessions = 1;
  await tick(2100);
  expect(api.relay).toHaveBeenCalledTimes(4);
  expect(indicator()?.getAttribute("aria-label")).toContain("1 device connected.");
  await tick(2100);
  expect(api.relay).toHaveBeenCalledTimes(5);
});

const inactiveStates = ["hidden window", "locked", "launcher strip", "view skin", "sidebar skin", "voice takeover"] as const;
type InactiveState = typeof inactiveStates[number];
async function inactive(reason: InactiveState, on: boolean) {
  if (reason === "hidden window") { await visibility(on ? "hidden" : "visible"); return; }
  await act(() => {
    if (reason === "locked") locked.value = on;
    else if (reason === "voice takeover") takeover.value = on ? "bar" : "rest";
    else if (!on) attachStage();
    else if (reason === "launcher strip") enterStrip();
    else enterSkin(reason === "view skin" ? { kind: "view", id: "test" } : { kind: "sidebar" });
  });
  await tick(0);
}

it.each(inactiveStates)("makes no initial request while %s, then refreshes immediately", async (reason) => {
  await inactive(reason, true);
  await mount(); await tick(10_000);
  expect(api.relay).not.toHaveBeenCalled();
  current.status.state = "running"; current.status.sessions = 3;
  await inactive(reason, false);
  expect(api.relay).toHaveBeenCalledOnce();
  expect(indicator()?.getAttribute("aria-label")).toContain("Running, 3 devices connected");
  await tick(2100);
  expect(api.relay).toHaveBeenCalledTimes(2);
});

it.each(inactiveStates)("suspends existing polling while %s and resumes with fresh status", async (reason) => {
  await mount();
  await inactive(reason, true); await tick(10_000);
  expect(api.relay).toHaveBeenCalledOnce();
  current.status.state = "running"; current.status.sessions = 4;
  await inactive(reason, false);
  expect(api.relay).toHaveBeenCalledTimes(2);
  expect(indicator()?.getAttribute("aria-label")).toContain("Running, 4 devices connected");
});

it("reuses an in-flight request across a hide and resume without overlapping polls", async () => {
  let resolve!: (snapshot: RelaySnapshot) => void;
  vi.mocked(api.relay).mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
  await mount(); await visibility("hidden"); await tick(10_000); await visibility("visible");
  expect(api.relay).toHaveBeenCalledOnce();
  await act(async () => resolve(current)); await tick(0);
  expect(indicator()?.textContent).toContain("Starting…");
  await tick(2100);
  expect(api.relay).toHaveBeenCalledTimes(2);
});

it("does not restart polling when an in-flight request finishes while hidden", async () => {
  let resolve!: (snapshot: RelaySnapshot) => void;
  vi.mocked(api.relay).mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
  await mount(); await visibility("hidden");
  await act(async () => resolve(current)); await tick(10_000);
  expect(api.relay).toHaveBeenCalledOnce();
  expect(indicator()).toBeNull();
  current.status.sessions = 5;
  await visibility("visible");
  expect(api.relay).toHaveBeenCalledTimes(2);
  expect(indicator()?.getAttribute("aria-label")).toContain("5 devices connected");
});

it("retains a management denial received while hidden across resume", async () => {
  let reject!: (error: HostError) => void;
  vi.mocked(api.relay).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  await mount(); await visibility("hidden");
  await act(async () => reject(new HostError(403, { code: "forbidden", message: "Local shell only" })));
  await visibility("visible"); await tick(10_000);
  expect(api.relay).toHaveBeenCalledOnce();
  expect(indicator()).toBeNull();
});

it("hides a failed resume snapshot and recovers on the next single poll", async () => {
  await mount(); await visibility("hidden");
  vi.mocked(api.relay).mockRejectedValueOnce(new TypeError("Network unavailable"));
  await visibility("visible");
  expect(api.relay).toHaveBeenCalledTimes(2);
  expect(indicator()).toBeNull();
  await tick(2100);
  expect(api.relay).toHaveBeenCalledTimes(3);
  expect(indicator()?.textContent).toContain("Starting…");
});

function PageStatus() {
  const load = useRelayStatus();
  return h("div", {}, h(RelayIndicator, { load }), h("button", { onClick: load.reload }, "Refresh status"));
}
it("keeps default page polling and manual refresh independent of band visibility and lock", async () => {
  locked.value = true; enterStrip();
  await act(() => render(h(PageStatus, {}), root)); await tick(0);
  expect(api.relay).toHaveBeenCalledOnce();
  await tick(2100);
  expect(api.relay).toHaveBeenCalledTimes(2);
  await act(() => root.querySelector<HTMLButtonElement>("button")!.click()); await tick(0);
  expect(api.relay).toHaveBeenCalledTimes(3);
});

it("pauses the page poll while the window is hidden, keeps manual refresh, and catches up on return", async () => {
  await visibility("hidden");
  await act(() => render(h(PageStatus, {}), root)); await tick(0);
  expect(api.relay).toHaveBeenCalledOnce();
  await tick(60_000);
  expect(api.relay).toHaveBeenCalledOnce();
  const refresh = [...root.querySelectorAll("button")].find((b) => b.textContent === "Refresh status");
  await act(() => refresh?.click()); await tick(0);
  expect(api.relay).toHaveBeenCalledTimes(2);
  await tick(2100);
  await visibility("visible");
  expect(api.relay).toHaveBeenCalledTimes(3);
  await tick(2100);
  expect(api.relay).toHaveBeenCalledTimes(4);
});

it("with the Relay chip hidden in Settings, keeps remote access in Controls while it runs (SET-09)", async () => {
  current.status.state = "running"; current.status.sessions = 2;
  await act(() => { topbarRelayChip.value = false; });
  try {
    await mount();
    expect(indicator()).toBeNull();
    await act(() => root.querySelector<HTMLButtonElement>('[data-testid="topbar-controls"]')?.click());
    expect(document.body.textContent).toContain("Use Mini remotely");
    await act(() => { topbarRelayChip.value = true; });
    expect(indicator()?.getAttribute("aria-label")).toContain("Running, 2 devices connected");
  } finally { topbarRelayChip.value = true; }
});

it("says whether the status slot's menu is open", async () => {
  // A live Relay chip outranks app items for the one slot, so hide the chip here.
  topbarRelayChip.value = false;
  const ids = ["a1", "a2", "a3"];
  apps.value = ids.map((id) => ({ id, enabled: true, manifest: { id, name: id.toUpperCase(), views: [] } })) as never;
  const shown = (withMenu: readonly string[]) => Object.fromEntries(ids.filter((id) => withMenu.includes(id) || id !== "a1").map((id, n): [string, ShownStatus] => [id, {
    appId: id, at: 100 - n, icon: "box", text: id, ...(withMenu.includes(id) ? { menu: [{ id: "m", label: "Pause" }] } : {}),
  }]));
  statusItems.value = shown(["a1"]);
  try {
    await mount();
    const buttons = () => [...(root.querySelector<HTMLElement>('[role="group"][aria-label="Status"]')?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const slot = () => must(buttons().find((b) => b.getAttribute("aria-label")?.startsWith("A1")), "the A1 status slot");
    // One slot; the rest wait behind "N more" (which opens Controls, not a menu of its own).
    expect(buttons().filter((b) => b.getAttribute("aria-label")?.match(/^A\d/))).toHaveLength(1);
    expect(buttons().some((b) => b.getAttribute("aria-label") === "2 more status items")).toBe(true);
    expect(slot().getAttribute("aria-haspopup")).toBe("menu");
    expect(slot().getAttribute("aria-expanded")).toBe("false");
    await act(() => slot().click());
    expect(slot().getAttribute("aria-expanded")).toBe("true");
    // A slot with no menu is a plain button: no aria-expanded at all.
    statusItems.value = shown([]);
    await act(() => {});
    const plain = must(buttons().find((b) => b.getAttribute("aria-label")?.startsWith("A2")), "the A2 status slot");
    expect(plain.hasAttribute("aria-expanded")).toBe(false);
  } finally { statusItems.value = {}; apps.value = []; topbarRelayChip.value = true; }
});
