// @vitest-environment happy-dom
// Switching between two Mini windows (a pop-out app and the main window) fires focus, blur and `visibilitychange` on a Mac,
// sometimes several times in a row. An app is told about a change of visibility, never about a repeat: every repeat made it
// reload and redraw, which showed as flicker. After the toggling stops, the shell sends the app nothing more.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";

const HOST = "http://127.0.0.1:7410";
const APP = {
  id: "dev.test.app", version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id: "dev.test.app", name: "Test app", version: "1.0.0", entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Test app", slots: ["pane", "window"], default: "pane" }], capabilities: [] },
} as unknown as InstalledApp;

let PopWindow: typeof import("./PopWindow")["PopWindow"];
let bridge: typeof import("./bridge");
const proxies = new WeakMap<object, { postMessage: (d: unknown) => void; posted: Record<string, unknown>[] }>();

beforeAll(async () => {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(`${HOST}/?pop=dev.test.app/main`);
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: HOST, desktop: true, platform: "macos", windowId: "win_2", windows: true });
  (window as unknown as Record<string, unknown>).ipc = { postMessage: () => {} };
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
    configurable: true,
    get() {
      let p = proxies.get(this);
      if (!p) { const posted: Record<string, unknown>[] = []; p = { posted, postMessage: (d) => { posted.push(d as Record<string, unknown>); } }; proxies.set(this, p); }
      return p;
    },
  });
  const client = await import("../api/client");
  await client.bootstrap();
  vi.spyOn(client.api, "appToken").mockResolvedValue({ token: "app-token", expiresAt: Date.now() + 86_400_000 } as never);
  vi.spyOn(client.api, "settings").mockResolvedValue({ sort: "recent" } as never);
  (await import("../state/store")).apps.value = [APP];
  PopWindow = (await import("./PopWindow")).PopWindow;
  bridge = await import("./bridge");
});

let root: HTMLElement | null = null;
afterEach(() => { vi.restoreAllMocks(); if (root) { render(null, root); root.remove(); root = null; } });
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const setVisibility = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
};

describe("switching between a pop-out window and the main window", () => {
  it("tells the app about each change of visibility once, and nothing after the toggling stops", async () => {
    root = document.createElement("div"); document.body.appendChild(root);
    render(h(PopWindow, { appId: "dev.test.app", viewId: "main" }), root);
    const win = root.querySelector("iframe")!.contentWindow! as unknown as { posted: Record<string, unknown>[] };
    window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "hello" }, source: win as unknown as MessageEventSource, origin: "null" }));
    await settle();
    expect(bridge.frameById("pop_win_2")!.ready).toBe(true);

    const visibilities = () => win.posted.filter((p) => p.type === "visibility").map((p) => p.visible);
    expect(visibilities()).toEqual([true]);

    // The OS reports the same state again and again while the windows trade places.
    win.posted.length = 0;
    for (let i = 0; i < 5; i++) { setVisibility("visible"); window.dispatchEvent(new Event("blur")); window.dispatchEvent(new Event("focus")); }
    await settle();
    expect(win.posted).toEqual([]); // repeats of "visible": no message at all

    setVisibility("hidden"); setVisibility("hidden"); setVisibility("hidden");
    await settle();
    expect(visibilities()).toEqual([false]); // one change, one message

    setVisibility("visible"); setVisibility("visible");
    await settle();
    expect(visibilities()).toEqual([false, true]);

    // Settled: a quiet window sends the app nothing, however long it waits.
    const n = win.posted.length;
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(win.posted.length).toBe(n);
  });

  it("an app that asks again (a second hello after the toggling) is answered with the current state, and the state is remembered", async () => {
    root = document.createElement("div"); document.body.appendChild(root);
    render(h(PopWindow, { appId: "dev.test.app", viewId: "main" }), root);
    const win = root.querySelector("iframe")!.contentWindow! as unknown as { posted: Record<string, unknown>[] };
    const hello = () => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "hello" }, source: win as unknown as MessageEventSource, origin: "null" }));
    setVisibility("hidden");
    hello(); await settle();
    expect(win.posted.filter((p) => p.type === "visibility").map((p) => p.visible)).toEqual([false]);
    win.posted.length = 0;
    setVisibility("hidden"); // already told
    await settle();
    expect(win.posted).toEqual([]);
    setVisibility("visible");
    await settle();
    expect(win.posted.filter((p) => p.type === "visibility").map((p) => p.visible)).toEqual([true]);
  });
});
