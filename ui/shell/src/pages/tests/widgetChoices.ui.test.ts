// @vitest-environment happy-dom
// "Choose what it shows…" (docs/CONTRACT.md § 3.7), rendered: only a widget with options has it; a choice is saved at once, with Undo;
// the card's title says it, never while Presenting; the same widget is placed twice with different choices and never twice with the same;
// a choice that is gone is said on the card; the sheet lists what the app answers for the settings as they are.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp, WidgetInfo, WidgetState } from "@mini/types";
import { api, bootstrap } from "../../api/client";
import { MenubarCustomizeBody } from "../../frame/MenubarCustomize";
import { TopbarPeek } from "../../frame/TopbarPeek";
import { WidgetChoices } from "../../frame/WidgetChoices";
import { SidebarWidgets } from "../../frame/sidebar/Widgets";
import { presenting } from "../../state/audience";
import { EMPTY_MENUBAR, menubarPrefs } from "../../state/menubarPrefs";
import { apps, toasts } from "../../state/store";
import { choiceAsk } from "../../state/widgetOptions";
import { sidebarWidgets, topbarWidgets, widgetStates } from "../../state/widgets";
import { instanceKey } from "../../state/widgetsModel";
import { must } from "../../testSupport";
import { WidgetsPage } from "../widgets";

const ID = "dev.test.board";
const OPTIONS = [
  { id: "project", label: "Board", kind: "choice", choices: [{ value: "", label: "This board" }], from: "board.list.v1" },
  { id: "label", label: "Label", kind: "choice", choices: [{ value: "", label: "Any label" }], from: "board.labels.v1" },
  { id: "days", label: "Days ahead", kind: "number", default: 7, min: 1, max: 60 },
];
const widget = (id: string, title: string, options?: unknown) => ({ id, title, action: "board.read.v1", sizes: ["s", "m"], defaultSize: "m", placements: ["sidebar"], preview: { kind: "metric", value: 3 }, ...(options ? { options } : {}) });
const BOARD = {
  id: ID, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id: ID, name: "Board", version: "1.0.0", entry: { worker: "w.js" }, views: [{ id: "main", title: "Board", slots: ["full-page"] }], capabilities: [],
    widgets: [widget("open", "My open tasks", OPTIONS), widget("plain", "Today")],
    actions: ["board.read.v1", "board.list.v1", "board.labels.v1"].map((id) => ({ id, title: id, sideEffect: "none", handler: "worker" })) },
} as unknown as InstalledApp;

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});

let root: HTMLDivElement;
let save: ReturnType<typeof vi.fn>;
let invoke: ReturnType<typeof vi.fn>;
let answers: Record<string, unknown>;
/** What the widget's data says for its settings. */
let chosen: (input: Record<string, unknown> | undefined) => unknown;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [BOARD]; sidebarWidgets.value = []; widgetStates.value = {}; toasts.value = []; choiceAsk.value = null; presenting.value = false;
  answers = { "board.list.v1": { choices: [{ value: "web", label: "Website", hint: "3 open" }] }, "board.labels.v1": { choices: [] } };
  chosen = (i) => (i?.project ? { text: "Website" } : undefined);
  save = vi.fn(async () => ({}));
  invoke = vi.fn(async ({ action }: { action: string }) => ({ status: "ok", output: answers[action] }));
  vi.spyOn(api, "saveCoreSettings").mockImplementation(save as never);
  vi.spyOn(api, "invoke").mockImplementation(invoke as never);
  vi.spyOn(api, "widgetWatch").mockResolvedValue(undefined as never);
  vi.spyOn(api, "catalog").mockResolvedValue([]);
  vi.spyOn(api, "contexts").mockResolvedValue({ local: [{ id: "w", name: "W" }], accounts: [], active: { workspace: "w" } } as never);
  vi.spyOn(api, "widgets").mockResolvedValue(must(BOARD.manifest.widgets).map((w) => ({ key: `${ID}/${w.id}`, appId: ID, appName: "Board", icon: "", description: "", id: w.id, title: w.title, action: "x", sizes: ["s", "m"], defaultSize: "m", refreshSec: 60, placements: ["sidebar"], preview: w.preview })) as unknown as WidgetInfo[]);
  vi.spyOn(api, "widgetRead").mockImplementation((async (app: string, w: string, input?: Record<string, unknown>) => ({
    key: instanceKey(app, w, input), appId: app, widget: w, status: "ok", updatedAt: Date.now(), refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true,
    data: { kind: "metric", value: 3, ...(chosen(input) ? { chosen: chosen(input) } : {}) },
  } as WidgetState)) as never);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); apps.value = []; sidebarWidgets.value = []; choiceAsk.value = null; presenting.value = false; });

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const sidebar = async () => { await act(async () => { render(h("div", {}, h(SidebarWidgets, {}), h(WidgetChoices, {})), root); }); await settle(); };
const gallery = async () => { await act(async () => { render(h("div", {}, h(WidgetsPage, { params: {}, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() } as never), h(WidgetChoices, {})), root); }); await settle(); };
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await settle(); };
const named = (text: string, sel = "button") => [...document.querySelectorAll<HTMLElement>(sel)].filter((b) => b.textContent?.trim() === text);
const titles = () => [...root.querySelectorAll(".sw-title .t")].map((t) => t.textContent);
const row = (id: string) => document.querySelector<HTMLElement>(`[data-widget-option="${id}"]`);
const pick = async (option: string, label: string) => {
  await click(row(option)?.querySelector<HTMLElement>("button.mini-listbox"));
  await click([...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.querySelector(".t")?.textContent === label));
};
const openMenu = async (i = 0) => click(root.querySelectorAll<HTMLElement>(".sw-more")[i]);
const inputs = () => sidebarWidgets.value.map((w) => w.input);

describe("choosing what a sidebar widget shows", () => {
  it("is not there for a widget without options, nor while Presenting", async () => {
    sidebarWidgets.value = [{ id: "p", app: ID, widget: "plain" }, { id: "a", app: ID, widget: "open" }];
    await sidebar();
    await openMenu(0);
    expect(named("Choose what it shows…", '[role^="menuitem"]')).toHaveLength(0);
    await click(document.querySelector<HTMLElement>(".mini-menu-backdrop"));
    await act(async () => { presenting.value = true; });
    await openMenu(1);
    expect(named("Choose what it shows…", '[role^="menuitem"]')).toHaveLength(0);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("changes it at once, says it in the title, and takes it back", async () => {
    sidebarWidgets.value = [{ id: "a", app: ID, widget: "open", size: "m" }];
    await sidebar();
    expect(titles()).toEqual(["My open tasks"]);
    await openMenu();
    await click(named("Choose what it shows…", '[role^="menuitem"]')[0]);
    // A list with nothing to choose from has no row; the others stand under their names.
    expect(row("label")).toBeNull();
    expect(row("project")?.textContent).toContain("This board");
    await pick("project", "Website");
    expect(inputs()).toEqual([{ project: "web" }]);
    expect(save).toHaveBeenLastCalledWith({ "sidebar.widgets": expect.objectContaining({ items: [expect.objectContaining({ id: "a", size: "m", input: { project: "web" } })] }) });
    expect(titles()).toEqual(["My open tasks · Website"]);
    // The lists are asked for again with the new settings: another board has other labels.
    expect(invoke).toHaveBeenCalledWith({ action: "board.labels.v1", input: { project: "web" } });
    const said = toasts.value.at(-1);
    expect([said?.text, said?.action]).toEqual(["Changed what My open tasks shows", "Undo"]);
    await act(async () => { said?.onAction?.(); });
    await settle();
    expect(inputs()).toEqual([undefined]);
    expect(titles()).toEqual(["My open tasks"]);
  });

  it("what was chosen is never in the title while Presenting", async () => {
    sidebarWidgets.value = [{ id: "a", app: ID, widget: "open", input: { project: "web" } }];
    await sidebar();
    expect(root.textContent).toContain("Website");
    await act(async () => { presenting.value = true; });
    expect(root.innerHTML).not.toContain("Website");
  });

  it("does not make two widgets that show the same", async () => {
    sidebarWidgets.value = [{ id: "a", app: ID, widget: "open" }, { id: "b", app: ID, widget: "open", input: { project: "web" } }];
    await sidebar();
    await act(async () => { choiceAsk.value = { kind: "placed", place: "sidebar", id: "a" }; });
    await settle();
    await pick("project", "Website");
    expect(inputs()).toEqual([undefined, { project: "web" }]);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("You have one that shows this already.");
  });

  it("says that a choice is gone, and Choose opens the sheet, which says so too", async () => {
    chosen = () => ({ gone: "project" });
    sidebarWidgets.value = [{ id: "a", app: ID, widget: "open", input: { project: "old" } }];
    await sidebar();
    expect(root.textContent).toContain("That board is not here. Showing: This board.");
    await click(named("Choose")[0]);
    expect(row("project")?.textContent).toContain("Not here now");
    await pick("project", "This board");
    expect(inputs()).toEqual([undefined]);
  });

  it("a widget that has nothing to show until something is chosen has the button that chooses", async () => {
    chosen = (i) => (i?.project === "web" ? { text: "Website" } : { ask: "project", ...(i?.project ? { gone: "project" } : {}) });
    sidebarWidgets.value = [{ id: "a", app: ID, widget: "open" }, { id: "b", app: ID, widget: "open", input: { project: "old" } }];
    await sidebar();
    expect(root.textContent).toContain("Nothing chosen yet");
    // Its default shows nothing, so one that is gone does not say "Showing: This board."
    expect(root.textContent).toContain("That board is not here.");
    expect(root.textContent).not.toContain("Showing:");
    expect(named("Choose another")).toHaveLength(1);
    await click(named("Choose a board")[0]);
    await pick("project", "Website");
    expect(inputs()[0]).toEqual({ project: "web" });
    expect(named("Choose a board")).toHaveLength(0);
  });

  it("with nothing to choose from yet, the sheet says what makes there be something, and opens the app", async () => {
    const one = { ...BOARD, manifest: { ...BOARD.manifest, widgets: [widget("open", "My open tasks", OPTIONS.slice(0, 2))] } } as InstalledApp;
    apps.value = [one];
    answers = { "board.list.v1": { choices: [] }, "board.labels.v1": { choices: [], none: "Add a label to a task, and it is here." } };
    sidebarWidgets.value = [{ id: "a", app: ID, widget: "open" }];
    await sidebar();
    const open = async () => { await act(async () => { choiceAsk.value = { kind: "placed", place: "sidebar", id: "a" }; }); await settle(); };
    const text = () => document.querySelector("[data-nothing-to-choose]")?.textContent;
    await open();
    expect(text()).toBe("Nothing to choose from yet.Add a label to a task, and it is here.Open Board");
    await click(named("Open Board", "[data-nothing-to-choose] button")[0]);
    expect(choiceAsk.value).toBeNull();
    // An app that says nothing about it still gets a sentence.
    answers = { "board.list.v1": { choices: [] }, "board.labels.v1": { choices: [] } };
    await open();
    expect(text()).toContain("This shows all there is in Board so far.");
  });

  it("a number is taken when the typing rests, and only within its range", async () => {
    sidebarWidgets.value = [{ id: "a", app: ID, widget: "open" }];
    await sidebar();
    await act(async () => { choiceAsk.value = { kind: "placed", place: "sidebar", id: "a" }; });
    await settle();
    const type = async (v: string) => { const i = must(row("days")?.querySelector("input")); await act(async () => { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
    await type("99");
    expect(row("days")?.textContent).toContain("From 1 to 60.");
    await type("1"); await type("14");
    expect(inputs()).toEqual([undefined]);
    await act(async () => { await new Promise((r) => setTimeout(r, 560)); });
    expect(inputs()).toEqual([{ days: 14 }]);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("a list that cannot be read says why, and the other choices still work", async () => {
    invoke.mockImplementation(async ({ action }: { action: string }) => (action === "board.list.v1" ? { status: "denied", error: { code: "forbidden", message: "Not allowed here." } } : { status: "ok", output: { choices: [] } }));
    sidebarWidgets.value = [{ id: "a", app: ID, widget: "open" }];
    await sidebar();
    await act(async () => { choiceAsk.value = { kind: "placed", place: "sidebar", id: "a" }; });
    await settle();
    expect(row("project")?.textContent).toContain("Could not read the list: Not allowed here.");
    expect(row("days")).not.toBeNull();
  });
});

describe("the choice in the heading", () => {
  const TITLED = [{ id: "project", label: "Board", kind: "choice", choices: [{ value: "", label: "None yet" }], from: "board.list.v1", title: true }];
  const titled = () => { apps.value = [{ ...BOARD, manifest: { ...BOARD.manifest, widgets: [widget("open", "One board", TITLED)] } } as InstalledApp]; };
  const fold = () => root.querySelector<HTMLElement>(".sw-fold");

  it("an open card's choice is a button that opens the sheet; a folded one's is not, and the arrow folds", async () => {
    sidebarWidgets.value = [{ id: "a", app: ID, widget: "open", input: { project: "web" } }, { id: "b", app: ID, widget: "open" }];
    await sidebar();
    expect(root.querySelector(".cn-b")).toBeNull();
    await click(fold());
    expect([fold()?.getAttribute("aria-expanded"), titles()[0]]).toEqual(["true", "My open tasks · Website"]);
    const name = must(root.querySelector<HTMLElement>("button.cn-b"));
    expect([name.textContent, name.getAttribute("aria-label")]).toEqual(["Website", "Website, choose what it shows"]);
    await click(name);
    expect(choiceAsk.value).toEqual({ kind: "placed", place: "sidebar", id: "a" });
    expect(row("project")).not.toBeNull();
    expect(fold()?.getAttribute("aria-expanded")).toBe("true");
    await act(async () => { choiceAsk.value = null; });
    // A press anywhere else on the heading folds it, as before.
    await click(root.querySelector<HTMLElement>(".sw-title"));
    expect([fold()?.getAttribute("aria-expanded"), root.querySelector(".cn-b")]).toEqual(["false", null]);
  });

  it("a widget that is what was chosen is called by it everywhere, and by its own name while Presenting", async () => {
    titled();
    sidebarWidgets.value = [{ id: "a", app: ID, widget: "open", input: { project: "web" } }];
    await sidebar();
    expect([titles(), root.querySelector("section.sw")?.getAttribute("aria-label"), root.querySelector(".sw-more")?.getAttribute("aria-label")]).toEqual([["Website"], "Website", "Website options"]);
    await click(fold());
    expect(root.querySelector("button.cn-b")?.textContent).toBe("Website");
    await act(async () => { presenting.value = true; });
    expect([titles(), root.innerHTML.includes("Website")]).toEqual([["One board"], false]);
  });

  it("in the top bar's card it opens the sheet of the chip's widget, and the card goes", async () => {
    titled();
    const w = { id: "t", app: ID, widget: "open", input: { project: "web" } };
    topbarWidgets.value = [w];
    widgetStates.value = { [instanceKey(ID, "open", w.input)]: { key: "", appId: ID, widget: "open", status: "ok", updatedAt: Date.now(), refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true, data: { kind: "metric", value: 3, chosen: { text: "Website" } } } as WidgetState };
    const onClose = vi.fn();
    await act(async () => { render(h(TopbarPeek, { w, at: { x: 0, y: 0 }, onClose }), root); });
    await settle();
    expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Website");
    await click(document.querySelector<HTMLElement>(".tb-peek-t button"));
    expect([choiceAsk.value, onClose.mock.calls.length]).toEqual([{ kind: "placed", place: "topbar", id: "t" }, 1]);
    topbarWidgets.value = [];
  });

  it("with many choices they are found by typing, and the app is asked for the words when it has more", async () => {
    titled();
    invoke.mockImplementation(async ({ input }: { input: { find?: string } }) => ({ status: "ok", output: input.find ? { choices: [{ value: "old", label: "Website 2019" }] } : { more: true, choices: [{ value: "web", label: "Website" }, { value: "app", label: "Phone app" }] } }));
    sidebarWidgets.value = [{ id: "a", app: ID, widget: "open" }];
    await sidebar();
    await act(async () => { choiceAsk.value = { kind: "placed", place: "sidebar", id: "a" }; });
    await settle();
    await click(row("project")?.querySelector<HTMLElement>("button.mini-listbox"));
    const box = must(document.querySelector<HTMLInputElement>('input[role="combobox"]'));
    await act(async () => { box.value = "website"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 260)); });
    expect(invoke).toHaveBeenLastCalledWith({ action: "board.list.v1", input: { find: "website" } });
    expect([...document.querySelectorAll('[role="option"] .t')].map((t) => t.textContent)).toEqual(["Website", "Website 2019"]);
    await click([...document.querySelectorAll<HTMLElement>('[role="option"]')].at(-1));
    expect(inputs()).toEqual([{ project: "old" }]);
    // The words are never saved, and the name stands until the app lists it.
    expect(row("project")?.querySelector("button")?.getAttribute("aria-label")).toBe("Board: Website 2019");
  });
});

describe("in the Widget Gallery", () => {
  it("offers it on the shelf, and places the same widget again with other choices", async () => {
    sidebarWidgets.value = [{ id: "a", app: ID, widget: "open" }, { id: "p", app: ID, widget: "plain" }];
    await gallery();
    const shelf = must(root.querySelector('[aria-label="In your sidebar"]'));
    const menuOf = async (el: Element | null) => { await click(must(el?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]:last-of-type'))); };
    // Only the widget with choices has the row in its menu.
    await menuOf(shelf.querySelector('[data-widget$="/plain"]'));
    expect(named("Choose what it shows…")).toHaveLength(0);
    await menuOf(shelf.querySelector('[data-widget$="/plain"]'));
    await menuOf(shelf.querySelector('[data-widget$="/open"]'));
    expect(named("Choose what it shows…")).toHaveLength(1);
    await click(must(root.querySelector<HTMLButtonElement>('.wg-card[data-widget$="/open"] button[aria-label^="More for "]')));
    expect(named("Add another…")).toHaveLength(1);
    await click(named("Add another…")[0]);
    const add = () => must([...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === "Add to sidebar"));
    expect(add().disabled).toBe(true);
    await pick("project", "Website");
    expect(inputs()).toEqual([undefined, undefined]);
    expect(add().disabled).toBe(false);
    await click(add());
    expect(inputs()).toEqual([undefined, undefined, { project: "web" }]);
    expect(choiceAsk.value).toBeNull();
  });
});

describe("in the menu bar", () => {
  const bar = { app: ID, widget: "bar" };
  beforeEach(() => {
    apps.value = [{ ...BOARD, manifest: { ...BOARD.manifest, widgets: [{ ...widget("bar", "My open tasks", OPTIONS), placements: ["menubar"] }, { ...widget("flat", "Today"), placements: ["menubar"] }] } } as unknown as InstalledApp];
    menubarPrefs.value = EMPTY_MENUBAR;
  });
  afterEach(() => { menubarPrefs.value = EMPTY_MENUBAR; });
  const settings = async () => { await act(async () => { render(h("div", {}, h(MenubarCustomizeBody, {}), h(WidgetChoices, {})), root); }); await settle(); };
  const saved = () => (must(save.mock.calls.at(-1))[0] as Record<string, { widgets: unknown[] } | null>)["menubar.surface"];

  it("is chosen in the settings row of a widget that is there, saved with it, said on the row, and undone", async () => {
    await settings();
    expect(named("Choose what it shows…")).toHaveLength(0);
    await act(async () => { menubarPrefs.value = { ...EMPTY_MENUBAR, widgets: [bar, { app: ID, widget: "flat" }] }; });
    await settle();
    expect(named("Choose what it shows…")).toHaveLength(1);
    await click(named("Choose what it shows…")[0]);
    await pick("project", "Website");
    expect(saved()?.widgets).toEqual([{ ...bar, input: { project: "web" } }, { app: ID, widget: "flat" }]);
    expect(root.textContent).toContain("My open tasks · Website");
    await act(async () => { must(toasts.value.at(-1)).onAction?.(); });
    expect(menubarPrefs.value.widgets).toEqual([bar, { app: ID, widget: "flat" }]);
    chosen = () => ({ gone: "project" });
    await act(async () => { menubarPrefs.value = { ...EMPTY_MENUBAR, widgets: [{ ...bar, input: { project: "old" } }] }; });
    await settle();
    expect(root.textContent).toContain("That board is not here. Showing: This board.");
    await act(async () => { presenting.value = true; });
    expect(named("Choose what it shows…")).toHaveLength(0);
  });
});
