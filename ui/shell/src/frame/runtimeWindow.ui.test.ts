// @vitest-environment happy-dom
// A runtime window (magnetic-layout-and-runtimes.md § 2.3): the same panes as the main window under a slim bar, no sidebar.
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import type { ViewItem } from "../state/layout";
/** The address without the scheme and pack the shell adds for the app's first frame (`withBoot`, `mb`). */
const noBoot = (u: string | null | undefined) => u?.replace(/&mb=[^&]*$/, "");

vi.mock("../state/events", async (original) => ({
  ...await original<typeof import("../state/events")>(),
  createEventClient: vi.fn(),
}));

const HOST = "http://127.0.0.1:7410";
const mk = (id: string, name: string): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", entry: { ui: "ui/index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel", "window"], default: "pane" }], capabilities: [] },
}) as unknown as InstalledApp;
const item = (appId: string, n: string): ViewItem => ({ id: `v_${n}`, appId, viewId: "main", slot: "pane" }) as ViewItem;

type Mods = { store: typeof import("../state/store"); RuntimeWindow: typeof import("./PopWindow")["RuntimeWindow"]; sw: typeof import("./RuntimeSwitcher"); frames: typeof import("../state/frames") };
let m: Mods;
const posted: Record<string, any>[] = [];

beforeAll(async () => {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(`${HOST}/?pop=dev.test.app/main`);
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: HOST, desktop: true, platform: "macos", windowId: "win_2", windows: true, runtimeId: "rt_abcdefghij" });
  (window as unknown as Record<string, unknown>).ipc = { postMessage: (s: string) => { posted.push(JSON.parse(s)); } };
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  const client = await import("../api/client");
  await client.bootstrap();
  vi.spyOn(client.api, "appToken").mockResolvedValue({ token: "app-token", expiresAt: Date.now() + 86_400_000 } as never);
  vi.spyOn(client.api, "settings").mockResolvedValue({ sort: "recent" } as never);
  const store = await import("../state/store");
  store.apps.value = [mk("dev.test.app", "Test app"), mk("dev.test.two", "Second")];
  m = { store, RuntimeWindow: (await import("./PopWindow")).RuntimeWindow, sw: await import("./RuntimeSwitcher"), frames: await import("../state/frames") };
});

let root: HTMLElement | null = null;
afterEach(() => {
  act(() => { m.sw.closeRuntimeSwitcher(); });
  if (root) { act(() => render(null, root!)); root.remove(); root = null; }
  m.store.peerWindows.value = []; m.store.focusedId.value = null; posted.length = 0;
  // A view that leaves the layout is parked and its frame stays alive (state/frames.ts, a module-wide lifecycle), and that
  // parked frame would mint tokens in a later test. Empty the layout first so the views park, then forget them.
  m.store.layout.value = { mode: 1, items: [] };
  m.frames.parked.value = [];
});

async function show(items: ViewItem[]) {
  m.store.layout.value = { mode: Math.max(1, Math.min(3, items.length)) as 1 | 2 | 3, items };
  m.store.focusedId.value = items[0]?.id ?? null;
  m.store.winW.value = 1400;
  root = document.createElement("div");
  document.body.appendChild(root);
  await act(async () => { render(h(m.RuntimeWindow, {}), root!); });
  posted.length = 0;
  return root.querySelector<HTMLElement>(".pop.shell.rt")!;
}
const menuItem = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="menu"][aria-label="Window options"] [role="menuitem"]')].find((e) => e.textContent.includes(text));
const isOff = (e: HTMLElement) => (e as HTMLButtonElement).disabled === true || e.getAttribute("aria-disabled") === "true";
const ctrlW = () => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "w", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true })); });

it("this shell is a runtime window with the desktop's runtime id and no sidebar panel", () => {
  expect(m.store.isRuntimeWindow).toBe(true);
  expect(m.store.runtime.value).toMatchObject({ id: "rt_abcdefghij", windowId: "win_2" });
  expect(m.store.slotsOf(item("dev.test.app", "a1"))).toEqual(["pane", "dock", "window"]);
});

it("with one view it looks like a pop-out: the bar carries the title", async () => {
  const el = await show([item("dev.test.app", "a1")]);
  expect(el.classList.contains("single")).toBe(true);
  expect(el.classList.contains("nosb")).toBe(true);
  expect(el.dataset.views).toBe("1");
  expect(el.querySelector(".pop-bar .app")!.textContent).toBe("Test app");
  expect(el.querySelector(".rt-count")).toBeNull();
  expect(el.querySelectorAll("[data-pane]")).toHaveLength(1);
  expect(el.querySelector("#main.rt-main .panes")).not.toBeNull();
  expect(document.title).toBe("Test app · Mini");
  for (const label of ["Add app to this window", "Windows", "Window options"]) expect(el.querySelector(`.pop-bar [aria-label="${label}"]`), label).not.toBeNull();
});

it("holds several panes with a grip between them", async () => {
  const el = await show([item("dev.test.app", "a1"), item("dev.test.two", "b1")]);
  expect(el.classList.contains("single")).toBe(false);
  expect(el.dataset.views).toBe("2");
  expect(el.querySelector(".rt-count")!.textContent).toBe("2 panes");
  expect(el.querySelectorAll("[data-pane]")).toHaveLength(2);
  expect(el.querySelectorAll('.grip.v[role="separator"]')).toHaveLength(1);
});

it("tells the desktop its title", async () => {
  await show([item("dev.test.app", "a1")]);
  await act(async () => { m.store.focusedId.value = null; m.store.layout.value = { mode: 1, items: [item("dev.test.two", "b1")] }; });
  expect(posted).toContainEqual({ type: "window", op: "title", value: "Second" });
});

it("the window menu shows main, merges into it, attaches and closes", async () => {
  const el = await show([item("dev.test.app", "a1")]);
  act(() => el.querySelector<HTMLElement>('[aria-label="Window options"]')!.click());
  expect(isOff(menuItem("Move all to main window")!)).toBe(true);
  act(() => menuItem("Show main window")!.click());
  expect(posted).toContainEqual({ type: "window", op: "showMain" });

  await act(async () => { m.store.peerWindows.value = [{ windowId: "main", title: "Main", views: [], focusedAt: 0, main: true }]; });
  act(() => el.querySelector<HTMLElement>('[aria-label="Window options"]')!.click());
  expect(isOff(menuItem("Move all to main window")!)).toBe(false);
  await act(async () => { menuItem("Move all to main window")!.click(); });
  expect(posted.find((p) => p.type === "runtime.send")).toMatchObject({ to: "main", edge: "auto", views: [{ appId: "dev.test.app", viewId: "main" }] });
  // The main window has no room: the view stays, and may be sent again.
  const { receiveRuntimeSent } = await import("../state/runtimeBus");
  await act(async () => { receiveRuntimeSent({ nonce: posted.find((p) => p.type === "runtime.send")?.nonce, accepted: [] }); });

  act(() => el.querySelector<HTMLElement>('[aria-label="Window options"]')!.click());
  act(() => menuItem("Attach to window")!.click());
  expect(m.sw.runtimeSwitcherOpen.value).toBe(true);
});

it("the Windows button opens the switcher inside this window", async () => {
  const el = await show([item("dev.test.app", "a1")]);
  await act(async () => { el.querySelector<HTMLElement>('.pop-bar [aria-label="Windows"]')!.click(); });
  expect(document.querySelector('[role="dialog"][aria-label="Windows"]')).not.toBeNull();
});

it("Move all keeps a pane opened in flight and closes only after an acknowledged move empties the source", async () => {
  const el = await show([item("dev.test.app", "a1"), item("dev.test.two", "b1")]);
  const { receiveRuntimeSent } = await import("../state/runtimeBus");
  const { loadRuntimeLayout } = await import("../state/runtimeStore");
  const runtimeId = m.store.runtime.peek().id;
  await act(async () => { m.store.peerWindows.value = [{ windowId: "main", title: "Main", views: [], focusedAt: 0, main: true }]; });

  const moveAll = () => {
    posted.length = 0;
    act(() => el.querySelector<HTMLElement>('[aria-label="Window options"]')?.click());
    act(() => menuItem("Move all to main window")?.click());
    return posted.find((p) => p.type === "runtime.send");
  };
  const close = { type: "window", op: "close" };
  const partial = moveAll();
  expect(partial?.views).toHaveLength(2);
  await act(async () => { expect(receiveRuntimeSent({ nonce: partial?.nonce, accepted: [1] })).toBe(true); });
  expect(m.store.layout.value.items.map((i) => i.id)).toEqual(["v_a1"]);
  expect(posted).not.toContainEqual(close);

  const first = moveAll();
  expect(first).toMatchObject({ to: "main", closeSource: false, views: [{ appId: "dev.test.app", viewId: "main" }] });
  await act(async () => { expect(m.store.openView({ appId: "dev.test.two", slot: "pane", placement: "beside" })).toBeTruthy(); });
  await act(async () => { expect(receiveRuntimeSent({ nonce: first?.nonce, accepted: [0] })).toBe(true); });
  expect(m.store.layout.value.items.map((i) => i.appId)).toEqual(["dev.test.two"]);
  expect(posted).not.toContainEqual(close);
  m.store.flushSave();
  expect(loadRuntimeLayout(runtimeId)?.items.map((i) => i.appId)).toEqual(["dev.test.two"]);

  const last = moveAll();
  expect(last).toMatchObject({ views: [{ appId: "dev.test.two", viewId: "main" }] });
  expect(posted).not.toContainEqual(close);
  await act(async () => { expect(receiveRuntimeSent({ nonce: last?.nonce, accepted: [0] })).toBe(true); });
  expect(m.store.layout.value.items).toEqual([]);
  expect(posted).toContainEqual(close);
  expect(loadRuntimeLayout(runtimeId)).toBeNull();
  expect(m.store.openView({ appId: "dev.test.app" })).toBeNull();
});

it("Ctrl/Cmd+W closes the focused view, and the last one takes the window with it", async () => {
  await show([item("dev.test.app", "a1"), item("dev.test.two", "b1")]);
  ctrlW();
  expect(m.store.layout.value.items.map((i) => i.id)).toEqual(["v_b1"]);
  expect(posted.some((p) => p.type === "window" && p.op === "close")).toBe(false);
  ctrlW();
  expect(posted).toContainEqual({ type: "window", op: "close" });
});

it("Control coming up lands the recent tabs that a web page in this window opened", async () => {
  const { registerFrame } = await import("./bridge");
  const { recentsStep } = await import("./recentTabsKeys");
  const post = vi.fn();
  await show([item("dev.mini.browser", "br")]);
  const reg = registerFrame({ itemId: "v_br", appId: "dev.mini.browser", win: { postMessage: post } as unknown as Window, hostOrigin: HOST, handler: () => {} });
  reg.ctx.ready = true;
  const acts = () => post.mock.calls.map(([msg]) => msg.act).filter(Boolean);
  const key = (type: string, k: string, ctrlKey: boolean) => act(() => { window.dispatchEvent(new KeyboardEvent(type, { key: k, ctrlKey, bubbles: true, cancelable: true })); });
  try {
    // Ctrl+Tab in the page arrives through the desktop. The list then hides the page, and the keyboard is in this window's shell.
    recentsStep("next");
    key("keydown", "Tab", true);
    key("keyup", "Control", false);
    expect(acts()).toEqual(["next", "next", "release"]);
    recentsStep("next");
    key("keydown", "Escape", true);
    recentsStep("next");
    window.dispatchEvent(new Event("blur"));
    expect(acts().slice(3)).toEqual(["next", "cancel", "next", "cancel"]);
  } finally { reg.unregister(); }
});

it("⌘⇧L opens the Look panel here too, under the window's bar, without the layout editor's entry", async () => {
  await show([item("dev.test.app", "a")]);
  const qs = await import("../state/quickStyle");
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "L", code: "KeyL", shiftKey: true, metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true })); });
  expect(qs.quickStyleOpen.value).toBe(true);
  await act(async () => { await vi.dynamicImportSettled(); await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const p = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Appearance and layout"]')!;
  expect(p).not.toBeNull();
  expect(p.textContent).not.toContain("Edit layout");
  act(() => { qs.closeQuickStyle(); });
});

it("waits for the granted entry when booting a pop-out", async () => {
  const { api } = await import("../api/client");
  const { RUNTIME_KEY } = await import("../state/runtimeStore");
  const app = mk("dev.test.app", "Test app");
  const workspace = { id: "ws_1", name: "Workspace" };
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementationOnce(async (url) => {
    expect(String(url)).toBe(`${HOST}/api/v1/bootstrap?apps=slim`);
    return Response.json({
      status: { version: "1.0.0", role: "desktop", relaySession: null },
      contexts: { active: { workspace: workspace.id }, local: [workspace], accounts: [] },
      apps: [app], layout: null, settings: {}, requests: [], sessions: [], sidebar: { entries: [] },
    });
  });
  let issueToken: (token: Awaited<ReturnType<typeof api.appToken>>) => void = () => {};
  const response = new Promise<Awaited<ReturnType<typeof api.appToken>>>((resolve) => { issueToken = resolve; });
  vi.mocked(api.appToken).mockReturnValueOnce(response);
  const frameWindow = vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(window);
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    localStorage.removeItem(RUNTIME_KEY(m.store.runtime.peek().id));
    m.store.layout.value = { mode: 1, items: [] };
    await m.store.init();
    expect(m.store.boot.value.state).toBe("ready");
    expect(m.store.layout.value.items).toHaveLength(1);
    const instance = m.store.layout.value.items[0]?.id;
    const el = await show(m.store.layout.value.items);
    const iframe = el.querySelector("iframe");
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute("src")).toBeNull();
    expect(api.appToken).toHaveBeenLastCalledWith(app.id, expect.objectContaining({ id: "main", instance }));

    const entryUrl = "/_grant/g_test/apps/dev.test.app/1.0.0/ui/index.html";
    await act(async () => { issueToken({ token: "app-token", entryUrl }); });
    expect(noBoot(iframe?.getAttribute("src"))).toBe(`${HOST}${entryUrl}?view=main&instance=${instance}`);
  } finally {
    vi.clearAllTimers();
    vi.useRealTimers();
    frameWindow.mockRestore();
    fetch.mockRestore();
  }
});
