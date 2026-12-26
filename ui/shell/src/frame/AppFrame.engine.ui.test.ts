// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { AppFrame } from "./AppFrame";
import { notifyPlaced } from "./layer/placed";
import { frameById } from "./bridge";
import { api } from "../api/client";
import * as client from "../api/client";
import { sidebarHidden, sidebarSheet, sidebarToggleStyle, layout, winW } from "../state/store";
import { setTabDrag, tabDrag } from "../state/tabDrag";
import { occlusionReasons } from "../state/occlusion";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };
const appId = "dev.mini.browser";
const item = { id: "b", appId, viewId: "main", slot: "pane" as const, params: { old: true } };
const app = { id: appId, version: "1.0.0", enabled: true, manifest: { name: "Browser", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } } as unknown as InstalledApp;
let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({ postMessage: vi.fn() } as unknown as Window);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
  vi.spyOn(api, "appToken").mockResolvedValue({ token: "token_0123456789" } as never);
  vi.spyOn(api, "settings").mockResolvedValue({});
  vi.spyOn(api, "started").mockResolvedValue({} as never);
  layout.value = { mode: 1, items: [item] }; winW.value = 1600;
});
afterEach(() => { act(() => render(null, root)); root.remove(); setTabDrag(null); sidebarHidden.value = false; sidebarToggleStyle.value = "overlay"; vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it("sends initial sidebar visibility and the latest params after an asynchronous handshake", async () => {
  let finish!: (s: Record<string, unknown>) => void;
  vi.mocked(api.settings).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  sidebarHidden.value = true; sidebarSheet.value = false;
  await act(async () => render(h(AppFrame, { item, app }), root));
  const frame = must(frameById(item.id));
  const post = vi.spyOn(frame.win, "postMessage");
  frame.handler({ type: "hello" });
  const latest = { ...item, params: { tabId: "tab", adoptFrom: "a", moveTab: true } };
  await act(async () => render(h(AppFrame, { item: latest, app }), root));
  await act(async () => { finish({}); await Promise.resolve(); });
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: "init", desktop: false, view: expect.objectContaining({ params: latest.params }) }), "*");
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: "sidebar", visible: false }), "*");
});
it("brokers engine requests using the registered caller and returns correlated errors", async () => {
  const pack = { ...app, id: "dev.mini.engine.chromium" };
  await act(async () => render(h(AppFrame, { item: { ...item, appId: pack.id }, app: pack }), root));
  const frame = must(frameById(item.id));
  const post = vi.spyOn(frame.win, "postMessage");
  const request = vi.spyOn(client, "req").mockResolvedValue({ started: true });
  await act(async () => { await frame.handler({ type: "ui/engineAction", id: "r1", action: "warm", engineId: pack.id }); });
  expect(request).toHaveBeenCalledWith("POST", `/api/v1/engines/${pack.id}/warm`);
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: "ui/engineAction.result", re: "r1", ok: true }), "*");
  request.mockClear();
  await act(async () => { await frame.handler({ type: "ui/engineAction", id: "r2", action: "switch", engineId: "system" }); });
  expect(request).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ re: "r2", ok: false }), "*");
});
it("binds iframe tab drags to the registered instance and releases the hold on unmount", async () => {
  await act(async () => render(h(AppFrame, { item, app }), root));
  const frame = must(frameById(item.id));
  frame.handler({ type: "ui/tabDrag", active: true, tab: { appId, tabId: "tab", title: "Tab", url: "", sourceInstance: "spoofed" } });
  expect(tabDrag.value?.sourceInstance).toBe(item.id); expect(occlusionReasons.value).toContain("browser-tab-drag");
  act(() => render(null, root));
  expect(tabDrag.value).toBeNull(); expect(occlusionReasons.value).not.toContain("browser-tab-drag");
});

it("flushes the last predicted page rect once even if the slide rounded to its endpoint early", async () => {
  vi.stubGlobal("__MINI__", { desktop: true });
  vi.stubGlobal("ipc", { postMessage: vi.fn() });
  root.className = "shell sb-sliding";
  await act(async () => render(h(AppFrame, { item, app, layered: true }), root));
  const frame = must(frameById(item.id));
  const post = vi.spyOn(frame.win, "postMessage");
  const iframe = must(root.querySelector("iframe"));
  const rect = vi.spyOn(iframe, "getBoundingClientRect").mockReturnValue(new DOMRect(276, 48, 924, 650));
  await frame.handler({ type: "requestRect" });
  await frame.handler({ type: "webview.bounds", pageId: "page", bounds: { x: 276, y: 48, w: 924, h: 650 } });
  post.mockClear();
  rect.mockReturnValue(new DOMRect(3, 48, 1197, 650));
  notifyPlaced(item.id, { left: 3, top: 48, right: 1200, bottom: 698 });
  expect(post).not.toHaveBeenCalledWith(expect.objectContaining({ type: "rect" }), "*");
  root.classList.remove("sb-sliding");
  window.dispatchEvent(new Event("mini:sidebar-settled"));
  window.dispatchEvent(new Event("mini:sidebar-settled"));
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: "rect", x: 3, w: 1197 }), "*");
  expect(post.mock.calls.filter(([m]) => m.type === "rect")).toHaveLength(1);
});

it("applies the place an app said last while the shell was moving its page, once the move is over", async () => {
  vi.stubGlobal("__MINI__", { desktop: true, platform: "linux" });
  const placed: string[] = [];
  vi.stubGlobal("ipc", { postMessage(raw: string) { const m = JSON.parse(raw); if (m.type === "webview.bounds") placed.push(`${m.bounds.y}+${m.bounds.h}`); } });
  root.className = "shell";
  await act(async () => render(h(AppFrame, { item, app, layered: true }), root));
  const frame = must(frameById(item.id));
  const rect = vi.spyOn(must(root.querySelector("iframe")), "getBoundingClientRect").mockReturnValue(new DOMRect(0, 86, 600, 600));
  await frame.handler({ type: "requestRect" });
  // The pane has a header, and the page sits under the app's own 38 px bar.
  await frame.handler({ type: "webview.bounds", pageId: "wv_1", bounds: { x: 0, y: 124, w: 600, h: 562 } });
  // The other pane closes: the header goes and the top band takes the bar. The shell moves the page with the bar still counted ...
  rect.mockReturnValue(new DOMRect(0, 48, 1200, 638));
  notifyPlaced(item.id, { left: 0, top: 48, right: 1200, bottom: 686 });
  await vi.waitFor(() => expect(placed).toEqual(["124+562", "86+600"]));
  // ... and the app says at once, and only once, that its page now starts at the top.
  await frame.handler({ type: "webview.bounds", pageId: "wv_1", bounds: { x: 0, y: 60, w: 1200, h: 626 } });
  await frame.handler({ type: "webview.bounds", pageId: "wv_1", bounds: { x: 0, y: 48, w: 1200, h: 638 } });
  expect(placed).toHaveLength(2);
  await vi.waitFor(() => expect(placed).toEqual(["124+562", "86+600", "48+638"]));
});

it.each([
  ["macos", "cef_test", true, true],
  ["macos", "cef_test", true, false],
  ["macos", "system", false, true],
  ["linux", "cef_test", false, true],
] as const)("aligns IPC on %s for %s (CEF placement %s, sliding %s)", async (platform, pageId, cefPlacement, sliding) => {
  vi.stubGlobal("__MINI__", { desktop: true, platform });
  const edges: number[] = [];
  const phases: string[] = [];
  vi.stubGlobal("ipc", { postMessage(raw: string) {
    const msg = JSON.parse(raw);
    if (msg.type === "webview.bounds") {
      expect(msg.bounds.x + msg.bounds.w).toBe(1200);
      phases.push(msg.phase ?? "commit");
      if (msg.phase !== "prepare") edges.push(msg.bounds.x);
    }
  } });
  sidebarToggleStyle.value = sliding ? "slide" : "instant";
  root.className = sliding ? "shell sb-sliding" : "shell";
  await act(async () => render(h(AppFrame, { item, app, layered: true }), root));
  const frame = must(frameById(item.id));
  vi.spyOn(must(root.querySelector("iframe")), "getBoundingClientRect").mockReturnValue(new DOMRect(3, 48, 1197, 650));
  await frame.handler({ type: "requestRect" });
  await frame.handler({ type: "webview.bounds", pageId, bounds: { x: 3, y: 48, w: 1197, h: 650 } });
  const pending = new Map<number, FrameRequestCallback>();
  let next = 0;
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { pending.set(++next, fn); return next; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => pending.delete(id));
  const tick = () => {
    const callbacks = [...pending.values()];
    pending.clear();
    for (const fn of callbacks) fn(performance.now());
  };
  const place = (left: number) => notifyPlaced(item.id, { left, top: 48, right: 1200, bottom: 698 });
  place(99);
  await frame.handler({ type: "webview.bounds.clear", pageId: "cef_background" });
  if (cefPlacement) {
    // The iframe still measures x=3 while the layer has already placed x=99.
    await frame.handler({ type: "requestRect" });
    const clock = vi.spyOn(performance, "now").mockReturnValue(performance.now() + 200);
    await frame.handler({ type: "webview.bounds", pageId, bounds: { x: 3, y: 48, w: 1101, h: 650 } });
    clock.mockRestore();
  }
  expect(edges).toEqual([3, 99]);
  tick();
  if (!sliding) {
    expect(phases).toEqual(["commit", "prepare", "commit"]);
    tick();
  }
  if (cefPlacement) {
    const clock = vi.spyOn(performance, "now").mockReturnValue(performance.now() + 200);
    await frame.handler({ type: "webview.bounds", pageId, fillWidth: true, bounds: { x: 3, y: 48, w: 1101, h: 650 }, radius: 0 });
    clock.mockRestore();
    expect(edges.at(-1)).toBe(99);
  }
  place(118);
  tick();
  if (!sliding) tick();
  place(99);
  tick();
  if (!sliding) tick();
  expect(edges).toEqual([3, 99, 118, 99]);
  if (cefPlacement && sliding) {
    expect(phases).toEqual(["commit", "slide", "slide", "slide"]);
    window.dispatchEvent(new Event("mini:sidebar-settled"));
    expect(phases.at(-1)).toBe("commit");
    expect(edges.at(-1)).toBe(99);
  }
  if (!sliding) {
    place(118);
    tick();
    place(99);
    tick();
    tick();
    expect(edges.slice(4)).toEqual([118, 99]);
  }
  place(55);
  await frame.handler({ type: "webview.bounds.clear" });
  tick();
  expect(edges.at(-1)).toBe(55);
});
