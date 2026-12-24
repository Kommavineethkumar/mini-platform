// A second open of a view that is already running hands it the new params (CONTRACT § 5 `view.params`, CR AF1/V6).
// The store touches `window`/`document`/`localStorage` when it loads, so give it a tiny fake DOM first.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { viewParamsCommand } from "./viewParams";
import { isViewParamsCommand } from "@mini/types";

beforeAll(() => {
  const mem = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
  vi.stubGlobal("location", { search: "", origin: "http://127.0.0.1:7410" });
  vi.stubGlobal("window", { innerWidth: 1400, innerHeight: 900, matchMedia: undefined, addEventListener() {}, location: { search: "" } });
  vi.stubGlobal("document", { documentElement: { classList: { toggle() {} }, style: {}, dataset: {} }, addEventListener() {}, visibilityState: "visible" });
});
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, statusText: "OK", text: async () => "{}" })); });
afterEach(() => { vi.useRealTimers(); });

const agent = (id = "dev.mini.agent") => ({
  id, version: "1.0.0", enabled: true, required: false, source: "local", sha256: "", installedAt: 0, dir: "", scope: { kind: "user" },
  manifest: { schema: "mini.app/v1", id, name: "Agent", version: "1.0.0", publisher: { id: "mini", name: "Mini" }, entry: { ui: "ui/index.html" }, actions: [], capabilities: [],
    views: [{ id: "panel", title: "Agent", slots: ["pane", "sidebar-panel"] }, { id: "main", title: "Agent", slots: ["pane"] }] },
}) as never;

async function frameFor(itemId: string, appId: string) {
  const bridge = await import("../frame/bridge");
  const posted: unknown[] = [];
  const reg = bridge.registerFrame({ itemId, appId, win: { postMessage: (m: unknown, origin: string) => void posted.push([m, origin]) } as unknown as Window, hostOrigin: "http://127.0.0.1:7410", handler() {} });
  return { bridge, reg, posted, ready: () => bridge.markReady(reg.ctx) };
}

describe("view.params command", () => {
  it("carries the full params, and an object's own fields too", () => {
    const p = { prompt: "hello", send: true, source: "voice" };
    expect(viewParamsCommand(p)).toEqual({ type: "command", name: "view.params", args: { ...p, params: p } });
    expect(viewParamsCommand("text")).toEqual({ type: "command", name: "view.params", args: { params: "text" } });
    expect(viewParamsCommand([1])).toEqual({ type: "command", name: "view.params", args: { params: [1] } });
  });

  it("is recognised by the shared type guard apps use", () => {
    expect(isViewParamsCommand({ mini: 1, ...viewParamsCommand({ a: 1 }) })).toBe(true);
    expect(isViewParamsCommand({ mini: 1, ...viewParamsCommand(null), id: "c1" })).toBe(true);
    expect(isViewParamsCommand({ mini: 1, type: "command", name: "view.params", args: {} })).toBe(false);
    expect(isViewParamsCommand({ mini: 1, type: "command", name: "view.duplicate", args: { params: 1 } })).toBe(false);
    expect(isViewParamsCommand({ type: "command", name: "view.params", args: { params: 1 } })).toBe(false);
  });
});

describe("opening a view that is already open", () => {
  it("posts view.params to its running frame, every time", async () => {
    const s = await import("./store");
    s.apps.value = [agent()];
    s.layout.value = { mode: 1, items: [] };
    const first = s.openView({ appId: "dev.mini.agent", viewId: "panel", slot: "sidebar-panel", params: { prompt: "one", send: true } });
    expect(first).toBeTruthy();
    const f = await frameFor(first!, "dev.mini.agent");
    f.ready();
    expect(f.posted).toEqual([]); // the first open travels in init.view.params, not as a command

    const second = s.openView({ appId: "dev.mini.agent", viewId: "panel", slot: "sidebar-panel", params: { prompt: "two", send: true } });
    expect(second).toBe(first); // same instance, re-focused
    const third = s.openView({ appId: "dev.mini.agent", viewId: "panel", slot: "sidebar-panel", params: { prompt: "two", send: true } });
    expect(third).toBe(first);
    expect(f.posted).toHaveLength(2); // an identical second hand-off still arrives
    expect(f.posted[0]).toEqual([{ mini: 1, type: "command", name: "view.params", args: { prompt: "two", send: true, params: { prompt: "two", send: true } } }, "*"]);
    // The words were sent, so they are not kept: a reload of the frame would send them again (state/spentParams.ts).
    expect(s.layout.value.items.find((i) => i.id === first)?.params).toBeUndefined();
    f.reg.unregister();
  });

  it("keeps the latest params that send nothing, so a reload of the frame starts with them", async () => {
    const s = await import("./store");
    s.apps.value = [agent()];
    s.layout.value = { mode: 1, items: [] };
    const first = s.openView({ appId: "dev.mini.agent", viewId: "panel", slot: "sidebar-panel", params: { prefill: "one" } });
    const f = await frameFor(first!, "dev.mini.agent");
    f.ready();
    s.openView({ appId: "dev.mini.agent", viewId: "panel", slot: "sidebar-panel", params: { prefill: "two", conversationId: "c1" } });
    expect(f.posted).toHaveLength(1);
    expect(s.layout.value.items.find((i) => i.id === first)?.params).toEqual({ prefill: "two", conversationId: "c1" });
    f.reg.unregister();
  });

  it("does not post to a frame that has not said hello yet (its init carries the params)", async () => {
    const s = await import("./store");
    s.apps.value = [agent()];
    s.layout.value = { mode: 1, items: [] };
    const first = s.openView({ appId: "dev.mini.agent", viewId: "panel", slot: "sidebar-panel", params: { prompt: "one" } })!;
    const f = await frameFor(first, "dev.mini.agent");
    s.openView({ appId: "dev.mini.agent", viewId: "panel", slot: "sidebar-panel", params: { prompt: "two" } });
    expect(f.posted).toEqual([]);
    f.reg.unregister();
  });

  it("does not post when the open carries no params, or the view was not open", async () => {
    const s = await import("./store");
    s.apps.value = [agent()];
    s.layout.value = { mode: 1, items: [] };
    const first = s.openView({ appId: "dev.mini.agent", viewId: "panel", slot: "sidebar-panel" })!;
    const f = await frameFor(first, "dev.mini.agent");
    f.ready();
    s.openView({ appId: "dev.mini.agent", viewId: "panel", slot: "sidebar-panel" });
    expect(f.posted).toEqual([]);
    // A different view of the same app is a different instance: no command to the first.
    const other = s.openView({ appId: "dev.mini.agent", viewId: "main", slot: "pane", params: { prompt: "x" } });
    expect(other).not.toBe(first);
    expect(f.posted).toEqual([]);
    f.reg.unregister();
  });

  it("only the matching frame gets it", async () => {
    const s = await import("./store");
    s.apps.value = [agent(), agent("dev.mini.voice")];
    s.layout.value = { mode: 2, items: [] };
    const a = s.openView({ appId: "dev.mini.agent", viewId: "panel", slot: "sidebar-panel", params: { prompt: "a" } })!;
    const v = s.openView({ appId: "dev.mini.voice", viewId: "panel", slot: "pane", params: { prompt: "v" } })!;
    const fa = await frameFor(a, "dev.mini.agent"), fv = await frameFor(v, "dev.mini.voice");
    fa.ready(); fv.ready();
    s.openView({ appId: "dev.mini.agent", viewId: "panel", slot: "sidebar-panel", params: { prompt: "a2" } });
    expect(fa.posted).toHaveLength(1);
    expect(fv.posted).toEqual([]);
    fa.reg.unregister(); fv.reg.unregister();
  });
});

describe("core views with a sub-route", () => {
  it("'settings/models' opens the settings page with sub 'models' (HOST_API views/open, view.open event)", async () => {
    const s = await import("./store");
    s.layout.value = { mode: 1, items: [] };
    const id = s.openView({ appId: "core", viewId: "settings/developer" })!;
    const item = s.layout.value.items.find((i) => i.id === id)!;
    expect(item).toMatchObject({ appId: "core", viewId: "settings", params: { sub: "developer" } });
    // and an event for it lands in the same item
    s.handleEvent({ type: "view.open", at: 0, appId: "core", viewId: "settings/models", params: null } as never);
    expect(s.layout.value.items.filter((i) => i.appId === "core")).toHaveLength(1);
    expect(s.layout.value.items.find((i) => i.appId === "core")).toMatchObject({ viewId: "settings", params: { sub: "models" } });
  });
});


it("routes parsed split and instance requests to distinct running frames, with stale-instance fallback", async () => {
  const s = await import("./store");
  const { parseAppMessage } = await import("./bridgeMsg");
  s.apps.value = [agent()]; s.layout.value = { mode: 1, items: [] };
  const route = (options: object) => {
    const win = {};
    const msg = parseAppMessage({ source: win, origin: "null", data: { mini: 1, type: "openView", view: "main", ...options } }, win);
    if (msg?.type !== "openView") throw new Error("Rejected routing");
    return s.openView({ appId: "dev.mini.agent", viewId: msg.view, slot: msg.slot, instance: msg.instance, newInstance: msg.newInstance, params: msg.params });
  };
  const a = route({ slot: "pane" })!;
  const b = route({ slot: "pane", newInstance: true })!;
  expect(a).not.toBe(b);
  expect(s.layout.value.items).toHaveLength(2);
  const fa = await frameFor(a, "dev.mini.agent"), fb = await frameFor(b, "dev.mini.agent");
  fa.ready(); fb.ready();
  expect(route({ instance: a, params: { tabId: "owned" } })).toBe(a);
  expect(s.focusedId.value).toBe(a);
  expect(fa.posted).toHaveLength(1); expect(fb.posted).toHaveLength(0);
  expect(route({ instance: "gone", params: { tabId: "fallback", routedTo: "gone" } })).toBe(a);
  expect(fa.posted).toHaveLength(2);
  expect(fa.posted[1]).toEqual([
    { mini: 1, type: "command", name: "view.params", args: { tabId: "fallback", routedTo: "gone", routedFallback: true, params: { tabId: "fallback", routedTo: "gone", routedFallback: true } } },
    "*",
  ]);
  const popFocus = vi.fn();
  const popParams = vi.fn(() => true);
  const popup = vi.fn(() => ({ closed: false, focus: popFocus, __MINI_SHELL__: { popParams } }));
  Object.assign(window, { open: popup });
  route({ slot: "window", newInstance: true, params: { tabId: "moved" } });
  expect(popup).toHaveBeenCalledWith(expect.stringContaining("pop"), "_blank", expect.any(String));
  const openedUrl = new URL((popup.mock.calls[0] as unknown[])[0] as string);
  const popInstance = `pop_${openedUrl.searchParams.get("window")!}`;
  expect(route({ instance: popInstance, params: { tabId: "moved", routedTo: popInstance } })).toBe(popInstance);
  expect(popFocus).toHaveBeenCalledTimes(1);
  expect(popParams).toHaveBeenCalledWith({ tabId: "moved", routedTo: popInstance });
  expect(fa.posted).toHaveLength(2); // main-pane never received the live pop-out's handoff!
  expect(s.layout.value.items).toHaveLength(2);
  const channel = globalThis.BroadcastChannel;
  vi.stubGlobal("BroadcastChannel", undefined);
  // A popup that refuses (its handoff queue is full) is alive: the opener says so and does not hand the request elsewhere.
  popParams.mockReturnValueOnce(false);
  expect(route({ instance: popInstance, params: { tabId: "refused", routedTo: popInstance } })).toBe(popInstance);
  expect(fa.posted).toHaveLength(2);
  expect(s.toasts.value.at(-1)?.text).toContain("could not take the request");
  // A popup whose shell has not loaded yet (no hook) falls back to the main pane.
  const hook = popup.mock.results[0]!.value as { __MINI_SHELL__?: unknown };
  const saved = hook.__MINI_SHELL__;
  delete hook.__MINI_SHELL__;
  expect(route({ instance: popInstance, params: { tabId: "not-ready", routedTo: popInstance } })).toBe(a);
  hook.__MINI_SHELL__ = saved;
  expect(fa.posted).toHaveLength(3);
  expect(fa.posted[2]).toEqual([expect.objectContaining({ args: expect.objectContaining({ tabId: "not-ready", routedFallback: true }) }), "*"]);
  vi.stubGlobal("BroadcastChannel", channel);
  fa.reg.unregister(); fb.reg.unregister();
});

it("rediscovers live browser and desktop pop-outs across a main-shell reload without falsely falling back to main panes", async () => {
  // 1. Browser (`mini serve`) popup survives opener reload even when BroadcastChannel messages are queued asynchronously
  //    and `openView` runs BEFORE discovery has settled!
  const peers = new Set<{ name: string; onmessage?: (ev: { data: unknown }) => void }>();
  vi.stubGlobal("BroadcastChannel", class {
    onmessage?: (ev: { data: unknown }) => void;
    constructor(readonly name: string) { peers.add(this); }
    postMessage(data: unknown) {
      const snapshot = structuredClone(data);
      setTimeout(() => {
        for (const p of peers) if (p !== this && p.name === this.name) p.onmessage?.({ data: snapshot });
      }, 20);
    }
    close() { peers.delete(this); }
  });

  const popInit = await import("./popWindows");
  const receivedInPopup: unknown[] = [];
  let popupRefuses = false;
  const closePopup = popInit.bindWebPopSelf("web_survives", "dev.mini.agent", "main", (p) => { if (popupRefuses) return false; receivedInPopup.push(p); return true; });
  await vi.advanceTimersByTimeAsync(30);

  // Simulate main-shell full reload: wipe window state + module cache, and call `openView` BEFORE discovery settles!
  delete (window as unknown as Record<string, unknown>).__MINI_POP_STATE__;
  vi.resetModules();
  const sWeb = await import("./store");
  sWeb.apps.value = [agent()];
  sWeb.layout.value = { mode: 1, items: [] };
  const mainPane = sWeb.openView({ appId: "dev.mini.agent", viewId: "main", slot: "pane" })!;
  const fMain = await frameFor(mainPane, "dev.mini.agent");
  fMain.ready();

  // Targeted open arrives BEFORE any BroadcastChannel discovery message has been delivered
  expect(sWeb.openView({ appId: "dev.mini.agent", viewId: "main", instance: "pop_web_survives", params: { tabId: "live", routedTo: "pop_web_survives" } })).toBe("pop_web_survives");
  expect(receivedInPopup).toEqual([]); // queued asynchronously, not yet delivered
  expect(fMain.posted).toEqual([]); // must NOT prematurely fall back to main pane!

  await vi.advanceTimersByTimeAsync(60);
  expect(receivedInPopup).toEqual([{ tabId: "live", routedTo: "pop_web_survives" }]);
  await vi.advanceTimersByTimeAsync(500);
  expect(fMain.posted).toEqual([]); // main pane STILL never stole the live popup's tab!

  // A live popup that refuses (its handoff queue is full) answers `accepted:false`: the opener says so, and no other view gets it.
  popupRefuses = true;
  expect(sWeb.openView({ appId: "dev.mini.agent", viewId: "main", instance: "pop_web_survives", params: { tabId: "full", routedTo: "pop_web_survives" } })).toBe("pop_web_survives");
  await vi.advanceTimersByTimeAsync(500);
  expect(sWeb.toasts.value.at(-1)?.text).toContain("could not take the request");
  expect(fMain.posted).toEqual([]);
  expect(receivedInPopup).toHaveLength(1);
  popupRefuses = false;

  // Simulate a popup that disappeared without delivering `closed` (e.g., closed while opener was reloading):
  // bounded probe timeout falls back cleanly to main pane with `routedFallback: true`
  expect(sWeb.openView({ appId: "dev.mini.agent", viewId: "main", instance: "pop_web_vanished", params: { tabId: "vanished", routedTo: "pop_web_vanished" } })).toBe("pop_web_vanished");
  expect(fMain.posted).toEqual([]);
  await vi.advanceTimersByTimeAsync(300);
  expect(fMain.posted).toHaveLength(1);
  expect(fMain.posted[0]).toEqual([
    { mini: 1, type: "command", name: "view.params", args: { tabId: "vanished", routedTo: "pop_web_vanished", routedFallback: true, params: { tabId: "vanished", routedTo: "pop_web_vanished", routedFallback: true } } },
    "*",
  ]);

  // Once the live popup explicitly closes and broadcasts `closed`, subsequent opens fall back immediately
  closePopup();
  await vi.advanceTimersByTimeAsync(30);
  expect(sWeb.openView({ appId: "dev.mini.agent", viewId: "main", instance: "pop_web_survives", params: { tabId: "closed", routedTo: "pop_web_survives" } })).toBe(mainPane);
  expect(fMain.posted).toHaveLength(2);
  expect(fMain.posted[1]).toEqual([
    { mini: 1, type: "command", name: "view.params", args: { tabId: "closed", routedTo: "pop_web_survives", routedFallback: true, params: { tabId: "closed", routedTo: "pop_web_survives", routedFallback: true } } },
    "*",
  ]);
  fMain.reg.unregister();

  // 2. Desktop reload before `windows` IPC arrives: optimistically asks native window table, and falls back only on `pop_not_found`
  const ipcPosted: Record<string, unknown>[] = [];
  Object.assign(window, {
    __MINI__: { desktop: true, windows: true, windowId: "main" },
    ipc: { postMessage: (raw: string) => ipcPosted.push(JSON.parse(raw)) },
  });
  delete (window as unknown as Record<string, unknown>).__MINI_POP_STATE__;
  vi.resetModules();

  const sDesk = await import("./store");
  const popDesk = await import("./popWindows");
  sDesk.apps.value = [agent()];
  sDesk.layout.value = { mode: 1, items: [] };
  const deskMain = sDesk.openView({ appId: "dev.mini.agent", viewId: "main", slot: "pane" })!;
  const fDesk = await frameFor(deskMain, "dev.mini.agent");
  fDesk.ready();

  // Live desktop pop-out `pop_win_2` before `receiveWindows` has arrived
  expect(sDesk.openView({ appId: "dev.mini.agent", viewId: "main", instance: "pop_win_2", params: { tabId: "desk_live", routedTo: "pop_win_2" } })).toBe("pop_win_2");
  expect(ipcPosted).toHaveLength(1);
  expect(ipcPosted[0]).toMatchObject({ type: "window.open", appId: "dev.mini.agent", viewId: "main", instance: "win_2", params: { tabId: "desk_live", routedTo: "pop_win_2" } });
  popDesk.receiveWindowResult({ nonce: ipcPosted[0].nonce, ok: true, windowId: "win_2", reused: true });
  await Promise.resolve();
  expect(fDesk.posted).toEqual([]);

  // Closed desktop pop-out `pop_win_9` answers `pop_not_found` -> falls back cleanly with `routedFallback: true`
  expect(sDesk.openView({ appId: "dev.mini.agent", viewId: "main", instance: "pop_win_9", params: { tabId: "desk_gone", routedTo: "pop_win_9" } })).toBe("pop_win_9");
  expect(ipcPosted).toHaveLength(2);
  popDesk.receiveWindowResult({ nonce: ipcPosted[1].nonce, ok: false, error: "pop_not_found" });
  await Promise.resolve();
  expect(fDesk.posted).toHaveLength(1);
  expect(fDesk.posted[0]).toEqual([
    { mini: 1, type: "command", name: "view.params", args: { tabId: "desk_gone", routedTo: "pop_win_9", routedFallback: true, params: { tabId: "desk_gone", routedTo: "pop_win_9", routedFallback: true } } },
    "*",
  ]);
  fDesk.reg.unregister();
  delete (window as unknown as Record<string, unknown>).__MINI__;
  delete (window as unknown as Record<string, unknown>).ipc;
  delete (window as unknown as Record<string, unknown>).__MINI_POP_STATE__;
});

it("desktop: a lost or late answer is unconfirmed, so a pane move keeps its source and a routed hand-off does not fall back", async () => {
  const ipcPosted: Record<string, unknown>[] = [];
  Object.assign(window, {
    __MINI__: { desktop: true, windows: true, windowId: "main" },
    ipc: { postMessage: (raw: string) => ipcPosted.push(JSON.parse(raw)) },
  });
  delete (window as unknown as Record<string, unknown>).__MINI_POP_STATE__;
  vi.resetModules();
  const s = await import("./store");
  const pop = await import("./popWindows");
  s.apps.value = [agent()];
  s.layout.value = { mode: 1, items: [] };
  const pane = s.openView({ appId: "dev.mini.agent", viewId: "main", slot: "pane", params: { tabId: "t" } })!;

  // Move the pane into a window; the desktop's answer says the outcome is unknown (native deadline).
  s.popOut({ appId: "dev.mini.agent", viewId: "main", params: { tabId: "t" } });
  expect(ipcPosted.at(-1)).toMatchObject({ type: "window.open" });
  pop.receiveWindowResult({ nonce: ipcPosted.at(-1)!.nonce, ok: false, unconfirmed: true, windowId: "win_2", error: "That window did not confirm the request." });
  await vi.advanceTimersByTimeAsync(0);
  expect(s.layout.value.items.some((i) => i.id === pane)).toBe(true); // never closed on an unknown outcome
  expect(s.toasts.value.at(-1)?.text).toContain("did not confirm");

  // No answer at all (the opener's own timeout): the same.
  s.popOut({ appId: "dev.mini.agent", viewId: "main", params: { tabId: "t" } });
  await vi.advanceTimersByTimeAsync(pop.ANSWER_MS + 1);
  expect(s.layout.value.items.some((i) => i.id === pane)).toBe(true);

  // A routed hand-off to a live pop-out whose answer is unconfirmed is not re-routed to a main-window view (no second copy).
  const before = s.layout.value.items.length;
  s.openView({ appId: "dev.mini.agent", viewId: "main", instance: "pop_win_2", params: { tabId: "x", routedTo: "pop_win_2" } });
  pop.receiveWindowResult({ nonce: ipcPosted.at(-1)!.nonce, ok: false, unconfirmed: true, windowId: "win_2", error: "That window did not confirm the request." });
  await vi.advanceTimersByTimeAsync(0);
  expect(s.layout.value.items.length).toBe(before);

  delete (window as unknown as Record<string, unknown>).__MINI__;
  delete (window as unknown as Record<string, unknown>).ipc;
  delete (window as unknown as Record<string, unknown>).__MINI_POP_STATE__;
});
