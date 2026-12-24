// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { Frame } from "./Frame";
import { apps, focusedId, layout, hideSidebarOnCollapse, sidebarCollapsed, sidebarSheet, winH, winW } from "../state/store";
import { openList } from "../state/openApps";
import { sidebarEntries } from "../state/sidebar";
import { occlusionReasons } from "../state/occlusion";
import { sidebarCommand } from "./sidebar/commands";
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));
let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {}))); apps.value = [{ id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [], views: [] } } as never]; hideSidebarOnCollapse.value = false; winW.value = 1000; sidebarCollapsed.value = false; sidebarSheet.value = false;
  layout.value = { mode: 1, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
  sidebarEntries.value = [{ appId: "browser", id: "a", kind: "tab", title: "Rail tab", state: { active: true } }];
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Frame, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); sidebarSheet.value = false; vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
it("peeks without stealing focus and releases occlusion on leave", () => {
  const rail = root.querySelector<HTMLElement>(".sidebar.rail")!;
  const tab = rail.querySelector<HTMLButtonElement>('[aria-label="Rail tab"]')!;
  tab.focus();
  act(() => { rail.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true })); vi.advanceTimersByTime(400); });
  expect(root.querySelector(".sidebar.sheet")).not.toBeNull();
  expect(rail.hasAttribute("data-covered")).toBe(true);
  expect(root.querySelector(".sb-scrim")).toBeNull();
  expect(document.activeElement).toBe(tab);
  expect(occlusionReasons.value).toContain("sidebar-sheet");
  act(() => { root.querySelector<HTMLElement>(".sidebar.sheet")!.dispatchEvent(new MouseEvent("mouseleave", { bubbles: true, relatedTarget: document.body })); });
  expect(root.querySelector(".sidebar.sheet")).toBeNull();
  expect(rail.hasAttribute("data-covered")).toBe(false);
  expect(occlusionReasons.value).not.toContain("sidebar-sheet");
});
it("cancels hover on rail interaction and keeps a focused peek until Escape", () => {
  const rail = root.querySelector<HTMLElement>(".sidebar.rail")!;
  const tab = rail.querySelector<HTMLButtonElement>('[aria-label="Rail tab"]')!;
  tab.focus();
  act(() => { rail.dispatchEvent(new MouseEvent("mouseenter")); rail.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); vi.advanceTimersByTime(400); });
  expect(root.querySelector(".sidebar.sheet")).toBeNull();
  act(() => { rail.dispatchEvent(new MouseEvent("mouseenter")); vi.advanceTimersByTime(400); });
  const sheet = root.querySelector<HTMLElement>(".sidebar.sheet")!;
  sheet.querySelector<HTMLButtonElement>("button")!.focus();
  act(() => { sheet.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: document.body })); });
  expect(root.querySelector(".sidebar.sheet")).not.toBeNull();
  act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(root.querySelector(".sidebar.sheet")).toBeNull();
  expect(document.activeElement).toBe(tab);
});
it("closes a focused peek when focus later leaves after the pointer", () => {
  const rail = root.querySelector<HTMLElement>(".sidebar.rail")!;
  act(() => { rail.dispatchEvent(new MouseEvent("mouseenter")); vi.advanceTimersByTime(400); });
  const sheet = root.querySelector<HTMLElement>(".sidebar.sheet")!;
  const buttons = sheet.querySelectorAll<HTMLButtonElement>("button");
  act(() => { sheet.dispatchEvent(new MouseEvent("mouseenter")); buttons[0]!.focus(); });
  act(() => { sheet.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: document.body })); buttons[1]!.focus(); });
  expect(root.querySelector(".sidebar.sheet")).not.toBeNull();
  act(() => root.querySelector<HTMLButtonElement>('.sidebar.rail button')!.focus());
  expect(root.querySelector(".sidebar.sheet")).toBeNull();
  expect(occlusionReasons.value).not.toContain("sidebar-sheet");
});
it("keeps a peek when focus leaves while the pointer remains inside", () => {
  const rail = root.querySelector<HTMLElement>(".sidebar.rail")!;
  act(() => { rail.dispatchEvent(new MouseEvent("mouseenter")); vi.advanceTimersByTime(400); });
  const sheet = root.querySelector<HTMLElement>(".sidebar.sheet")!;
  act(() => { sheet.dispatchEvent(new MouseEvent("mouseenter")); sheet.querySelector<HTMLButtonElement>("button")!.focus(); });
  act(() => rail.querySelector<HTMLButtonElement>("button")!.focus());
  expect(root.querySelector(".sidebar.sheet")).not.toBeNull();
  act(() => { sheet.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: document.body })); });
  expect(root.querySelector(".sidebar.sheet")).toBeNull();
});
it("keeps a keyboard-opened peek menu usable after the pointer leaves", () => {
  const rail = root.querySelector<HTMLElement>(".sidebar.rail")!;
  act(() => { rail.dispatchEvent(new MouseEvent("mouseenter")); vi.advanceTimersByTime(400); });
  const sheet = root.querySelector<HTMLElement>(".sidebar.sheet")!;
  const menuButton = sheet.querySelector<HTMLButtonElement>('[aria-label="Sidebar menu: layout"]')!;
  act(() => { menuButton.focus(); sheet.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: document.body })); });
  act(() => { menuButton.click(); vi.advanceTimersByTime(50); });
  expect(document.querySelector('[role="menu"]')).not.toBeNull();
  expect(root.querySelector(".sidebar.sheet")).not.toBeNull();
  act(() => { sheet.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: document.body })); });
  expect(root.querySelector(".sidebar.sheet")).not.toBeNull();
  act(() => rail.querySelector<HTMLButtonElement>("button")!.focus());
  expect(root.querySelector(".sidebar.sheet")).toBeNull();
  expect(occlusionReasons.value).not.toContain("sidebar-sheet");
});
it("retains click-open sheet and rail keyboard actions", () => {
  const rail = root.querySelector<HTMLElement>(".sidebar.rail")!;
  const tab = rail.querySelector<HTMLButtonElement>('[aria-label="Rail tab"]')!;
  expect(tab.getAttribute("aria-current")).toBe("true");
  act(() => tab.click());
  expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), "activate");
  act(() => { tab.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "F10", shiftKey: true })); });
  expect(document.querySelector('[role="menu"]')).not.toBeNull();
  act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  act(() => rail.querySelector<HTMLButtonElement>('[aria-label="Show sidebar"]')!.click());
  expect(root.querySelector(".sidebar.sheet")).not.toBeNull();
  expect(root.querySelector(".sb-scrim")).not.toBeNull();
});
it("leaves room for the tabs when many apps are open, and keeps the app in front in sight", () => {
  const rail = () => root.querySelector<HTMLElement>(".sidebar.rail");
  const app = (id: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name: id, capabilities: [], entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }] } }) as never;
  const height = winH.peek();
  act(() => {
    winH.value = 820;
    apps.value = Array.from({ length: 20 }, (_, i) => app(`app${i}`));
    openList.value = Array.from({ length: 20 }, (_, i) => ({ appId: `app${i}`, at: i }));
    layout.value = { mode: 1, items: [{ id: "v", appId: "app15", viewId: "main", slot: "pane" }] }; focusedId.value = "v";
    sidebarEntries.value = Array.from({ length: 20 }, (_, i) => ({ appId: "app0", id: `t${i}`, kind: "tab" as const, title: `Tab ${i}`, state: { active: true } }));
  });
  const shown = [...(rail()?.querySelectorAll<HTMLElement>(".app-row [data-app-id]") ?? [])].map((b) => b.dataset.appId);
  expect(shown).toHaveLength(6);
  expect(shown).toContain("app15");
  expect(rail()?.querySelector<HTMLElement>(".sb-listwrap")?.style.minHeight).toBe("280px");
  // The list is the tabs' alone; every other app is one press away.
  expect(rail()?.querySelectorAll(".sb-scroll [data-app-id]")).toHaveLength(0);
  expect(rail()?.querySelector('[aria-label="All apps, 14 not pinned"]')).not.toBeNull();
  winH.value = height; openList.value = [];
});
it("scopes rail layout and selection styles to the rail sidebar", () => {
  const css = readFileSync("src/sidebar.css", "utf8");
  expect(css).not.toMatch(/(^|[},]\s*)\.rail\s+\./m);
  expect(css).toContain('.sidebar.rail .app-btn[aria-current="true"]');
});
