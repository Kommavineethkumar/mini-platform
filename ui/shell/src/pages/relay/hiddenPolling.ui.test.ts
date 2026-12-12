// @vitest-environment happy-dom
// The Relay page's polls (status, paired devices, persistent link), the pairing countdown and the Activity page's fallback poll
// stop while the window is hidden, and catch up at once when it is shown again after their period is up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { useRelayStatus } from "./useRelayStatus";
import { RelaySessions } from "./Sessions";
import { RelayPersistentLink } from "./PersistentLink";
import { useNow } from "../common/hooks";
import { ActivityPage } from "../activity";
import type { RelaySnapshot } from "./model";
import type { PageProps } from "../common/shell";

const TEN_MIN = 10 * 60_000;
let root: HTMLDivElement;
let vis: DocumentVisibilityState = "visible";
const setVisible = (on: boolean) => { vis = on ? "visible" : "hidden"; document.dispatchEvent(new Event("visibilitychange")); };
const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const mount = async (node: ComponentChild) => { await act(() => { render(node, root); }); await advance(0); };

beforeEach(() => {
  vi.useFakeTimers();
  vis = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => vis });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => vis === "hidden" });
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  Reflect.deleteProperty(document, "visibilityState");
  Reflect.deleteProperty(document, "hidden");
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Mounts, hides the window, waits ten minutes, shows it again: the calls made while hidden and on the way back. */
async function hiddenTenMinutes(node: ComponentChild, calls: () => number) {
  await mount(node);
  const base = calls();
  setVisible(false);
  // one second at a time, so each timer callback gets its own render (a single act would batch them into one)
  for (let t = 0; t < TEN_MIN; t += 1000) await advance(1000);
  const hidden = calls() - base;
  setVisible(true);
  await advance(0);
  return { hidden, onShow: calls() - base - hidden };
}

describe("hidden-window polling", () => {
  it("the Relay status poll (2 s) makes no requests while hidden and one when shown", async () => {
    const relay = vi.spyOn(api, "relay").mockResolvedValue({ status: { state: "running" } } as unknown as RelaySnapshot);
    function Probe() { useRelayStatus(); return null; }
    const r = await hiddenTenMinutes(h(Probe, {}), () => relay.mock.calls.length);
    expect(r).toEqual({ hidden: 0, onShow: 1 });
    // still a 2 s poll while visible
    const before = relay.mock.calls.length;
    await advance(2000);
    expect(relay.mock.calls.length).toBe(before + 1);
  });

  it("the paired-devices poll (5 s) makes no requests while hidden and one when shown", async () => {
    const sessions = vi.spyOn(api, "relaySessions").mockResolvedValue({ sessions: [] } as never);
    const r = await hiddenTenMinutes(h(RelaySessions, { count: 0, onRevoke: async () => {} }), () => sessions.mock.calls.length);
    expect(r).toEqual({ hidden: 0, onShow: 1 });
    const before = sessions.mock.calls.length;
    await advance(5000);
    expect(sessions.mock.calls.length).toBe(before + 1);
  });

  it("the persistent-link poll (3 s) makes no requests while hidden and one when shown", async () => {
    const link = vi.spyOn(api, "relayLink").mockResolvedValue({ enabled: true, link: "https://x/#/k/A", state: "publishing", error: null } as never);
    const r = await hiddenTenMinutes(h(RelayPersistentLink, { relayRunning: true, disabled: false, toast: () => {} }), () => link.mock.calls.length);
    expect(r).toEqual({ hidden: 0, onShow: 1 });
    const before = link.mock.calls.length;
    await advance(3000);
    expect(link.mock.calls.length).toBe(before + 1);
  });

  it("the pairing countdown (useNow, 1 s) does not re-render while hidden and catches up when shown", async () => {
    let renders = 0, seen = 0;
    function Probe() { seen = useNow(1000, true); renders++; return null; }
    const r = await hiddenTenMinutes(h(Probe, {}), () => renders);
    expect(r).toEqual({ hidden: 0, onShow: 1 });
    expect(seen).toBe(Date.now());
  });

  it("the Activity page's fallback poll (60 s) makes no requests while hidden and one when shown", async () => {
    const events = vi.spyOn(api, "activity").mockResolvedValue([] as never);
    vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} } as never);
    const props = { navigate: () => {}, openApp: () => {}, toast: () => {} } as unknown as PageProps;
    const r = await hiddenTenMinutes(h(ActivityPage, props), () => events.mock.calls.length);
    expect(r).toEqual({ hidden: 0, onShow: 1 });
  });
});
