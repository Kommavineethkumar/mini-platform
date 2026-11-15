// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, HostError } from "../../api/client";
import { RelayIndicator } from "../../frame/RelayIndicator";
import { navigate } from "../../state/store";
import { lockedNow } from "../../state/audience";
import type { RelaySnapshot } from "./model";

vi.mock("../../state/store", () => ({ navigate: vi.fn() }));
vi.mock("../../state/audience", async () => {
  const { signal } = await import("@preact/signals");
  return { lockedNow: signal(false) };
});
// The audience module above supplies a mutable test signal in place of the computed value.
const locked = lockedNow as Signal<boolean>;
let root: HTMLDivElement;
let current: RelaySnapshot;
const mount = async () => { await act(() => render(h(RelayIndicator, {}), root)); await tick(0); };
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
beforeEach(() => {
  vi.useFakeTimers(); locked.value = false;
  root = document.createElement("div"); document.body.append(root);
  current = {
    config: { mode: "quick", autoStart: false, preventSleep: false, publicHostname: "", dnsEnabled: true, dnsProtocol: "auto", tunnelProtocol: "auto" },
    status: { state: "starting", url: null, error: null, logs: [], tokenConfigured: false, keepAwakeActive: false, keepAwakeError: null, sessions: 0 },
    capabilities: { cloudflaredAvailable: true, keepAwakeSupported: true, dnsProtocols: [], tunnelProtocols: [] },
  };
  vi.spyOn(api, "relay").mockImplementation(async () => structuredClone(current));
});
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); vi.clearAllMocks(); vi.useRealTimers(); });

it("tracks starting, running, session counts, errors and stop, and opens Relay", async () => {
  await mount();
  expect(root.textContent).toContain("Starting…");
  current.status.state = "running"; current.status.sessions = 2;
  await tick(2100);
  expect(root.querySelector("button")?.getAttribute("aria-label")).toContain("Running, 2 paired sessions");
  root.querySelector("button")!.click();
  expect(navigate).toHaveBeenCalledWith("relay");
  current.status.state = "error";
  await tick(2100);
  expect(root.textContent).toContain("Error");
  expect(root.querySelector("button")?.getAttribute("data-tint")).toBe("danger");
  current.status.state = "stopped";
  await tick(2100);
  expect(root.querySelector("button")).toBeNull();
});
it.each([401, 403, 404])("stops polling on inaccessible management (%i)", async (status) => {
  vi.mocked(api.relay).mockRejectedValue(new HostError(status, { code: "forbidden", message: "Local shell only" }));
  await mount(); await tick(20_000);
  expect(api.relay).toHaveBeenCalledOnce();
  expect(root.textContent).toBe("");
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
  expect(root.querySelector("button")).toBeNull();
  await tick(2100);
  expect(root.textContent).toContain("Starting…");
});
it("hides the indicator while the shell is locked", async () => {
  await mount();
  await act(() => { locked.value = true; });
  expect(root.querySelector("button")).toBeNull();
});
