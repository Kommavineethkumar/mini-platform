// @vitest-environment happy-dom
// The app ⇄ shell handshake in the two places it went wrong on a Mac (rendered, no host):
//   * an app view in a native pop-out window (`/?pop=<app>/<view>`, PopWindow): "Mini did not answer the handshake within 4000 ms"
//   * an app view opened in the main window (the sidebar's Browser section, the app launcher): the frame layer
// An app that loads fast says `hello` before the shell's next paint. The frame must already be registered by then, and a
// hello that still comes first must be answered.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";

const HOST = "http://127.0.0.1:7410";
const APP: InstalledApp = {
  id: "dev.test.app", version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id: "dev.test.app", name: "Test app", version: "1.0.0", entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Test app", slots: ["pane", "window"], default: "pane" }], capabilities: [] },
} as unknown as InstalledApp;

type Mods = {
  store: typeof import("../state/store");
  api: typeof import("../api/client")["api"];
  bridge: typeof import("./bridge");
  PopWindow: typeof import("./PopWindow")["PopWindow"];
  FrameLayer: typeof import("./layer/FrameLayer")["FrameLayer"];
};
let m: Mods;

beforeAll(async () => {
  // The pop-out shell's address and the desktop's injected globals exist before the shell's modules load.
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(`${HOST}/?pop=dev.test.app/main`);
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: HOST, desktop: true, platform: "macos", windowId: "win_2", windows: true });
  (window as unknown as Record<string, unknown>).ipc = { postMessage: () => {} };
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  const client = await import("../api/client");
  await client.bootstrap();
  vi.spyOn(client.api, "appToken").mockResolvedValue({ token: "app-token", expiresAt: Date.now() + 86_400_000 } as never);
  vi.spyOn(client.api, "settings").mockResolvedValue({ sort: "recent" } as never);
  const store = await import("../state/store");
  store.apps.value = [APP];
  m = {
    store, api: client.api, bridge: await import("./bridge"),
    PopWindow: (await import("./PopWindow")).PopWindow, FrameLayer: (await import("./layer/FrameLayer")).FrameLayer,
  };
});

// happy-dom gives an iframe no window until its page has loaded; a browser gives it one at once, and that is the case
// that matters here. Each iframe gets a stand-in WindowProxy the moment it is asked for.
const proxies = new WeakMap<object, { postMessage: (d: unknown) => void; posted: Record<string, unknown>[] }>();
beforeAll(() => {
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
    configurable: true,
    get() {
      let p = proxies.get(this);
      if (!p) { const posted: Record<string, unknown>[] = []; p = { posted, postMessage: (d) => { posted.push(d as Record<string, unknown>); } }; proxies.set(this, p); }
      return p;
    },
  });
});

let root: HTMLElement | null = null;
afterEach(() => { if (root) { render(null, root); root.remove(); root = null; } });
const mount = (vnode: import("preact").VNode<any>) => { root = document.createElement("div"); document.body.appendChild(root); render(vnode, root); return root; };

/** What the shell sent to a frame, read off its window's postMessage. */
const spyOn = (win: Window) => (win as unknown as { posted: Record<string, unknown>[] }).posted;
const hello = (win: Window, id?: string) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "hello", ...(id ? { id } : {}) }, source: win as unknown as MessageEventSource, origin: "null" }));
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

describe("a pop-out window's app frame", () => {
  it("is registered with the bridge in the same task that created its iframe", () => {
    const el = mount(h(m.PopWindow, { appId: "dev.test.app", viewId: "main" }));
    const iframe = el.querySelector("iframe")!;
    expect(iframe).toBeTruthy();
    // Without a render pass or a timer in between: the effect must not wait for a paint the window may not make.
    expect(m.bridge.frameById("pop_win_2")).toBeDefined();
    expect(m.bridge.frameById("pop_win_2")!.win).toBe(iframe.contentWindow);
  });

  it("answers a hello that arrives right after the iframe was created (before any paint)", async () => {
    const el = mount(h(m.PopWindow, { appId: "dev.test.app", viewId: "main" }));
    const win = el.querySelector("iframe")!.contentWindow!;
    const posted = spyOn(win);
    hello(win);
    await settle();
    const init = posted.find((p) => p.type === "init");
    expect(init).toMatchObject({ mini: 1, type: "init", desktop: true, hostUrl: HOST, token: "app-token", app: { id: "dev.test.app", version: "1.0.0" }, view: { id: "main", instance: "pop_win_2", slot: "window" } });
    expect(posted.map((p) => p.type)).toEqual(expect.arrayContaining(["init", "visibility", "lifecycle", "motion", "sidebar"]));
    expect(m.bridge.frameById("pop_win_2")!.ready).toBe(true);
  });

  it("answers a hello the SDK repeats (it asks again while it hears nothing)", async () => {
    const el = mount(h(m.PopWindow, { appId: "dev.test.app", viewId: "main" }));
    const win = el.querySelector("iframe")!.contentWindow!;
    const posted = spyOn(win);
    hello(win); hello(win); hello(win);
    await settle();
    expect(posted.filter((p) => p.type === "init").length).toBe(3);
    expect(m.bridge.frameById("pop_win_2")!.ready).toBe(true);
  });
});

describe("an app view in the main window's frame layer", () => {
  it("registers the frame as it is mounted and answers its first hello (the sidebar's Browser, the launcher)", async () => {
    const id = "v_sidebar_open";
    // What `openView({appId})` puts in the layout (the store's own pop-out mode is off for this test: the item is set directly).
    m.store.layout.value = { ...m.store.layout.value, items: [{ id, appId: APP.id, viewId: "main", slot: "pane" }] } as never;
    const el = mount(h("div", { class: "shell" }, h(m.FrameLayer, {})));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const iframe = el.querySelector(`.fl-host[data-frame="${id}"] iframe`) as HTMLIFrameElement;
    expect(iframe).toBeTruthy();
    expect(m.bridge.frameById(id)).toBeDefined(); // no paint needed
    const win = iframe.contentWindow!;
    const posted = spyOn(win);
    hello(win);
    await settle();
    expect(posted.find((p) => p.type === "init")).toMatchObject({ app: { id: APP.id }, view: { id: "main", instance: id, slot: "pane" } });
    expect(m.bridge.frameById(id)!.ready).toBe(true);
  });
});
