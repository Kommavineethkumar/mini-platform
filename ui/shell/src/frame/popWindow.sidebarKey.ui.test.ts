// @vitest-environment happy-dom
// The sidebar's key (Ctrl+Shift+`) in a window of its own: its sidebar starts closed, so the key opens it, goes to a row and puts it
// away again; an app in that window is asked for that key alone, and a native web page gets the keyboard back.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import type { ViewItem } from "../state/layout";
import { must } from "../testSupport";

const HOST = "http://127.0.0.1:7410";
const app = {
  id: "dev.test.app", version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id: "dev.test.app", name: "Test app", version: "1.0.0", entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Test app", slots: ["pane", "window"], default: "pane" }], capabilities: [] },
} as unknown as InstalledApp;

const posted: Record<string, unknown>[] = [];
let store: typeof import("../state/store");
let sb: typeof import("../state/sidebar");
let keys: typeof import("./runKeys");
let shortcuts: typeof import("../state/shortcuts");
let model: typeof import("../state/shortcutsModel");
let Win: typeof import("./PopWindow")["RuntimeWindow"];
let root: HTMLElement;

beforeAll(async () => {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(`${HOST}/?pop=dev.test.app/main`);
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: HOST, desktop: true, platform: "linux", windowId: "win_2", windows: true, runtimeId: "rt_abcdefghij" });
  (window as unknown as Record<string, unknown>).ipc = { postMessage: (s: string) => { posted.push(JSON.parse(s)); } };
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  const client = await import("../api/client");
  await client.bootstrap();
  vi.spyOn(client.api, "appToken").mockResolvedValue({ token: "app-token", expiresAt: Date.now() + 86_400_000 } as never);
  vi.spyOn(client.api, "settings").mockResolvedValue({} as never);
  store = await import("../state/store");
  sb = await import("../state/sidebar");
  keys = await import("./runKeys");
  shortcuts = await import("../state/shortcuts");
  model = await import("../state/shortcutsModel");
  Win = (await import("./PopWindow")).RuntimeWindow;
  await (await import("./commandsLoader")).loadCommands();
  store.apps.value = [app];
}, 60_000);

const item = (n: string): ViewItem => ({ id: `v_${n}`, appId: "dev.test.app", viewId: "main", slot: "pane" }) as ViewItem;
beforeEach(async () => {
  store.layout.value = { mode: 2, items: [item("a1"), item("b2")] };
  store.focusedId.value = "v_a1";
  store.winW.value = 1400;
  root = document.createElement("div");
  document.body.appendChild(root);
  await act(async () => { render(h(Win, {}), root); });
  posted.length = 0;
});
afterEach(() => {
  act(() => { sb.toggleRuntimeSidebar(false); shortcuts.resetShortcutsForTest(); });
  act(() => render(null, root));
  root.remove();
});

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 350)); });
const press = async (init: KeyboardEventInit) => { await act(async () => { (document.activeElement ?? window).dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); }); await settle(); };
const GO: KeyboardEventInit = { key: "~", code: "Backquote", ctrlKey: true, shiftKey: true };
const inSidebar = () => !!document.activeElement?.closest(".sidebar");
const windowButton = () => must(root.querySelector<HTMLElement>('.pop-bar [aria-label="Windows"]'));

it("opens the closed sidebar with focus in it, and the same key puts it away and goes back", async () => {
  windowButton().focus();
  await press(GO);
  expect(sb.runtimeSidebarOpen.value).toBe(true);
  expect(inSidebar()).toBe(true);
  await press(GO);
  expect(sb.runtimeSidebarOpen.value).toBe(false);
  expect(document.activeElement).toBe(windowButton());
});

it("Escape puts away a sidebar the key opened, and leaves one the person opened", async () => {
  windowButton().focus();
  await press(GO);
  await press({ key: "Escape", code: "Escape" });
  expect(sb.runtimeSidebarOpen.value).toBe(false);
  expect(document.activeElement).toBe(windowButton());

  act(() => sb.toggleRuntimeSidebar(true));
  await press(GO);
  expect(inSidebar()).toBe(true);
  await press({ key: "Escape", code: "Escape" });
  expect(sb.runtimeSidebarOpen.value).toBe(true);
  await press(GO);
  expect(sb.runtimeSidebarOpen.value).toBe(true);
  expect(document.activeElement).toBe(windowButton());
});

it("pressed in a native web page, this window's shell takes the keyboard, not the main window's", async () => {
  await act(async () => { keys.runPageRunKey("Ctrl+Shift+`"); });
  await settle();
  expect(posted).toContainEqual({ type: "runtime.focus", windowId: "win_2" });
  expect(inSidebar()).toBe(true);
  await press(GO);
  expect(posted.at(-1)).toEqual({ type: "window", op: "pageKeyboard", instance: "v_a1" });
});

it("follows the key the person moved it to, and leaves the other run keys alone", async () => {
  windowButton().focus();
  shortcuts.shortcutPrefs.value = { ...model.EMPTY_PREFS, overrides: model.assign({}, model.SIDEBAR_GO, "key", "Mod+Shift+Y", { os: shortcuts.shortcutOs, hyper: false }) };
  await press(GO);
  expect(sb.runtimeSidebarOpen.value).toBe(false);
  await press({ key: "Y", code: "KeyY", ctrlKey: true, shiftKey: true });
  expect(sb.runtimeSidebarOpen.value).toBe(true);
  const last = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "`", code: "Backquote", ctrlKey: true });
  window.dispatchEvent(last);
  expect(last.defaultPrevented).toBe(false);
});

it("asks an app here for the sidebar's and the notification's keys and no other", () => {
  expect(keys.runKeysFor("dev.test.app")).toEqual([]);
  expect(keys.runChordsFor("dev.test.app").map((c) => c.key)).toEqual(["Mod+Shift+,", "Mod+Shift+`"]);
});
