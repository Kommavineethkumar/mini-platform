// @vitest-environment happy-dom
// Flow VOI-13, Customize the menu bar: Settings › Menu bar in the main window holds what the Customize dialog held (widgets, quick
// actions, which apps' activities and status show), and the popover's "Customize…" opens that section. Changes save at once.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { MenubarCustomizeBody } from "../../frame/MenubarCustomize";
import { glanceEnv } from "../../state/glanceBoot";
import { EMPTY_MENUBAR, MENUBAR_KEY, menubarPrefs } from "../../state/menubarPrefs";
import * as store from "../../state/store";
import { apps } from "../../state/store";
import { widgetStates } from "../../state/widgets";
import { instanceKey } from "../../state/widgetsModel";
import { menubarKey, resetMenubarKeyForTest } from "../../state/menubarKey";
import { SettingsPage } from "./index";
import { searchSettings, SECTION_KEYWORDS } from "./search";
/** The value, or a failed test when it is missing (in place of a non-null assertion). */
const must = <T>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };

const app = (id: string, manifest: Record<string, unknown>) => ({ id, enabled: true, manifest: { id, name: id.split(".").pop() ?? id, views: [], ...manifest } }) as never;
let root: HTMLElement;
const navigate = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  apps.value = [
    app("dev.mini.capital", { capabilities: [{ id: "notify" }], widgets: [{ id: "pnl", title: "Capital", action: "x", placements: ["menubar"] }] }),
    app("dev.mini.notes", { topbar: { actions: [{ id: "new", title: "New note", icon: "plus", action: "notes.create.v1" }] } }),
  ];
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = []; menubarPrefs.value = EMPTY_MENUBAR; vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const box = (label: string) => [...root.querySelectorAll<HTMLLabelElement>("label")].find((l) => l.textContent?.includes(label))?.querySelector<HTMLInputElement>("input");

it("is a tab of Settings, under Appearance, with the three parts of the old dialog", () => {
  act(() => render(h(SettingsPage, { params: { section: "menubar" }, navigate, toast: vi.fn() } as never), root));
  const row = [...root.querySelectorAll<HTMLButtonElement>(".set-layout nav button.row")].find((r) => r.textContent === "Appearance");
  expect(row?.getAttribute("aria-current")).toBe("page");
  expect(root.querySelector("h1")?.textContent).toBe("Appearance");
  const tab = [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === "Menu bar");
  expect(tab?.getAttribute("aria-selected")).toBe("true");
  for (const part of ["menubar-widgets", "menubar-actions", "menubar-apps"]) expect(root.querySelector(`[data-setting="${part}"]`)).not.toBeNull();
  expect(root.textContent).toContain("Capital");
  expect(root.textContent).toContain("New note");
  expect(root.querySelector('[role="dialog"]')).toBeNull(); // a section of the page, not a dialog over it
});

it("saves a choice at once, and Reset to default puts everything back", async () => {
  const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  act(() => render(h(SettingsPage, { params: { section: "menubar" }, navigate, toast: vi.fn() } as never), root));
  const reset = () => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Reset to default"));
  expect(reset().disabled).toBe(true);
  await act(async () => { must(box("Capital")).click(); });
  expect(save).toHaveBeenLastCalledWith({ [MENUBAR_KEY]: expect.objectContaining({ widgets: [{ app: "dev.mini.capital", widget: "pnl" }] }) });
  await act(async () => { must(box("New note")).click(); });
  expect(menubarPrefs.value.actions).toEqual([{ appId: "dev.mini.notes", id: "new" }]);
  expect(reset().disabled).toBe(false);
  await act(async () => { reset().click(); });
  await vi.waitFor(() => expect(save).toHaveBeenLastCalledWith({ [MENUBAR_KEY]: null })); // one save after the other
  expect(menubarPrefs.value).toEqual(EMPTY_MENUBAR);
});

it("has the default widgets on, turns one off for good, and brings it back with Reset to default", async () => {
  apps.value = [
    app("dev.mini.schedule", { widgets: [{ id: "next", title: "Up next", action: "x", placements: ["menubar"] }] }),
    app("dev.mini.focus", { widgets: [{ id: "active", title: "Focus timer", action: "x", placements: ["menubar"] }] }),
  ];
  const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  act(() => render(h(SettingsPage, { params: { section: "menubar" }, navigate, toast: vi.fn() } as never), root));
  const count = () => root.querySelector('[data-setting="menubar-widgets"] .mbc-n')?.textContent;
  const reset = () => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Reset to default"));
  expect([must(box("Up next")).checked, must(box("Focus timer")).checked, count(), reset().disabled]).toEqual([true, true, "2 of 4", true]);
  await act(async () => { must(box("Focus timer")).click(); });
  await vi.waitFor(() => expect(save).toHaveBeenCalled());
  expect(save).toHaveBeenLastCalledWith({ [MENUBAR_KEY]: { ...EMPTY_MENUBAR, offWidgets: [{ app: "dev.mini.focus", widget: "active" }] } });
  expect([must(box("Focus timer")).checked, count(), reset().disabled]).toEqual([false, "1 of 4", false]);
  await act(async () => { reset().click(); });
  await vi.waitFor(() => expect(save).toHaveBeenLastCalledWith({ [MENUBAR_KEY]: null })); // one save after the other
  expect([must(box("Focus timer")).checked, count()]).toEqual([true, "2 of 4"]);
});

it("names each menu bar checkbox for its own app without changing which setting it saves", async () => {
  apps.value = [
    app("dev.mini.browser", { name: "Browser", capabilities: [{ id: "notify" }] }),
    app("dev.mini.schedule", { name: "Schedule", capabilities: [{ id: "notify" }] }),
    app("dev.mini.notes", { name: "Notes" }),
  ];
  const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  await act(() => render(h(MenubarCustomizeBody, {}), root));
  const choices = [...root.querySelectorAll<HTMLInputElement>('[data-setting="menubar-apps"] input[type="checkbox"]')];
  expect(choices.map(input => input.labels?.[0]?.textContent?.trim())).toEqual([
    "Activities for Browser", "Status for Browser", "Activities for Schedule", "Status for Schedule",
  ]);
  expect(choices.map(input => input.checked)).toEqual([true, true, true, true]);
  expect(save).not.toHaveBeenCalled();

  const scheduleStatus = must(choices[3]);
  scheduleStatus.focus();
  await act(async () => { scheduleStatus.click(); });
  expect(document.activeElement).toBe(scheduleStatus);
  expect(choices.map(input => input.checked)).toEqual([true, true, true, false]);
  await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith({ [MENUBAR_KEY]: { ...EMPTY_MENUBAR, hideStatus: ["dev.mini.schedule"] } });
});

it("the popover's Customise… opens Settings › Menu bar in the main window", () => {
  const nav = vi.spyOn(store, "navigate").mockImplementation(() => {});
  glanceEnv.open("customize");
  expect(nav).toHaveBeenCalledWith("settings/menubar");
});

it("is found by Settings search, and lands on the part that was asked for", () => {
  expect(SECTION_KEYWORDS.menubar).toContain("Quick actions");
  const hits = searchSettings([{ value: "menubar", label: "Menu bar", icon: "dock" }], "tray");
  expect(hits[0]).toMatchObject({ value: "menubar" });
  const pin = searchSettings([{ value: "menubar", label: "Menu bar", icon: "dock" }], "pin an action");
  expect(pin[0]).toMatchObject({ value: "menubar", row: "menubar-actions" });
});

it("shows the key that opens the window from any app, and leads to where it is changed", async () => {
  const page = () => act(() => render(h(SettingsPage, { params: { section: "menubar" }, navigate, toast: vi.fn() } as never), root));
  page();
  const row = () => root.querySelector<HTMLElement>('[data-setting="menubar-key"]');
  expect(row(), "a browser has no menu bar window").toBeNull();
  act(() => render(null, root));
  vi.stubGlobal("__MINI__", { desktop: true, platform: "macos" });
  vi.stubGlobal("ipc", { postMessage: () => {} });
  menubarKey.value = { chord: "Mod+Shift+J", state: "on" };
  page();
  expect(must(row()).querySelectorAll(".kbd").length).toBeGreaterThan(0);
  expect(must(row()).textContent).toContain("Press it again to close the window.");
  act(() => { menubarKey.value = { chord: "Mod+Shift+J", state: "refused", reason: "Another application already uses that shortcut." }; });
  expect(must(row()).textContent).toContain("It works only inside Mini. Another application already uses that shortcut.");
  act(() => { menubarKey.value = { chord: null, state: "off" }; });
  expect(must(row()).textContent).toContain("No key opens it now.");
  const change = must(must(row()).querySelector<HTMLButtonElement>("button"));
  await act(async () => { change.click(); });
  expect(navigate).toHaveBeenCalledWith("settings", { section: "shortcuts", row: "key.openMenubar" });
  expect(searchSettings([{ value: "menubar", label: "Menu bar", icon: "dock" }], "menu bar shortcut")[0]).toMatchObject({ row: "menubar-key" });
  resetMenubarKeyForTest();
});

it("shows six widgets and whatever is on, and the rest one press away", async () => {
  apps.value = Array.from({ length: 12 }, (_, i) => app(`dev.test.a${i}`, { widgets: [{ id: "w", title: `Widget ${i}`, action: "x", placements: ["menubar"] }] }));
  menubarPrefs.value = { ...EMPTY_MENUBAR, widgets: [{ app: "dev.test.a11", widget: "w" }] };
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  await act(async () => { render(h(MenubarCustomizeBody, {}), root); });
  const names = () => [...root.querySelectorAll('[data-setting="menubar-widgets"] label')].map((l) => l.textContent?.split(" a")[0]?.trim());
  expect(names()).toContain("Widget 11");
  expect(names().length).toBeLessThanOrEqual(7);
  // Turned off here, it stays where it was pressed.
  await act(async () => { must(box("Widget 11")).click(); });
  expect(must(box("Widget 11")).checked).toBe(false);
  await act(async () => { must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Show all 12")).click(); });
  expect(names()).toHaveLength(12);
});

it("says under each widget what its row says now, and that a quiet one has no row until it has something to say", async () => {
  const w = [{ id: "active", title: "Focus", action: "x", placements: ["menubar"] }];
  apps.value = [app("dev.mini.focus", { widgets: w, actions: [{ id: "f.start.v1" }] }), app("dev.mini.board", { widgets: w })];
  const data: Record<string, unknown> = {
    "dev.mini.focus": { kind: "empty", empty: { text: "No focus block is running." }, glance: { text: "Idle" }, actions: [{ id: "f.start.v1", label: "Start 25 min" }] },
    "dev.mini.board": { kind: "list", items: [{ title: "Salary letter" }], glance: { text: "1 open" } },
  };
  vi.spyOn(api, "widgetRead").mockImplementation((async (id: string) => ({ key: id, appId: id, widget: "active", status: "ok", data: data[id], updatedAt: 1 })) as never);
  await act(async () => { render(h(MenubarCustomizeBody, {}), root); });
  await vi.waitFor(() => expect(root.querySelectorAll(".mbc-note")).toHaveLength(2));
  expect([...root.querySelectorAll(".mbc-note")].map((x) => x.textContent)).toEqual(["Nothing to say now. The row appears when there is. Until then, “Start 25 min” is in focus.", "Now: 1 open"]);
  expect(root.textContent).not.toContain("Salary");
  // A button its app does not declare is not promised.
  await act(async () => { widgetStates.value = { ...widgetStates.value, [instanceKey("dev.mini.focus", "active")]: { data: { ...data["dev.mini.focus"] as object, actions: [{ id: "other", label: "Run" }] }, status: "ok" } as never }; });
  expect(root.querySelector(".mbc-note")?.textContent).toBe("Nothing to say now. The row appears when there is.");
  widgetStates.value = {};
});
