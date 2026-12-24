// @vitest-environment happy-dom
// The person's sets of sidebar widgets, rendered: kept from the gallery, shown in one press from the gallery, a widget's menu and the
// command bar as one save with one Undo, updated, renamed and removed; a time of its own; and a ready-made set kept, or sent to the
// Dashboard and taken back. Nothing of it shows before there are two widgets.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp, WidgetInfo } from "@mini/types";
import { api, bootstrap } from "../../api/client";
import { paletteCommands, runCommand } from "../../frame/commands";
import { WidgetSetDialogs } from "../../frame/sidebar/WidgetSetDialogs";
import { SidebarWidgets } from "../../frame/sidebar/Widgets";
import { presenting } from "../../state/audience";
import { NO_SETS } from "../../state/mySets";
import { askTheClock, setAsk } from "../../state/mySetsStore";
import { apps, toasts } from "../../state/store";
import { loadSidebarWidgets, mySets, sidebarLoaded, sidebarStack, sidebarWidgets } from "../../state/widgets";
import { must } from "../../testSupport";
import { WidgetsPage } from "../widgets";

const ALL = [["dev.mini.schedule", "Schedule", "next", "Up next"], ["dev.mini.teamboard", "Board", "my-open", "My open tasks"], ["dev.mini.notes", "Notes", "todos", "To-dos in notes"], ["dev.mini.focus", "Focus", "active", "Focus timer"]] as const;
const preview = { kind: "list", items: [{ title: "Sample" }] };
const widgetOf = (w: (typeof ALL)[number]) => ({ id: w[2], title: w[3], action: "x", sizes: ["s", "m"], defaultSize: "m", placements: ["sidebar", "dashboard"], preview });
const app = (id: string, name: string, over: object) => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", entry: {}, views: [], capabilities: [], actions: [], ...over },
}) as unknown as InstalledApp;
const DASHBOARD = app("dev.mini.dashboard", "Dashboard", { actions: [{ id: "dashboard.tile.remove.v1" }] });
const w = (i: number) => { const x = must(ALL[i]); return { id: `w${i}`, app: x[0], widget: x[2] }; };

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});
let root: HTMLDivElement;
let save: ReturnType<typeof vi.fn>;
let toast: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [...ALL.map((x) => app(x[0], x[1], { widgets: [widgetOf(x)] })), DASHBOARD];
  sidebarWidgets.value = [w(0), w(1)];
  sidebarStack.value = false;
  mySets.value = NO_SETS;
  sidebarLoaded.value = true;
  toasts.value = [];
  setAsk.value = null;
  save = vi.fn(async () => ({}));
  toast = vi.fn();
  vi.spyOn(api, "widgets").mockResolvedValue(ALL.map((x) => ({ ...widgetOf(x), key: `${x[0]}/${x[2]}`, appId: x[0], appName: x[1], icon: "", description: "", refreshSec: 60 }) as unknown as WidgetInfo));
  vi.spyOn(api, "catalog").mockResolvedValue([]);
  vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 });
  vi.spyOn(api, "widgetRead").mockRejectedValue(new Error("not here"));
  vi.spyOn(api, "saveCoreSettings").mockImplementation(save as never);
  vi.spyOn(api, "contexts").mockResolvedValue({ local: [{ id: "w", name: "W" }], accounts: [], active: { workspace: "w" } } as never);
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  apps.value = []; sidebarWidgets.value = []; mySets.value = NO_SETS; toasts.value = []; setAsk.value = null; presenting.value = false;
});
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const open = async () => {
  await act(async () => { render(h("div", {}, h(SidebarWidgets, {}), h(WidgetsPage, { params: {}, navigate: vi.fn(), openApp: vi.fn(), toast } as never), h(WidgetSetDialogs, {})), root); });
  await settle();
};
const button = (el: Element, label: string) => Array.from(el.querySelectorAll<HTMLElement>("button, [role^=menuitem]")).find((b) => (b.textContent?.trim() || b.getAttribute("aria-label")) === label);
const press = async (el: Element, label: string) => { await act(async () => { must(button(el, label)).click(); }); await settle(); };
const inMenu = () => must(document.querySelector('[role="menu"]'));
const dialog = () => must(document.querySelector('[role="dialog"]'));
const fill = async (label: string, text: string) => {
  const id = must(Array.from(dialog().querySelectorAll("label")).find((l) => l.textContent === label)).getAttribute("for");
  const i = must(dialog().querySelector<HTMLInputElement>(`[id="${id}"]`));
  await act(async () => { i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); });
};
const row = (name: string) => must(Array.from(root.querySelectorAll(".mset")).find((r) => r.querySelector("b")?.textContent === name));
const keep = async (name: string) => { await press(must(root.querySelector(".wg-side")), "Keep as a set"); await fill("Name", name); await press(dialog(), "Keep"); };
const keys = () => sidebarWidgets.value.map((x) => x.widget);
const said = () => must(toasts.value.at(-1));
const undo = async () => { const t = said(); expect(t.action).toBe("Undo"); await act(async () => { t.onAction?.(); }); await settle(); };

it("shows nothing of sets before there are two widgets", async () => {
  sidebarWidgets.value = [w(0)];
  await open();
  expect(button(root, "Keep as a set")).toBeUndefined();
  expect(root.querySelector('[data-testid="my-widget-sets"]')).toBeNull();
  expect(root.querySelector('[aria-label="More for Plan my day"]')).toBeNull();
  await act(async () => { must(root.querySelector<HTMLElement>(".sw-more")).click(); });
  expect(button(inMenu(), "My sets…")).toBeUndefined();
  expect(paletteCommands().filter((c) => c.name.startsWith("widgetset") && c.available())).toEqual([]);
});

it("keeps the widgets as a set, shows it again in one save, and Undo has back what was there", async () => {
  await open();
  await keep("Work");
  expect(button(root, "Keep as a set")).toBeUndefined();
  expect(row("Work").textContent).toContain("Up next and My open tasks");
  expect(row("Work").textContent).toContain("Showing");
  await act(async () => { sidebarWidgets.value = [w(2), w(3)]; sidebarStack.value = true; mySets.value = { sets: mySets.value.sets }; });
  save.mockClear();
  await press(row("Work"), "Show");
  expect(keys()).toEqual(["next", "my-open"]);
  expect(sidebarStack.value).toBe(false);
  expect(save).toHaveBeenCalledTimes(1);
  expect(Object.keys(must(save.mock.calls[0])[0] as object).sort()).toEqual(["sidebar.widgetSets", "sidebar.widgets", "sidebar.widgetsOneAtATime"]);
  expect(said().text).toBe("Work is in the sidebar. What was there is kept as Before Work.");
  expect(row("Before Work").textContent).toContain("To-dos in notes and Focus timer");
  await undo();
  expect(keys()).toEqual(["todos", "active"]);
  expect(sidebarStack.value).toBe(true);
  expect(mySets.value.sets.map((s) => s.name)).toEqual(["Work"]);
});

it("updates, renames and removes a set, each without touching the sidebar", async () => {
  await open();
  await keep("Work");
  await act(async () => { sidebarWidgets.value = [w(0), w(1), w(2)]; });
  expect(row("Work").textContent).toContain("Showing, changed since");
  await press(row("Work"), "Update");
  expect(mySets.value.sets[0]?.items).toHaveLength(3);
  await undo();
  expect(mySets.value.sets[0]?.items).toHaveLength(2);
  await press(row("Work"), "More for Work");
  await press(inMenu(), "Rename…");
  await fill("Name", "Mornings");
  await press(dialog(), "Rename");
  await press(row("Mornings"), "More for Mornings");
  await press(inMenu(), "Remove set");
  expect(mySets.value.sets).toEqual([]);
  expect(keys()).toEqual(["next", "my-open", "todos"]);
  await undo();
  expect(row("Mornings")).toBeTruthy();
});

it("switches from a widget's menu and from the command bar", async () => {
  await open();
  await keep("Work");
  await act(async () => { sidebarWidgets.value = [w(2), w(3)]; });
  await act(async () => { must(root.querySelector<HTMLElement>(".sw-more")).click(); });
  expect(inMenu().querySelectorAll("[role^=menuitem]").length).toBeLessThanOrEqual(10);
  await press(inMenu(), "My sets…");
  await act(async () => { must(Array.from(inMenu().querySelectorAll<HTMLElement>("[role^=menuitem]")).find((x) => x.textContent?.includes("Work"))).click(); });
  expect(keys()).toEqual(["next", "my-open"]);
  await act(async () => { sidebarWidgets.value = [w(2), w(3)]; });
  const c = must(paletteCommands().find((x) => x.title === "Show my Work widgets"));
  expect(c.available()).toBe(true);
  await act(async () => { expect(runCommand(c.name)).toBe(true); });
  expect(keys()).toEqual(["next", "my-open"]);
  expect(runCommand("widgetset:gone")).toBe(false);
});

it("comes by itself at the time the person set, says so, and not while presenting", async () => {
  await open();
  await keep("Work");
  await press(row("Work"), "More for Work");
  await press(inMenu(), "Show at set times…");
  expect(dialog().textContent).toContain("on weekdays. It is in the sidebar now, so it stays after that until you show another.");
  await fill("From", "08:30");
  await press(dialog(), "Save");
  expect(mySets.value.sets[0]?.when).toEqual({ days: [1, 2, 3, 4, 5], from: 510, to: 1080 });
  expect(row("Work").textContent).toContain("on weekdays");
  await act(async () => { sidebarWidgets.value = [w(2), w(3)]; mySets.value = { sets: mySets.value.sets }; });
  const morning = new Date(2026, 11, 9, 8, 30).getTime();
  presenting.value = true;
  await act(async () => { askTheClock(morning); });
  expect(keys()).toEqual(["todos", "active"]);
  presenting.value = false;
  await act(async () => { askTheClock(morning); });
  expect(keys()).toEqual(["next", "my-open"]);
  expect(said().text).toContain("Work is in the sidebar, as you set:");
  await undo();
  expect(keys()).toEqual(["todos", "active"]);
  await act(async () => { askTheClock(morning + 60_000); });
  expect(keys()).toEqual(["todos", "active"]);
});

it("keeps what was changed in a timed set before its Undo was pressed", async () => {
  const morning = new Date(2026, 11, 24, 9, 0).getTime(), slot = { days: [0, 1, 2, 3, 4, 5, 6], from: 8 * 60, to: 12 * 60 };
  mySets.value = { sets: [{ id: "work", name: "Work", items: [w(2), w(3)], one: false, when: slot }] };
  await act(async () => { askTheClock(morning); });
  expect(sidebarWidgets.value).toEqual([w(2), w(3)]);
  // Right after it came: the other way round, one of them larger.
  const changed = [{ ...w(3), size: "m" as const }, w(2)];
  sidebarWidgets.value = changed;
  await undo();
  expect(sidebarWidgets.value).toEqual([w(0), w(1)]);
  expect(must(mySets.value.sets.find((x) => x.id === "work")).items).toEqual(changed);
});

it("keeps a ready-made set, and sends one to the Dashboard with one Undo", async () => {
  await open();
  const day = must(root.querySelector('[data-widget-set="day"]'));
  await press(day, "More for Plan my day");
  await press(inMenu(), "Keep in my sets");
  expect(mySets.value.sets.map((s) => [s.name, s.items.length])).toEqual([["Plan my day", 4]]);
  expect(keys()).toEqual(["next", "my-open"]);
  let n = 0;
  const invoke = vi.spyOn(api, "invoke").mockImplementation(async () => ({ status: "ok", output: { queued: true, id: `t_${++n}` } }) as never);
  await press(day, "More for Plan my day");
  await press(inMenu(), "Add 4 to the Dashboard");
  expect(invoke.mock.calls.map(([c]) => (c.input as { widget?: string }).widget)).toEqual(["next", "my-open", "todos", "active"]);
  const [text, action] = must(toast.mock.calls.at(-1)) as [string, { run: () => void }];
  expect(text).toBe("4 widgets added to the Dashboard");
  await act(async () => { action.run(); });
  expect(must(invoke.mock.calls.at(-1))[0]).toEqual({ action: "dashboard.tile.remove.v1", input: { ids: ["t_1", "t_2", "t_3", "t_4"] } });
});

describe("the setting", () => {
  it("is read with the sidebar's list, and a refused save puts both back", async () => {
    const set = { id: "work", name: "Work", items: [w(0), w(1)], one: false };
    vi.spyOn(api, "coreSettings").mockResolvedValue({ "sidebar.widgets": { items: [w(2), w(3)], sysmonSummaryMigrated: true }, "sidebar.widgetSets": { sets: [set] } });
    await loadSidebarWidgets();
    expect(mySets.value.sets).toEqual([set]);
    save.mockRejectedValueOnce(new Error("no"));
    await act(async () => { runCommand("widgetset:work"); });
    await settle();
    expect(keys()).toEqual(["todos", "active"]);
    expect(mySets.value.sets).toEqual([set]);
  });
});

it("has one notice for one switch after another, so an Undo never mixes in the widgets of the set between", async () => {
  sidebarWidgets.value = [w(0)];
  mySets.value = { sets: [{ id: "a", name: "A", items: [w(1)], one: false }, { id: "b", name: "B", items: [w(2), w(3)], one: false }] };
  await open();
  await press(row("A"), "Show");
  await press(row("B"), "Show");
  expect(toasts.value.filter((t) => t.action === "Undo").map((t) => t.text)).toEqual(["B is in the sidebar."]);
  await undo();
  expect(keys()).toEqual(["my-open"]);
});

it("says a set's name as private words, which nobody else looking gets to read", async () => {
  mySets.value = { sets: [{ id: "a", name: "Divorce", items: [w(2)], one: false }] };
  await open();
  await press(row("Divorce"), "Show");
  expect(said().private).toBe(true);
});
