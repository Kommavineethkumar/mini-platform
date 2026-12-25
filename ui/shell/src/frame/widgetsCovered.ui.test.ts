// @vitest-environment happy-dom
// "Hide what widgets say": in the sidebar, the top bar, a card kept on screen, the at a glance sheet and the menu bar, a widget is its name and icon
// only. Nothing of what it says is in the page, in a label or in a tooltip, and nothing of it can be pressed. One pressed shows alone.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "./AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp, WidgetState } from "@mini/types";
import { api } from "../api/client";
import { glanceNow, glanceWidgets } from "../state/glanceBoot";
import { menubarPrefs } from "../state/menubarPrefs";
import { apps, toasts } from "../state/store";
import { keptWidgets, sidebarLoaded, sidebarStack, sidebarWidgets, topbarWidgets, widgetStates } from "../state/widgets";
import { COVERED_KEY, coverWidgets, isCovered, widgetsCovered } from "../state/widgetsCovered";
import { instanceKey } from "../state/widgetsModel";
import { must } from "../testSupport";
import { HomeWidgets } from "./HomeWidgets";
import { SidebarWidgets } from "./sidebar/Widgets";
import { TopbarWidgets } from "./TopbarWidgets";
import { WidgetGlance } from "./WidgetGlance";
import { WIDGET_GLANCE_COMMANDS, WIDGET_GLANCE_PALETTE_COMMANDS, WIDGETS_COVER, WIDGETS_UNCOVER, widgetPaletteCommands } from "./widgetGlanceCommands";

const app = (id: string, name: string, title: string): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", entry: { worker: "w.js" }, views: [{ id: "main", title: name, slots: ["full-page"] }], capabilities: [],
    widgets: [{ id: "w", title, action: "x.read", privacy: "public", placements: ["sidebar", "topbar", "menubar"], options: [{ id: "list", label: "List", kind: "choice", choices: [{ value: "a", label: "A" }] }] }],
    actions: [{ id: "x.read", title: "x", sideEffect: "none", handler: "worker" }, { id: "x.done", title: "x", sideEffect: "local", handler: "worker" }] },
}) as unknown as InstalledApp;
const [A, B] = [app("dev.test.a", "Board", "My tasks"), app("dev.test.b", "Plan", "Up next")];
const said = (word: string) => ({ kind: "list", title: `${word} title`, subtitle: `${word} subtitle`, glance: { text: `${word} glance` }, chosen: { text: `${word} chosen` }, footer: { text: `${word} footer` },
  items: [{ title: `${word} row`, action: { id: "x.done", label: `${word} button` } }], actions: [{ id: "x.done", label: `${word} action` }], add: { id: "x.done", label: `${word} add` } });
const state = (a: InstalledApp, word: string, more = {}) => ({ key: a.id, appId: a.id, widget: "w", status: "ok", data: said(word), updatedAt: Date.now(), refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true, ...more }) as unknown as WidgetState;

let root: HTMLDivElement;
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const draw = async (v: unknown) => { act(() => { render(v as never, root); }); await settle(); };
const page = () => document.body.outerHTML;
const row = (name: string) => must(WIDGET_GLANCE_PALETTE_COMMANDS.find((c) => c.name === name));
const run = (name: string) => act(() => { WIDGET_GLANCE_COMMANDS[name]?.(); });
beforeEach(() => {
  localStorage.clear();
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [A, B];
  const list = [A, B].map((a) => ({ id: a.id.slice(-1), app: a.id, widget: "w" }));
  sidebarWidgets.value = list; topbarWidgets.value = list; sidebarStack.value = false; sidebarLoaded.value = true; keptWidgets.value = [];
  menubarPrefs.value = { ...menubarPrefs.value, widgets: list.map((w) => ({ app: w.app, widget: "w" })) };
  widgetStates.value = { [instanceKey(A.id, "w")]: state(A, "Salary"), [instanceKey(B.id, "w")]: state(B, "Clinic", { status: "error", error: "Clinic error" }) };
  vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 });
  vi.spyOn(api, "widgetRead").mockImplementation((async (id: string) => widgetStates.peek()[instanceKey(id, "w")]) as never);
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
});
afterEach(() => {
  act(() => { render(null, root); coverWidgets(false); }); root.remove(); vi.restoreAllMocks();
  apps.value = []; sidebarWidgets.value = []; topbarWidgets.value = []; toasts.value = []; menubarPrefs.value = { ...menubarPrefs.value, widgets: [] };
});

it("is one command, there and back, and is remembered on this device", () => {
  expect([row(WIDGETS_COVER).available(), row(WIDGETS_UNCOVER).available()]).toEqual([true, false]);
  run(WIDGETS_COVER);
  expect([row(WIDGETS_COVER).available(), row(WIDGETS_UNCOVER).available()]).toEqual([false, true]);
  expect(localStorage.getItem(COVERED_KEY)).toBe("1");
  expect(widgetPaletteCommands().map((c) => c.title)).toEqual(["My tasks", "Up next"]);
  run(WIDGETS_UNCOVER);
  expect(widgetsCovered.value).toBe(false);
  expect(localStorage.getItem(COVERED_KEY)).toBeNull();
});

for (const stack of [false, true]) it(`leaves names in the sidebar${stack ? ", one at a time" : ""}, and shows the one that is pressed until another is`, async () => {
  sidebarStack.value = stack;
  await draw(h(SidebarWidgets, {}));
  expect(page()).toContain("Salary");
  run(WIDGETS_COVER);
  expect(page()).not.toMatch(/Salary|Clinic/);
  expect(root.textContent).toContain("My tasks");
  expect(root.querySelector(".sw input, .sw-more, .sw-fix")).toBeNull();
  const cover = must(root.querySelector<HTMLElement>('[data-widget="dev.test.a/w"] button'));
  cover.focus();
  act(() => cover.click());
  await settle();
  expect(root.textContent).toContain("Salary row");
  expect(page()).not.toContain("Clinic");
  expect(must(root.querySelector('[data-widget="dev.test.a/w"]')).contains(document.activeElement)).toBe(true);
  // The command puts it back under its cover too.
  expect(row(WIDGETS_COVER).available()).toBe(true);
  run(WIDGETS_COVER);
  expect(page()).not.toMatch(/Salary|Clinic/);
  act(() => must(root.querySelector<HTMLElement>('[aria-label="Show what widgets say"]')).click());
  expect(root.textContent).toContain("Salary");
});

it("leaves icons in the top bar, and a pressed one says what it does while its card is open", async () => {
  await draw(h(TopbarWidgets, { visible: true }));
  expect(page()).toContain("Salary glance");
  run(WIDGETS_COVER);
  expect(page()).not.toMatch(/Salary|Clinic/);
  const chips = () => [...root.querySelectorAll<HTMLElement>("[data-tbwg]")];
  expect(chips().map((c) => [c.getAttribute("aria-label"), c.title])).toEqual([["My tasks, covered", "My tasks, covered"], ["Up next, covered", "Up next, covered"]]);
  act(() => must(chips()[0]).click());
  await settle();
  expect(document.querySelector('[data-testid="topbar-peek"]')?.textContent).toContain("Salary row");
  expect(page()).not.toContain("Clinic");
  act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await settle();
  expect(document.querySelector('[data-testid="topbar-peek"]')).toBeNull();
  expect(isCovered(instanceKey(A.id, "w"))).toBe(true);
  expect(page()).not.toMatch(/Salary|Clinic/);
});

it("covers the cards of the at a glance sheet and of Home, each with one button to show it", async () => {
  coverWidgets(true);
  for (const v of [h(WidgetGlance, {}), h(HomeWidgets, { list: sidebarWidgets.value })]) {
    await draw(v);
    expect(page()).not.toMatch(/Salary|Clinic/);
    const shows = [...document.querySelectorAll<HTMLElement>("[data-widget-covered] button")];
    expect(shows.map((b) => b.getAttribute("aria-label"))).toEqual(["Show what My tasks says for now", "Show what Up next says for now"]);
    act(() => must(shows[0]).click());
    await settle();
    expect(page()).toContain("Salary row");
    expect(page()).not.toContain("Clinic");
    act(() => { render(null, root); coverWidgets(true); });
  }
});

it("sends the menu bar names alone, with no button and nothing under a row", () => {
  expect(JSON.stringify(glanceNow.value)).toContain("Salary glance");
  coverWidgets(true);
  expect(glanceWidgets.value).toEqual([{ appId: A.id, widget: "w", title: "My tasks", text: "" }, { appId: B.id, widget: "w", title: "Up next", text: "" }]);
  expect(JSON.stringify(glanceNow.value)).not.toMatch(/Salary|Clinic/);
});
