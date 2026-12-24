// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import * as bridge from "./bridge";
import { apps, contexts, focusedId, hooks, layout, toasts, winW, openView } from "../state/store";
import { sidebarEntries, entries } from "../state/sidebar";
import { sidebarCommand } from "./sidebar/commands";
import { runUiInvoke } from "./uiInvoke";
import { runCommand } from "./commands";
import { runNativeAppMenuCommand } from "../state/nativeAppMenu";
import { api } from "../api/client";
import { pressTopbarAction } from "../state/topbarActions";
import { visibleFrames } from "../state/frames";
import { orderFrames } from "../state/uiFrames";
import type { SbEntry } from "../state/sidebarModel";
import { parseToolbarState } from "@mini/types/toolbar";
import { toolbarStates } from "../state/toolbar";
import { layoutMode } from "../state/layoutModeModel";
import { takeGlowAsk, takeGlowPane } from "../state/glowOpen";
import { takeBesideAsk } from "../state/besideOpen";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };

vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null }, arrange: vi.fn() }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));
const appId = "dev.mini.browser";
const app = { id: appId, enabled: true, manifest: { name: "Browser", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], actions: [{ id: "browser.new", handler: "ui", title: "New tab", input: {}, sideEffect: "none" }] } } as unknown as InstalledApp;
let registrations: ReturnType<typeof bridge.registerFrame>[];
let root: HTMLElement;
const row: SbEntry = { appId, id: "tab", kind: "tab", title: "Example", badge: "Chromium", ownerInstance: "b", state: { active: true } };
beforeEach(() => {
  apps.value = [app]; winW.value = 1600;
  contexts.value = { active: { workspace: "local:a" }, local: [], accounts: [] } as never;
  layout.value = { mode: 2, items: ["a", "b"].map((id) => ({ id, appId, viewId: "main", slot: "pane" })) };
  focusedId.value = "a";
  registrations = ["a", "b"].map((itemId) => {
    const r = bridge.registerFrame({ itemId, appId, hostOrigin: "http://localhost", win: { postMessage: vi.fn() } as unknown as Window, handler: vi.fn() });
    r.ctx.context = { workspace: "local:a" };
    bridge.markReady(r.ctx); return r;
  });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { render(null, root); root.remove(); registrations.forEach((r) => r.unregister()); vi.restoreAllMocks(); sidebarEntries.value = []; });
it("opens a pane beside the caller and delivers the review only once that Editor is visible", async () => {
  const editor = "dev.mini.editor";
  apps.value = [app, { ...app, id: editor }];
  layout.value = { mode: 1, items: [must(layout.value.items[0])] };
  const call = vi.spyOn(bridge, "callFrame").mockResolvedValue({ output: { review: "shown" } });
  const result = vi.spyOn(api, "uiResult").mockResolvedValue({} as never);
  const input = { path: "notes.md", review: { path: "notes.md" } };
  const pending = runUiInvoke({ type: "action.ui_invoke", at: 1, invocation: "review", appId: editor, action: "editor.open.v1", input });
  const target = must(layout.value.items.find((item) => item.appId === editor));
  expect(layout.value.mode).toBe(2);
  expect(must(layout.value.items[0]).id).toBe("a");
  const registration = bridge.registerFrame({ itemId: target.id, appId: editor, hostOrigin: "http://localhost",
    win: { postMessage: vi.fn() } as unknown as Window, handler: vi.fn() });
  registrations.push(registration);
  registration.ctx.context = { workspace: "local:a" };
  bridge.markReady(registration.ctx);
  const previous = visibleFrames.value;
  try {
    await new Promise((resolve) => setTimeout(resolve, 75));
    expect(call).not.toHaveBeenCalled();
    visibleFrames.value = new Set([target.id]);
    await pending;
    expect(call).toHaveBeenCalledWith(registration.ctx, "editor.open.v1", input, 30_000, undefined, expect.anything());
    expect(result).toHaveBeenCalledWith("review", { output: { review: "shown" } });
  } finally {
    visibleFrames.value = previous;
  }
});

it("refuses a shown reply when the handling pane disappeared during delivery", async () => {
  const previous = visibleFrames.value;
  visibleFrames.value = new Set(["b"]);
  try {
    const call = vi.spyOn(bridge, "callFrame").mockImplementation(async () => {
      visibleFrames.value = new Set();
      return { output: { review: "shown" } };
    });
    const result = vi.spyOn(api, "uiResult").mockResolvedValue({} as never);
    await runUiInvoke({ type: "action.ui_invoke", at: 1, invocation: "review", appId,
      action: "editor.open.v1", input: { review: {} } });
    expect(must(call.mock.calls[0])[0].itemId).toBe("b");
    expect(result).toHaveBeenCalledWith("review", { error: expect.objectContaining({ message: expect.stringContaining("no longer visible") }) });
  } finally {
    visibleFrames.value = previous;
  }
});

describe("multiple Browser panes", () => {
  it("delivers Close Tab and native Browser commands once each to the focused pane", async () => {
    focusedId.value = "b";
    runCommand("closeView");
    await runNativeAppMenuCommand("browser.newTab", []);
    await runNativeAppMenuCommand("browser.history", []);
    await runNativeAppMenuCommand("browser.downloads", []);
    expect(registrations[0]!.ctx.win.postMessage).not.toHaveBeenCalled();
    expect(vi.mocked(registrations[1]!.ctx.win.postMessage).mock.calls).toEqual([
      [{ mini: 1, type: "command", name: "browser.closeTab", args: {} }, "*"],
      [{ mini: 1, type: "command", name: "browser.newTab", args: {} }, "*"],
      [{ mini: 1, type: "command", name: "browser.history", args: {} }, "*"],
      [{ mini: 1, type: "command", name: "browser.downloads", args: {} }, "*"],
    ]);
  });
  it("ignores a stale Browser menu command after focus moves to another app", async () => {
    layout.value = { mode: 2, items: [layout.value.items[0]!, { id: "notes", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] };
    focusedId.value = "notes";
    await runNativeAppMenuCommand("browser.newTab", []);
    for (const r of registrations) expect(r.ctx.win.postMessage).not.toHaveBeenCalled();
  });
  it.each([true, false])("waits for the target pane to be ready (still focused: %s)", async (stay) => {
    const target = registrations[1]!.ctx;
    target.ready = false;
    focusedId.value = "b";
    const delivery = runNativeAppMenuCommand("browser.newTab", []);
    expect(target.win.postMessage).not.toHaveBeenCalled();
    if (!stay) focusedId.value = "a";
    bridge.markReady(target);
    await delivery;
    expect(target.win.postMessage).toHaveBeenCalledTimes(stay ? 1 : 0);
    expect(registrations[0]!.ctx.win.postMessage).not.toHaveBeenCalled();
  });
  it("delivers a pending shortcut to the only Browser dock after its handshake", async () => {
    layout.value = { mode: 1, items: [{ ...layout.value.items[1]!, slot: "dock" }] };
    focusedId.value = null;
    const target = registrations[1]!.ctx;
    target.ready = false;
    runCommand("closeView");
    bridge.markReady(target);
    await vi.waitFor(() => expect(target.win.postMessage).toHaveBeenCalledOnce());
    expect(registrations[0]!.ctx.win.postMessage).not.toHaveBeenCalled();
  });
  it("activates the sidebar row in its visible owner, not the first pane", async () => {
    const call = vi.spyOn(bridge, "callFrame").mockResolvedValue({ output: { ok: true } });
    await sidebarCommand(row, "activate");
    expect(focusedId.value).toBe("b");
    expect(call).toHaveBeenCalledWith(registrations[1]!.ctx, "sidebar.activate", { id: "tab" }, 5000);
    expect(call).toHaveBeenCalledTimes(1);
  });
  it("going back to a place from a row's menu shows the app first, so a place never opens in a hidden frame", async () => {
    const call = vi.spyOn(bridge, "callFrame").mockResolvedValue({ output: { done: true } });
    const note: SbEntry = { appId, id: "n_1", kind: "item", title: "Queue notes" };
    focusedId.value = null;
    await sidebarCommand(note, "action", { action: "place" });
    expect(focusedId.value).toBe("a");
    expect(call).toHaveBeenCalledWith(registrations[0]!.ctx, "sidebar.action", { id: "n_1", action: "place" }, 5000);
    // Another place on a pinned page ("Back to Bulk API, halfway down") shows the app first too.
    focusedId.value = null;
    await sidebarCommand(note, "action", { action: "place:p1" });
    expect(focusedId.value).toBe("a");
    // Any other action leaves the focus where it was, forgetting a place included.
    focusedId.value = "b";
    await sidebarCommand(note, "action", { action: "spot" });
    await sidebarCommand(note, "action", { action: "forgetPlace:p1" });
    expect(focusedId.value).toBe("b");
  });
  it("falls back for a stale or hidden owner", async () => {
    const call = vi.spyOn(bridge, "callFrame").mockResolvedValue({ output: {} });
    layout.value = { ...layout.value, mode: 1 };
    await sidebarCommand(row, "activate");
    expect(focusedId.value).toBe("a");
    expect(must(call.mock.calls[0])[0].itemId).toBe("a");
  });
  it("preserves the badge and selects only the focused owner's active row", () => {
    sidebarEntries.value = [row];
    expect(entries.value[0]).toMatchObject({ badge: "Chromium", ownerInstance: "b" });
    expect(entries.value[0]!.selected).not.toBe(true);
    focusedId.value = "b";
    expect(entries.value[0]!.selected).toBe(true);
  });
  it("routes a TopBand action through the host and into focused pane B", async () => {
    focusedId.value = "b";
    const context = { workspace: "local:browser-test" };
    for (const registration of registrations) registration.ctx.context = context;
    const call = vi.spyOn(bridge, "callFrame").mockResolvedValue({ output: { tabId: "new" } });
    const result = vi.spyOn(api, "uiResult").mockResolvedValue({} as never);
    vi.spyOn(api, "invoke").mockImplementation(async () => {
      await runUiInvoke({ type: "action.ui_invoke", at: 1, invocation: "invoke1", appId, action: "browser.new", input: {}, context });
      return { status: "completed", output: {} } as never;
    });
    await pressTopbarAction(appId, { id: "new", title: "New tab", action: "browser.new", icon: "plus" });
    expect(api.invoke).toHaveBeenCalledWith({ action: "browser.new", input: {} });
    expect(must(call.mock.calls[0])[0].itemId).toBe("b");
    expect(result).toHaveBeenCalledWith("invoke1", { output: { tabId: "new" } });
  });
  it("keeps declared handler priority and uses focused instance only to break ties", () => {
    const a = { instance: "a", viewId: "main", slot: "pane", ready: true };
    const b = { ...a, instance: "b" };
    const handler = { ...a, instance: "c", viewId: "reader" };
    expect(orderFrames([a, b], { preferredInstance: "b" })).toEqual([b, a]);
    expect(orderFrames([a, b, handler], { preferredInstance: "b", handlerView: "reader" })).toEqual([handler, b, a]);
  });
  it("delivers warm parameters only to an explicitly targeted frame", () => {
    const params = { tabId: "tab", adoptFrom: "a", moveTab: true };
    openView({ appId, viewId: "main", instance: "b", params });
    expect(focusedId.value).toBe("b");
    expect(registrations[0]!.ctx.win.postMessage).not.toHaveBeenCalled();
    expect(registrations[1]!.ctx.win.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: "command", name: "view.params", args: expect.objectContaining({ params }) }), "*");
    expect(layout.value.items[1]!.params).toEqual(params);
    expect(layout.value.items).toHaveLength(2);
  });
  it("stores parameters for a target that is still handshaking", () => {
    registrations[1]!.ctx.ready = false;
    openView({ appId, viewId: "main", instance: "b", params: { tabId: "pending" } });
    expect(registrations[1]!.ctx.win.postMessage).not.toHaveBeenCalled();
    expect(layout.value.items[1]!.params).toEqual({ tabId: "pending" });
  });
});


it("routes AppFrame openView messages through to split panes, targeted params, and pop-out windows", async () => {
  Object.assign(window, { __MINI__: { token: "shell-token", hostUrl: "http://localhost" } });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  await (await import("../api/client")).bootstrap();
  const { AppFrame } = await import("./AppFrame");
  vi.spyOn(api, "appToken").mockResolvedValue({ token: "app-token" });
  vi.spyOn(api, "settings").mockResolvedValue({} as never);
  vi.spyOn(api, "started").mockResolvedValue({} as never);
  const popup = vi.spyOn(window, "open").mockReturnValue({} as Window);
  const original = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow");
  const win = { postMessage: vi.fn() } as unknown as Window;
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", { configurable: true, get: () => win });
  registrations[0].unregister();
  try {
    await act(async () => { render(h(AppFrame, { item: layout.value.items[0], app }), root); });
    const send = async (options: object) => act(async () => {
      window.dispatchEvent(new MessageEvent("message", { source: win, origin: "null", data: { mini: 1, type: "openView", view: "main", ...options } }));
    });
    await send({ slot: "pane", newInstance: true, params: { tabId: "split" } });
    expect(layout.value.items).toHaveLength(3);
    expect(layout.value.items[2].params).toEqual({ tabId: "split" });
    await send({ instance: "b", params: { tabId: "owned" } });
    expect(focusedId.value).toBe("b");
    expect(registrations[1].ctx.win.postMessage).toHaveBeenCalledWith(expect.objectContaining({ name: "view.params", args: expect.objectContaining({ tabId: "owned" }) }), "*");
    await send({ slot: "window", params: { tabId: "window" } });
    expect(popup).toHaveBeenCalled();
    expect(layout.value.items).toHaveLength(3);
    // Kin: a hand-off's source is the calling app's own row; the shell names the caller, whatever app the params claimed.
    await send({ instance: "b", params: { tabId: "kin", kinFrom: { id: "t7", appId: "dev.mini.agent" } } });
    expect(registrations[1].ctx.win.postMessage).toHaveBeenCalledWith(expect.objectContaining({ name: "view.params", args: expect.objectContaining({ tabId: "kin", kinFrom: { id: "t7", appId } }) }), "*");
    // AGT-11: a named open of the app's own view says so, with an Undo that takes the new pane away again.
    const three = layout.value;
    await send({ slot: "pane", newInstance: true, params: { tabId: "named" }, undoName: "Tidy Downloads" });
    expect(layout.value.items.some((i) => (i.params as { tabId?: string } | undefined)?.tabId === "named")).toBe(true);
    const said = toasts.value[toasts.value.length - 1];
    expect(said).toMatchObject({ text: "Opened “Tidy Downloads” in a pane", action: "Undo", from: "Browser" });
    act(() => said?.onAction?.());
    expect(layout.value).toEqual(three);
    const as = vi.spyOn(api, "openViewAs").mockResolvedValue({} as never);
    await send({ app: "dev.mini.editor", params: { path: "a.ts", kinFrom: "t7" } });
    await vi.waitFor(() => expect(as).toHaveBeenCalledWith("app-token", expect.objectContaining({ appId: "dev.mini.editor", params: { path: "a.ts", kinFrom: { id: "t7", appId } } })));
    // A teammate's item in another app: opened as this app, so the host checks its grant, with the key and nothing else.
    as.mockClear();
    const team = { account: "acc", org: "org", workspace: "acc/ws" };
    await send({ type: "shared.open", app: "dev.mini.canvas", key: "launch", context: team, params: { path: "/etc" }, view: "save" });
    await vi.waitFor(() => expect(as).toHaveBeenCalledWith("app-token", { appId: "dev.mini.canvas", params: { sharedItem: "launch" }, context: team }));
    // `arrive: "glow"`: the app's own view is marked at once. Another app's goes through the host, whose request does not
    // carry it: the shell keeps the ask for the open that comes back, and drops it when the host says no.
    await send({ slot: "pane", newInstance: true, params: { tabId: "lit" }, arrive: "glow" });
    const lit = layout.value.items.find((i) => (i.params as { tabId?: string } | undefined)?.tabId === "lit");
    expect(lit && takeGlowPane(lit.id)).toBe(true);
    as.mockClear();
    await send({ app: "dev.mini.canvas", slot: "pane", arrive: "glow" });
    await vi.waitFor(() => expect(as).toHaveBeenCalledTimes(1));
    expect(as.mock.calls[0]?.[1]).not.toHaveProperty("arrive");
    expect(takeGlowAsk("dev.mini.canvas", "main")).toBe(true);
    as.mockRejectedValueOnce(new Error("no grant"));
    await send({ app: "dev.mini.canvas", slot: "pane", arrive: "glow" });
    await vi.waitFor(() => expect(as).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 0));
    expect(takeGlowAsk("dev.mini.canvas", "main")).toBe(false);
    // `beside`, another app's view: the host is asked as before and hears nothing of it, and a refusal leaves no ask behind.
    const same = (x: { workspace: string }, y: { workspace: string }) => x.workspace === y.workspace;
    as.mockClear();
    await send({ app: "dev.mini.canvas", context: team, beside: true });
    await vi.waitFor(() => expect(as).toHaveBeenCalledTimes(1));
    expect(as.mock.calls[0]).toEqual(["app-token", expect.objectContaining({ appId: "dev.mini.canvas", viewId: "main", context: team })]);
    expect(as.mock.calls[0]?.[1]).not.toHaveProperty("beside");
    expect(takeBesideAsk("dev.mini.canvas", "main", team, same)).toBe(true);
    as.mockRejectedValueOnce(new Error("no grant"));
    await send({ app: "dev.mini.canvas", context: team, beside: true });
    await vi.waitFor(() => expect(as).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 0));
    expect(takeBesideAsk("dev.mini.canvas", "main", team, same)).toBe(false);
    // The app's own view goes the same way as a sidebar answer's, with its own id and never one the message could name.
    const beside = vi.spyOn(hooks, "openBeside").mockResolvedValue(null);
    const before = layout.value;
    await send({ params: { tabId: "far" }, context: team, beside: true, appId: "dev.mini.canvas" });
    expect(beside).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ appId, viewId: "main", params: { tabId: "far" }, context: team }));
    expect(layout.value).toBe(before);
  } finally {
    vi.unstubAllGlobals();
    render(null, root);
    if (original) Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", original);
  }
});

it("closes the frame's own view on closeView, and hands ifOpen params only to a view that is open, without focus", async () => {
  Object.assign(window, { __MINI__: { token: "shell-token", hostUrl: "http://localhost" } });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  await (await import("../api/client")).bootstrap();
  const { AppFrame } = await import("./AppFrame");
  vi.spyOn(api, "appToken").mockResolvedValue({ token: "app-token" });
  vi.spyOn(api, "settings").mockResolvedValue({} as never);
  vi.spyOn(api, "started").mockResolvedValue({} as never);
  const notes = "dev.mini.notes";
  apps.value = [app, { ...app, id: notes, manifest: { ...app.manifest, name: "Notes", views: [{ id: "about", slots: ["sidebar-panel", "pane"] }] } } as unknown as InstalledApp];
  const original = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow");
  const win = { postMessage: vi.fn() } as unknown as Window;
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", { configurable: true, get: () => win });
  registrations[0].unregister();
  const as = vi.spyOn(api, "openViewAs").mockResolvedValue({} as never);
  try {
    await act(async () => { render(h(AppFrame, { item: layout.value.items[0], app }), root); });
    const send = async (data: object) => act(async () => {
      window.dispatchEvent(new MessageEvent("message", { source: win, origin: "null", data: { mini: 1, ...data } }));
    });
    // Nothing of Notes is open: an ifOpen request opens nothing and never reaches the host.
    await send({ type: "openView", app: notes, view: "about", slot: "sidebar-panel", params: { url: "https://a.example/" }, ifOpen: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(as).not.toHaveBeenCalled();
    expect(layout.value.items.some((i) => i.appId === notes)).toBe(false);
    // The panel is open: the host is asked (the grant), and its view.open hands the panel the params without taking the focus.
    layout.value = { ...layout.value, items: [...layout.value.items, { id: "side", appId: notes, viewId: "about", slot: "sidebar-panel", params: { url: "https://old.example/" } }] };
    const side = bridge.registerFrame({ itemId: "side", appId: notes, hostOrigin: "http://localhost", win: { postMessage: vi.fn() } as unknown as Window, handler: vi.fn() });
    bridge.markReady(side.ctx);
    focusedId.value = "a";
    await send({ type: "openView", app: notes, view: "about", slot: "sidebar-panel", params: { url: "https://b.example/" }, ifOpen: true });
    await vi.waitFor(() => expect(as).toHaveBeenCalledWith("app-token", expect.objectContaining({ appId: notes, viewId: "about", params: { url: "https://b.example/" } })));
    // What the host's view.open does next: store.openView takes the noted request.
    expect(openView({ appId: notes, viewId: "about", slot: "sidebar-panel", params: { url: "https://b.example/" } })).toBe("side");
    expect(focusedId.value).toBe("a");
    expect(layout.value.items.find((i) => i.id === "side")?.params).toEqual({ url: "https://b.example/" });
    expect(side.ctx.win.postMessage).toHaveBeenCalledWith(expect.objectContaining({ name: "view.params", args: expect.objectContaining({ url: "https://b.example/" }) }), "*");
    side.unregister();
    // closeView closes the sender's own view only.
    await send({ type: "closeView" });
    expect(layout.value.items.map((i) => i.id)).toEqual(["b", "side"]);
  } finally {
    vi.unstubAllGlobals();
    render(null, root);
    if (original) Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", original);
  }
});

// The first test here loads the whole frame, about 4 s alone.
it("consumes held Reopen on the Shell toolbar without dispatching more than two deliberate presses", async () => {
  const previousToolbars = toolbarStates.value, previousMode = layoutMode.value, previousApps = apps.value;
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  try {
    const { Frame } = await import("./Frame");
    const state = parseToolbarState({
      v: 1, url: "https://focused.example/page", text: "focused.example", security: "secure", web: true,
      private: false, agent: false, canBack: false, canForward: false, loading: false, tabs: 1, items: [], menu: [],
    });
    if (!state) throw new Error("Invalid Browser toolbar fixture");
    act(() => {
      focusedId.value = "b";
      toolbarStates.value = { b: state };
      apps.value = [{ ...app, scope: { kind: "user" }, version: "1.0.0", required: false }];
      layoutMode.value = "shell";
      render(h(Frame, {}), root);
    });
    const address = root.querySelector<HTMLButtonElement>(".topband button.bb-text");
    expect(address?.getAttribute("aria-label")).toContain("focused.example");
    address!.focus();
    expect(document.activeElement).toBe(address);

    const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    const key = { key: "T", code: "KeyT", shiftKey: true, metaKey: mac, ctrlKey: !mac };
    const press = (init: KeyboardEventInit, repeat = false) => {
      const event = new KeyboardEvent("keydown", { ...init, repeat, bubbles: true, cancelable: true });
      act(() => { address!.dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(true);
    };
    const commands = (index: number) => vi.mocked(registrations[index]!.ctx.win.postMessage).mock.calls
      .flatMap(([msg]) => msg?.type === "command" && typeof msg.name === "string" && msg.name.startsWith("browser.") ? [msg.name] : []);
    press(key);
    press(key, true);
    press(key, true);
    act(() => { address!.dispatchEvent(new KeyboardEvent("keyup", { ...key, bubbles: true })); });
    press(key);
    expect(commands(1)).toEqual(["browser.reopenClosedTab", "browser.reopenClosedTab"]);
    expect(commands(0)).toEqual([]);

    // Ctrl+Tab no longer steps a tab from here: it opens the Browser's recent tabs list, so the
    // Browser frame is told the step (and a held Ctrl+Tab is one press).
    const recents = (index: number) => vi.mocked(registrations[index]!.ctx.win.postMessage).mock.calls
      .flatMap(([msg]) => msg?.type === "shell.recents" ? [msg.act] : []);
    press({ key: "Tab", code: "Tab", ctrlKey: true });
    press({ key: "Tab", code: "Tab", ctrlKey: true }, true);
    expect(recents(1)).toEqual(["next"]);
    expect(recents(0)).toEqual([]);
    expect(commands(1)).toEqual(["browser.reopenClosedTab", "browser.reopenClosedTab"]);
  } finally {
    act(() => { render(null, root); toolbarStates.value = previousToolbars; layoutMode.value = previousMode; apps.value = previousApps; });
    vi.unstubAllGlobals();
  }
}, 60_000);
