// @vitest-environment happy-dom
// Keep a widget on screen (labs.keepwidget): the cards over the stage, how they are moved, folded and closed, what they step aside for,
// who may see what is in them, and that nothing of it is there while the lab is off. Places alone: state/keptModel.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp, WidgetData, WidgetState } from "@mini/types";
import { api } from "../api/client";
import { presenting } from "../state/audience";
import { setKeepClear } from "../state/keepClear";
import type { KeptWidget } from "../state/keptModel";
import { isKept, keepable, keepToggle } from "../state/keptWidgets";
import { labKeepWidget } from "../state/labSignals";
import { protection } from "../state/lock";
import { apps, layout, toasts } from "../state/store";
import { choiceAsk, choose, placeOf } from "../state/widgetOptions";
import { keptWidgets, sidebarLoaded, sidebarWidgets, topbarWidgets, widgetStates } from "../state/widgets";
import { coverWidgets } from "../state/widgetsCovered";
import { instanceKey } from "../state/widgetsModel";
import { must } from "../testSupport";
import { keptPaletteCommands, runKeptCommand } from "./keptCommands";
import { KeptWidgetsMount } from "./KeptWidgets";

const app = (id: string, name: string, title: string): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", entry: { worker: "w.js" }, views: [{ id: "main", title: name, slots: ["full-page"] }], capabilities: [],
    widgets: [{ id: "w", title, action: "x.read", placements: ["sidebar"], options: [{ id: "list", label: "List", kind: "choice", choices: [{ value: "a", label: "A" }, { value: "b", label: "B" }] }] }],
    actions: [{ id: "x.read", title: "x", sideEffect: "none", handler: "worker" }, { id: "x.done", title: "x", sideEffect: "local", handler: "worker" }] },
}) as unknown as InstalledApp;
const COOK = app("dev.test.cook", "Cookbook", "Shopping list");
const PLAN = app("dev.test.plan", "Plan", "Up next");
const list = { kind: "list", title: "Shopping", glance: { text: "2 to buy" }, items: [{ title: "Leeks", private: true, action: { id: "x.done", label: "Mark done", icon: "check", done: "Marked done", undo: { id: "x.done", input: { undo: true } } } }] };
const AREA = { x: 200, y: 40, w: 1000, h: 700 };
const SIZE = { full: { w: 300, h: 200 }, pill: { w: 120, h: 32 } };

let root: HTMLDivElement, main: HTMLElement, save: ReturnType<typeof vi.fn>, watch: ReturnType<typeof vi.fn>;
const state = (a: InstalledApp, data: unknown) => ({ key: "k", appId: a.id, widget: "w", status: "ok", data: data as WidgetData, updatedAt: Date.now(), refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true }) as WidgetState;
const cards = () => [...root.querySelectorAll<HTMLElement>("[data-kept]")];
const card = (i = 0) => must(cards()[i]);
const grip = (i = 0) => must(card(i).querySelector<HTMLElement>(".kw-move"));
const at = (i = 0) => { const m = /translate\((-?\d+)px, (-?\d+)px\)/.exec(card(i).style.transform); return m && [Number(m[1]), Number(m[2])]; };
const label = (words: string, i = 0) => must(card(i).querySelector<HTMLElement>(`button[aria-label="${words}"]`));
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const press = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); });
const key = (el: Element, type: "keydown" | "keyup", k: string, more: KeyboardEventInit = {}) => { const e = new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...more }); act(() => { el.dispatchEvent(e); }); return e; };
const pointer = (el: Element, type: string, x: number, y: number) => act(() => { el.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }), { pointerId: 1 })); });
const saved = () => (save.mock.calls.at(-1)?.[0] as Record<string, { items: KeptWidget[] }> | undefined)?.["widgets.onScreen"]?.items;
const keep = async (a: InstalledApp, input?: Record<string, unknown>) => { act(() => { keepToggle({ app: a.id, widget: "w", input }); }); await settle(); };

beforeEach(() => {
  const rect = (b: { x: number; y: number; w: number; h: number }) => ({ left: b.x, top: b.y, width: b.w, height: b.h, right: b.x + b.w, bottom: b.y + b.h, x: b.x, y: b.y }) as DOMRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.id === "main") return rect(AREA);
    if (this.classList.contains("island-card")) return rect({ x: 500, y: 40, w: 470, h: 160 });
    return rect({ x: 0, y: 0, w: 0, h: 0 });
  });
  const size = (d: "w" | "h") => function (this: HTMLElement) { return !this.hasAttribute("data-kept") ? 0 : (this.hasAttribute("data-folded") ? SIZE.pill : SIZE.full)[d]; };
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(size("w"));
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(size("h"));
  main = document.createElement("main"); main.id = "main";
  root = document.createElement("div");
  document.body.append(main, root);
  labKeepWidget.value = true; sidebarLoaded.value = true;
  apps.value = [COOK, PLAN];
  const states = { [instanceKey(COOK.id, "w")]: state(COOK, list), [instanceKey(PLAN.id, "w")]: state(PLAN, { kind: "metric", value: 2, caption: "events today" }) };
  widgetStates.value = states;
  save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never) as never;
  watch = vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 }) as never;
  vi.spyOn(api, "widgetRead").mockImplementation(async (a, w) => (states[instanceKey(a, w)] ?? state(COOK, list)) as WidgetState);
  act(() => { render(h(KeptWidgetsMount, {}), root); });
});
afterEach(async () => {
  act(() => { keptWidgets.value = []; toasts.value = []; });
  await settle();
  act(() => { render(null, root); });
  root.remove(); main.remove(); document.querySelector(".island-card")?.remove();
  labKeepWidget.value = false; presenting.value = false; protection.value = null; choiceAsk.value = null;
  sidebarWidgets.value = []; topbarWidgets.value = []; setKeepClear("v", null);
  vi.restoreAllMocks();
});

describe("keeping one", () => {
  it("floats the live card in the bottom right corner, keeps it with what it shows, and asks the host for it", async () => {
    await keep(COOK, { list: "b" });
    expect(card().getAttribute("aria-label")).toBe("Shopping list, kept on screen");
    expect(at()).toEqual([1200 - 12 - 300, 740 - 12 - 200]);
    expect(saved()).toMatchObject([{ app: COOK.id, widget: "w", input: { list: "b" }, size: "m", place: { h: "right", v: "bottom", x: 0, y: 0 } }]);
    expect(watch.mock.calls.at(-1)).toEqual(["kept", [{ app: COOK.id, widget: "w", input: { list: "b" } }]]);
    expect(isKept({ app: COOK.id, widget: "w", input: { list: "b" } })).toBe(true);
    expect(isKept({ app: COOK.id, widget: "w" })).toBe(false);
  });

  it("gives a second one its own corner and refuses a third in words", async () => {
    await keep(COOK); await keep(PLAN); await keep(COOK, { list: "b" });
    expect(cards()).toHaveLength(2);
    expect(at(1)).toEqual([212, 528]);
    expect(toasts.value.at(-1)?.text).toBe("2 widgets are on screen already. Close one of them first.");
  });

  it("is taken off by the same menu row and by its button, which gives the focus to the other card", async () => {
    await keep(COOK); await keep(PLAN);
    label("Close Shopping list").focus();
    press(label("Close Shopping list"));
    await settle();
    expect(cards().map((c) => c.getAttribute("aria-label"))).toEqual(["Up next, kept on screen"]);
    expect(document.activeElement).toBe(grip());
    await keep(PLAN);
    expect(cards()).toHaveLength(0);
    expect(saved()).toEqual([]);
    expect(watch.mock.calls.at(-1)).toEqual(["kept", []]);
  });

  it("runs its buttons in place and says what they did in the card, with Undo", async () => {
    await keep(COOK);
    const invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "done", output: {} } as never);
    press(must(card().querySelector('[data-wact="x.done"]')));
    await settle();
    expect(invoke).toHaveBeenCalledWith({ action: "x.done", input: undefined });
    expect(card().querySelector(".kw-said")?.textContent).toBe("Marked doneUndo");
    expect(toasts.value).toHaveLength(0);
  });
});

describe("moving and folding", () => {
  it("goes with the pointer, snaps to the corner it is let go near, and that click is not a press", async () => {
    await keep(COOK);
    pointer(grip(), "pointerdown", 900, 540);
    pointer(grip(), "pointermove", 902, 541);
    expect(card().hasAttribute("data-drag")).toBe(false);
    pointer(grip(), "pointermove", 900 - 650, 540 - 460);
    expect(card().hasAttribute("data-drag")).toBe(true);
    expect(at()).toEqual([888 - 650, 528 - 460]);
    pointer(grip(), "pointerup", 250, 80);
    await settle();
    expect(at()).toEqual([212, 52]);
    expect(saved()?.[0]?.place).toEqual({ h: "left", v: "top", x: 0, y: 0 });
    expect(document.querySelector(".mini-menu")).toBeNull();
  });

  it("gives up a drag on Escape, and Escape at any other time does nothing to it", async () => {
    await keep(COOK);
    const calls = save.mock.calls.length;
    pointer(grip(), "pointerdown", 900, 540);
    pointer(grip(), "pointermove", 500, 200);
    expect(key(grip(), "keydown", "Escape").defaultPrevented).toBe(true);
    await settle();
    expect(at()).toEqual([888, 528]);
    expect(key(grip(), "keydown", "Escape").defaultPrevented).toBe(false);
    expect(cards()).toHaveLength(1);
    expect(save.mock.calls).toHaveLength(calls);
  });

  it("moves with the arrow keys and is stored once, when the key comes up", async () => {
    await keep(COOK);
    const calls = save.mock.calls.length;
    for (let i = 0; i < 3; i++) expect(key(grip(), "keydown", "ArrowLeft").defaultPrevented).toBe(true);
    expect(at()).toEqual([888 - 72, 528]);
    expect(save.mock.calls).toHaveLength(calls);
    key(grip(), "keyup", "ArrowLeft");
    await settle();
    expect(saved()?.[0]?.place).toEqual({ h: "right", v: "bottom", x: 72, y: 0 });
    expect(at()).toEqual([816, 528]);
    key(grip(), "keydown", "ArrowUp", { shiftKey: true }); key(grip(), "keyup", "ArrowUp");
    await settle();
    expect(at()).toEqual([816, 52]);
  });

  it("folds to a pill with its glance and opens again, and the focus goes with it", async () => {
    await keep(COOK);
    label("Fold Shopping list").focus();
    press(label("Fold Shopping list"));
    await settle();
    expect(grip().textContent).toBe("2 to buy");
    expect(card().textContent).not.toContain("Leeks");
    expect(document.activeElement).toBe(grip());
    expect(saved()?.[0]).toMatchObject({ folded: true });
    expect(at()).toEqual([1200 - 12 - 120, 740 - 12 - 32]);
    press(grip());
    await settle();
    expect(card().textContent).toContain("Leeks");
    expect(document.activeElement).toBe(grip());
    expect(saved()?.[0]?.folded).toBeUndefined();
  });

  it("shows the second as its pill where two cards would take most of the stage, until the person opens it there", async () => {
    await keep(COOK); await keep(PLAN);
    const was = { w: AREA.w, h: AREA.h };
    Object.assign(AREA, { w: 688, h: 428 });
    try {
      act(() => { window.dispatchEvent(new Event("resize")); });
      await settle();
      expect(cards().map((c) => c.hasAttribute("data-folded"))).toEqual([false, true]);
      expect(saved()?.some((w) => w.folded)).toBe(false);
      press(grip(1));
      await settle();
      expect(cards().map((c) => c.hasAttribute("data-folded"))).toEqual([false, false]);
    } finally { Object.assign(AREA, was); }
  });

  it("has the sizes and the corners in its menu, for anyone who cannot drag", async () => {
    await keep(COOK);
    press(label("Shopping list options"));
    const rows = [...document.querySelectorAll<HTMLElement>(".mini-menu button")];
    expect(rows.map((r) => r.textContent)).toEqual(["Open Cookbook", "Choose what it shows…", "Copy as text", "Small", "Medium", "Large", "Bottom right", "Bottom left", "Top right", "Top left"]);
    press(must(rows.find((r) => r.textContent === "Top left")));
    await settle();
    expect(at()).toEqual([212, 52]);
    press(label("Shopping list options"));
    press(must([...document.querySelectorAll<HTMLElement>(".mini-menu button")].find((r) => r.textContent === "Large")));
    await settle();
    expect(card().dataset.size).toBe("l");
  });

  it("changes what it shows for itself alone", async () => {
    sidebarWidgets.value = [{ id: "side", app: COOK.id, widget: "w" }];
    await keep(COOK);
    const w = must(keptWidgets.value[0]);
    expect(placeOf(w)).toBe("screen");
    act(() => { choose("screen", w.id, "list", "b"); });
    expect(keptWidgets.value[0]).toMatchObject({ id: w.id, input: { list: "b" } });
    expect(sidebarWidgets.value[0]?.input).toBeUndefined();
  });
});

describe("what matters more", () => {
  it("steps aside from the island's card and comes back when it closes", async () => {
    keptWidgets.value = [{ id: "a", app: COOK.id, widget: "w", size: "m", place: { h: "left", v: "top", x: 400, y: 0 } }];
    await settle();
    expect(at()).toEqual([612, 52]);
    const island = document.createElement("div"); island.className = "island-card";
    document.body.append(island);
    act(() => { window.dispatchEvent(new Event("resize")); });
    await settle();
    expect(at()).toEqual([612, 212]);
    island.remove();
    act(() => { window.dispatchEvent(new Event("resize")); });
    await settle();
    expect(at()).toEqual([612, 52]);
    expect(save).not.toHaveBeenCalled();
  });

  it("leaves a message box free, and goes away for a view that asks for all of itself", async () => {
    await keep(COOK);
    const box = { left: 200, top: 40, width: 1000, height: 700, scale: 1 };
    const hold = (rects: { x: number; y: number; w: number; h: number }[]) => act(() => { setKeepClear("v", { rects, frame: main, box: () => box, shown: () => true }); });
    hold([{ x: 100, y: 600, w: 800, h: 80 }]);
    await settle();
    expect(at()).toEqual([888, 640 - 12 - 200]);
    hold([{ x: 0, y: 0, w: 1000, h: 700 }]);
    await settle();
    expect(cards()).toHaveLength(0);
    act(() => { setKeepClear("v", null); });
    await settle();
    expect(at()).toEqual([888, 528]);
  });

  it("while Presenting shows no private line and nothing to press, and while Mini is locked is not there", async () => {
    await keep(COOK);
    vi.spyOn(api, "invoke").mockResolvedValue({ status: "done", output: {} } as never);
    press(must(card().querySelector('[data-wact="x.done"]')));
    await settle();
    act(() => { presenting.value = true; });
    expect(card().querySelector(".kw-said")?.textContent).toBe("");
    expect(card().textContent).not.toContain("Leeks");
    expect(card().querySelector("[data-wact]")).toBeNull();
    act(() => { presenting.value = false; protection.value = { state: "locked" } as never; });
    await settle();
    expect(cards()).toHaveLength(0);
    expect(keptWidgets.value).toHaveLength(1);
  });

  it("goes beside a web page Mini cannot draw over, and with no room waits behind it, out of the tab order", async () => {
    const shell = window as unknown as { __MINI__?: unknown; ipc?: unknown };
    shell.__MINI__ = { desktop: true, platform: "windows" }; shell.ipc = { postMessage: () => {} };
    const page = document.createElement("iframe");
    page.setAttribute("data-native", "1");
    let box = { x: 700, y: 40, w: 500, h: 700 };
    page.getBoundingClientRect = () => ({ left: box.x, top: box.y, width: box.w, height: box.h }) as DOMRect;
    main.append(page);
    try {
      await keep(COOK);
      expect(at()).toEqual([700 - 12 - 300, 528]);
      expect(card().hasAttribute("inert")).toBe(false);
      box = { x: 200, y: 40, w: 1000, h: 700 };
      act(() => { window.dispatchEvent(new Event("resize")); });
      await settle();
      expect(card().hasAttribute("data-behind")).toBe(true);
      expect(card().hasAttribute("inert")).toBe(true);
    } finally { delete shell.__MINI__; delete shell.ipc; }
  });

  it("comes back whole with Undo: its place, its size and what it shows", async () => {
    await keep(COOK, { list: "b" });
    key(grip(), "keydown", "ArrowLeft", { shiftKey: true }); key(grip(), "keyup", "ArrowLeft");
    await settle();
    const [before] = keptWidgets.value;
    press(must(card().querySelector('[title="Take it off the screen"]')));
    await settle();
    expect(keptWidgets.value).toEqual([]);
    const said = must(toasts.value.at(-1));
    expect([said.text, said.action]).toEqual([expect.stringMatching(/^Shopping list.* is off the screen\.$/), "Undo"]);
    act(() => said.onAction?.());
    await settle();
    expect(keptWidgets.value).toEqual([before]);
  });

  it("keeps what is typed in its box while it is a pill, and forgets it with the card", async () => {
    const box = state(COOK, { kind: "list", items: [{ title: "Leeks" }], add: { id: "x.done", label: "Add an item", field: "text" } });
    vi.mocked(api.widgetRead).mockResolvedValue(box);
    widgetStates.value = { [instanceKey(COOK.id, "w")]: box };
    await keep(COOK);
    const input = () => must(card().querySelector("input"));
    act(() => { input().value = "two leeks"; input().dispatchEvent(new Event("input", { bubbles: true })); });
    press(label("Fold Shopping list"));
    await settle();
    press(grip());
    await settle();
    expect(input().value).toBe("two leeks");
    press(label("Close Shopping list"));
    await settle();
    await keep(COOK);
    expect(input().value).toBe("");
  });

  it("offers the widgets of the app in front, in its view's menu and in the command bar, in the sidebar or not", async () => {
    expect(keepable(COOK.id).map((x) => x.title)).toEqual(["Shopping list"]);
    layout.value = { ...layout.peek(), items: [{ id: "v1", appId: COOK.id, viewId: "main", slot: "pane", order: 0 } as never] };
    try {
      expect(keptPaletteCommands().map((c) => c.title)).toEqual(["Keep Shopping list on screen"]);
      act(() => { expect(runKeptCommand("keepwidget.keep:front:w")).toBe(true); });
      await settle();
      expect(card().dataset.widget).toBe(`${COOK.id}/w`);
      act(() => { labKeepWidget.value = false; });
      expect(keepable(COOK.id)).toEqual([]);
    } finally { layout.value = { ...layout.peek(), items: [] }; }
  });

  it("is offered in the command bar, and with the lab off is nowhere and waits in the setting", async () => {
    sidebarWidgets.value = [{ id: "side", app: COOK.id, widget: "w" }];
    expect(keptPaletteCommands().map((c) => c.title)).toEqual(["Keep Shopping list on screen"]);
    act(() => { expect(runKeptCommand("keepwidget.keep:side")).toBe(true); });
    await settle();
    expect(card().hasAttribute("inert")).toBe(false);
    expect(keptPaletteCommands().map((c) => c.title)).toEqual(["Take Shopping list off the screen"]);
    act(() => { labKeepWidget.value = false; });
    await settle();
    expect(cards()).toHaveLength(0);
    expect(keptPaletteCommands()).toEqual([]);
    expect(runKeptCommand("keepwidget.keep:side")).toBe(false);
    expect(keptWidgets.value).toHaveLength(1);
  });
});

it("a list pasted into its box is several things, as in the sidebar", async () => {
  const invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: {} } as never);
  const box = state(COOK, { kind: "list", items: [{ title: "Leeks" }], add: { id: "x.done", label: "Add an item", field: "text" } });
  vi.mocked(api.widgetRead).mockResolvedValue(box);
  widgetStates.value = { [instanceKey(COOK.id, "w")]: box };
  await keep(COOK);
  const input = must(card().querySelector("input"));
  const paste = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => "Milk\nBread\nEggs", types: ["text/plain"] } });
  await act(async () => { input.dispatchEvent(paste); });
  await settle();
  await act(async () => { must([...card().querySelectorAll("button")].find((x) => /3/.test(x.textContent ?? ""))).click(); });
  await settle();
  expect(invoke.mock.calls.map(([r]) => (r.input as { text: string }).text)).toEqual(["Milk", "Bread", "Eggs"]);
});

it("shows its name alone while widgets are covered, says what it says once pressed, and is covered again when it is folded", async () => {
  await keep(COOK);
  await settle();
  expect(card().textContent).toContain("Leeks");
  act(() => coverWidgets(true));
  try {
    expect(card().outerHTML).not.toMatch(/Leeks|2 to buy|Mark done/);
    expect(card().textContent).toContain("Shopping list");
    press(label("Show what Shopping list says for now"));
    await settle();
    expect(card().textContent).toContain("Leeks");
    press(label("Fold Shopping list"));
    await settle();
    expect(card().hasAttribute("data-folded")).toBe(true);
    expect(card().outerHTML).not.toMatch(/Leeks|2 to buy/);
  } finally { act(() => coverWidgets(false)); }
});
