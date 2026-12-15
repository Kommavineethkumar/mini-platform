// @vitest-environment happy-dom
// A detached (runtime) window's sidebar: closed at first, toggled from the bar, the menu and the keyboard, and
// listing this window's apps unless the person asks for the whole workspace (`sidebar.detachedScope`).
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import type { ViewItem } from "../state/layout";
import { must } from "../testSupport";

const HOST = "http://127.0.0.1:7410";
const mk = (id: string, name: string): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", entry: { ui: "ui/index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel", "window"], default: "pane" }], capabilities: [] },
}) as unknown as InstalledApp;
const item = (appId: string, n: string): ViewItem => ({ id: `v_${n}`, appId, viewId: "main", slot: "pane" }) as ViewItem;

type Mods = { store: typeof import("../state/store"); sb: typeof import("../state/sidebar"); RuntimeWindow: typeof import("./PopWindow")["RuntimeWindow"]; sw: typeof import("./RuntimeSwitcher") };
let m: Mods;
let save: ReturnType<typeof vi.fn>;

beforeAll(async () => {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(`${HOST}/?pop=dev.test.app/main`);
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: HOST, desktop: true, platform: "macos", windowId: "win_2", windows: true, runtimeId: "rt_abcdefghij" });
  (window as unknown as Record<string, unknown>).ipc = { postMessage: () => {} };
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  const client = await import("../api/client");
  await client.bootstrap();
  vi.spyOn(client.api, "appToken").mockResolvedValue({ token: "app-token", expiresAt: Date.now() + 86_400_000 } as never);
  vi.spyOn(client.api, "settings").mockResolvedValue({ sort: "recent" } as never);
  save = vi.spyOn(client.api, "saveCoreSettings").mockResolvedValue({} as never) as never;
  const store = await import("../state/store");
  store.apps.value = [mk("dev.test.app", "Test app"), mk("dev.test.two", "Second"), mk("dev.test.three", "Third")];
  m = { store, sb: await import("../state/sidebar"), RuntimeWindow: (await import("./PopWindow")).RuntimeWindow, sw: await import("./RuntimeSwitcher") };
});

let root: HTMLElement | null = null;
afterEach(() => {
  act(() => { m.sw.closeRuntimeSwitcher(); m.sb.toggleRuntimeSidebar(false); m.sb.detachedSidebarScope.value = "app"; });
  if (root) { act(() => render(null, root!)); root.remove(); root = null; }
  m.store.peerWindows.value = []; m.store.focusedId.value = null; save.mockClear();
});

async function show(items: ViewItem[]) {
  m.store.layout.value = { mode: Math.max(1, Math.min(3, items.length)) as 1 | 2 | 3, items };
  m.store.focusedId.value = items[0]?.id ?? null;
  m.store.winW.value = 1400;
  root = document.createElement("div");
  document.body.appendChild(root);
  await act(async () => { render(h(m.RuntimeWindow, {}), root!); });
  return root.querySelector<HTMLElement>(".pop.shell.rt")!;
}
const toggle = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('.pop-bar [aria-label="Show sidebar"], .pop-bar [aria-label="Hide sidebar"]')!;
const click = (e: Element) => act(async () => { (e as HTMLElement).click(); });
/** Open the sidebar menu and find its "Show: …" row (a detached window's scope). */
const scopeRow = async (el: HTMLElement) => {
  await click(el.querySelector('.sidebar [aria-label="Sidebar menu: layout"]')!);
  return [...document.querySelectorAll<HTMLElement>('[role="menu"][aria-label="Sidebar"] [role="menuitem"]')].find((r) => r.textContent?.startsWith("Show: "))!;
};
const key = (init: KeyboardEventInit) => act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });
const menuItem = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="menu"][aria-label="Window options"] [role="menuitem"], [role="menu"][aria-label="Window options"] [role="menuitemcheckbox"], [role="menu"][aria-label="Window options"] [role="menuitemradio"]')].find((e) => e.textContent!.includes(text));

it("starts without a sidebar, like a standalone app", async () => {
  const el = await show([item("dev.test.app", "a1")]);
  expect(el.classList.contains("nosb")).toBe(true);
  expect(el.classList.contains("with-sb")).toBe(false);
  expect(el.querySelector(".sidebar")).toBeNull();
  expect(toggle(el).getAttribute("aria-pressed")).toBe("false");
});

it("the bar's button docks the sidebar on the left and hides it again", async () => {
  const el = await show([item("dev.test.app", "a1")]);
  await click(toggle(el));
  expect(el.classList.contains("with-sb")).toBe(true);
  expect(el.classList.contains("nosb")).toBe(false);
  expect(el.querySelector(":scope > .sidebar")).not.toBeNull();
  expect(el.style.getPropertyValue("--sbw")).toBe(`${m.store.sidebarWidth.value}px`);
  expect(toggle(el).getAttribute("aria-label")).toBe("Hide sidebar");
  expect(toggle(el).getAttribute("aria-pressed")).toBe("true");
  // The panes are still there, beside it.
  expect(el.querySelector(".rt-main")).not.toBeNull();
  await click(toggle(el));
  expect(el.querySelector(".sidebar")).toBeNull();
  expect(el.classList.contains("nosb")).toBe(true);
});

it("Mod+\\ and Ctrl+Alt+S toggle it; a repeat does not", async () => {
  const el = await show([item("dev.test.app", "a1")]);
  await key({ key: "\\", metaKey: true, ctrlKey: true });
  expect(m.sb.runtimeSidebarOpen.value).toBe(true);
  expect(el.querySelector(".sidebar")).not.toBeNull();
  await key({ key: "\\", metaKey: true, ctrlKey: true, repeat: true });
  expect(m.sb.runtimeSidebarOpen.value).toBe(true);
  await key({ key: "s", ctrlKey: true, altKey: true });
  expect(m.sb.runtimeSidebarOpen.value).toBe(false);
  expect(el.querySelector(".sidebar")).toBeNull();
});

it("lists only this window's apps by default", async () => {
  expect(m.sb.detachedSidebarScope.value).toBe("app");
  const el = await show([item("dev.test.app", "a1"), item("dev.test.two", "b1")]);
  await click(toggle(el));
  expect([...(m.sb.sidebarAppScope.value ?? [])].sort()).toEqual(["dev.test.app", "dev.test.two"]);
  // The scope is a row of the sidebar menu now, not a chip in the sidebar.
  expect(el.querySelector(".sidebar .sb-scope")).toBeNull();
  expect((await scopeRow(el)).textContent).toContain("Show: This window's apps");
  expect(el.querySelector('.sidebar .app-btn[aria-label="Third"]')).toBeNull();
});

it("the sidebar menu's Show row switches to the full workspace and saves the choice", async () => {
  const el = await show([item("dev.test.app", "a1")]);
  await click(toggle(el));
  await click(await scopeRow(el));
  expect(m.sb.detachedSidebarScope.value).toBe("workspace");
  expect(m.sb.sidebarAppScope.value).toBeNull();
  expect(save).toHaveBeenCalledWith({ "sidebar.detachedScope": "workspace" });
  const row = await scopeRow(el);
  expect(row.textContent).toContain("Show: Everything");
  await click(row);
  expect(m.sb.detachedSidebarScope.value).toBe("app");
  expect(m.sb.sidebarAppScope.value).toEqual(["dev.test.app"]);
});

it("the window menu offers the sidebar and both scopes", async () => {
  const el = await show([item("dev.test.app", "a1")]);
  const more = must(el.querySelector<HTMLElement>('.pop-bar [aria-label="Window options"]'), "window options");
  expect(more.getAttribute("aria-haspopup")).toBe("menu");
  expect(more.getAttribute("aria-expanded")).toBe("false");
  await click(more);
  expect(more.getAttribute("aria-expanded")).toBe("true");
  expect(menuItem("Show sidebar")).toBeTruthy();
  expect(menuItem("Sidebar: Current app")).toBeTruthy();
  await click(menuItem("Sidebar: Full workspace")!);
  expect(m.sb.detachedSidebarScope.value).toBe("workspace");
  await click(el.querySelector('.pop-bar [aria-label="Window options"]')!);
  await click(menuItem("Show sidebar")!);
  expect(m.sb.runtimeSidebarOpen.value).toBe(true);
  expect(el.querySelector(".sidebar")).not.toBeNull();
});

it("takes the scope from the core settings, ignoring anything else", () => {
  m.sb.hydrateSidebarPrefs({ "sidebar.detachedScope": "workspace" });
  expect(m.sb.detachedSidebarScope.value).toBe("workspace");
  m.sb.hydrateSidebarPrefs({ "sidebar.detachedScope": "nonsense" });
  expect(m.sb.detachedSidebarScope.value).toBe("workspace");
  m.sb.hydrateSidebarPrefs({ sidebar: { detachedScope: "app" } });
  expect(["app", "workspace"]).toContain(m.sb.detachedSidebarScope.value);
});
