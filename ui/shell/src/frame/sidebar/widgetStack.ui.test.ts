// @vitest-environment happy-dom
// "Show one at a time" in the sidebar's widget block: one open card, the one that matters now, with named dots for the others. The
// choice is saved, never changes under the pointer, the focus or typed words, and a flip by hand holds.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp, WidgetData, WidgetState } from "@mini/types";
import { api } from "../../api/client";
import { presenting } from "../../state/audience";
import { apps } from "../../state/store";
import { STACK_CHANGE_MS, STACK_HOLD_MS, STACK_START } from "../../state/widgetNow";
import { loadSidebarWidgets, sidebarLoaded, sidebarStack, sidebarWidgets, widgetNow, widgetStates } from "../../state/widgets";
import { instanceKey } from "../../state/widgetsModel";
import { must } from "../../testSupport";
import { SidebarWidgets } from "./Widgets";
import { stackAt } from "./WidgetStack";

const app = (id: string, name: string, widget: string, title: string): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", entry: { worker: "w.js" }, views: [{ id: "main", title: name, slots: ["full-page"] }], capabilities: [],
    widgets: [{ id: widget, title, action: "x.read", placements: ["sidebar"] }], actions: [{ id: "x.read", title: "x", sideEffect: "none", handler: "worker" }] },
}) as unknown as InstalledApp;
const NOTES = app("dev.test.notes", "Notes", "todos", "To-dos");
const FOCUS = app("dev.test.focus", "Focus", "timer", "Focus timer");
const PLAN = app("dev.test.plan", "Plan", "next", "Up next");
const T0 = 1_800_000_000_000;
const todos = { kind: "list", title: "To-dos", items: [{ title: "Water plants" }], add: { id: "x.read", label: "Add a to-do", field: "t" } };
const timer = { kind: "progress", title: "Focus", progress: { value: 13, max: 25, label: "12 min left" }, subtitle: "12 min left" };
const idle = { kind: "empty", title: "Focus", empty: { text: "No focus block is running." } };
const next = () => ({ kind: "timeline", title: "Up next", items: [{ title: "Design review", time: Date.now() + 8 * 60_000 }] });

let root: HTMLDivElement;
let save: ReturnType<typeof vi.fn>;
const put = (a: InstalledApp, data: unknown) => {
  const key = instanceKey(a.id, must(a.manifest.widgets)[0]?.id ?? "");
  widgetStates.value = { ...widgetStates.value, [key]: { key, appId: a.id, widget: "", status: "ok", data: data as WidgetData, updatedAt: Date.now(), refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true } as WidgetState };
};
const tick = (ms: number) => act(() => { vi.setSystemTime(Date.now() + ms); widgetNow.value = Date.now(); });
const front = () => must(root.querySelector(".sw-stack .sw")).getAttribute("aria-label");
const dots = () => [...root.querySelectorAll<HTMLButtonElement>("[role=tab]")];
const mount = () => act(() => { render(h(SidebarWidgets, {}), root); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  root = document.createElement("div");
  document.body.appendChild(root);
  apps.value = [NOTES, FOCUS, PLAN];
  sidebarWidgets.value = [{ id: "a", app: NOTES.id, widget: "todos" }, { id: "b", app: FOCUS.id, widget: "timer" }, { id: "c", app: PLAN.id, widget: "next" }];
  widgetStates.value = {};
  sidebarStack.value = true; sidebarLoaded.value = true;
  stackAt.value = STACK_START;
  widgetNow.value = T0;
  put(NOTES, todos); put(FOCUS, idle); put(PLAN, { kind: "empty", empty: { text: "Nothing coming up." } });
  vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 });
  vi.spyOn(api, "widgetRead").mockImplementation(async (a, w) => widgetStates.peek()[instanceKey(a, w)] as WidgetState);
  save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never) as never;
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); sidebarStack.value = false; presenting.value = false; vi.useRealTimers(); vi.restoreAllMocks(); });

describe("one widget at a time", () => {
  it("is off until chosen in a card's menu, saves the choice, and the menu of the one card turns it off", async () => {
    sidebarStack.value = false;
    mount();
    expect(root.querySelectorAll(".sw")).toHaveLength(3);
    const pick = async () => {
      await act(async () => { must(root.querySelector<HTMLButtonElement>(".sw-more")).click(); });
      await act(async () => { must([...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((x) => x.textContent?.includes("Show one at a time"))).click(); });
    };
    await pick();
    expect(save).toHaveBeenLastCalledWith({ "sidebar.widgetsOneAtATime": true });
    expect(root.querySelectorAll(".sw")).toHaveLength(1);
    await pick();
    expect(save).toHaveBeenLastCalledWith({ "sidebar.widgetsOneAtATime": false });
    expect(root.querySelectorAll(".sw")).toHaveLength(3);
  });

  it("does not offer it for a single widget", async () => {
    sidebarStack.value = false;
    sidebarWidgets.value = sidebarWidgets.value.slice(0, 1);
    mount();
    await act(async () => { must(root.querySelector<HTMLButtonElement>(".sw-more")).click(); });
    expect(document.body.textContent).not.toContain("Show one at a time");
  });

  it("reads the choice back from the settings", async () => {
    sidebarStack.value = false;
    const read = vi.spyOn(api, "coreSettings").mockResolvedValue({ "sidebar.widgetsOneAtATime": true } as never);
    await loadSidebarWidgets();
    expect(sidebarStack.value).toBe(true);
    read.mockResolvedValue({ sidebar: { widgetsOneAtATime: "yes" } } as never);
    await loadSidebarWidgets();
    expect(sidebarStack.value).toBe(false);
  });

  it("shows the first card open with its rows, then the one that matters, and says why", () => {
    mount();
    expect(front()).toBe("To-dos");
    expect(root.textContent).toContain("Water plants");
    act(() => { put(PLAN, next()); });
    expect(front()).toBe("To-dos"); // it changed a moment ago
    tick(STACK_CHANGE_MS);
    expect(front()).toBe("Up next");
    expect(must(root.querySelector(".sw-title-one")).textContent).toContain("Starts in 7 min");
    act(() => { put(FOCUS, timer); });
    tick(STACK_CHANGE_MS);
    expect(front()).toBe("Focus timer");
  });

  it("never changes under the pointer, the focus or typed words", async () => {
    mount();
    act(() => { put(FOCUS, timer); });
    const stack = must(root.querySelector(".sw-stack"));
    act(() => { stack.dispatchEvent(new Event("pointerenter")); });
    tick(STACK_CHANGE_MS);
    expect(front()).toBe("To-dos");
    act(() => { stack.dispatchEvent(new Event("pointerleave")); });
    expect(front()).toBe("To-dos"); // not at once: at the next quiet tick
    const box = must(root.querySelector<HTMLInputElement>("input"));
    box.focus();
    tick(STACK_CHANGE_MS);
    expect(front()).toBe("To-dos");
    await act(async () => { box.value = "Buy milk"; box.dispatchEvent(new Event("input", { bubbles: true })); box.blur(); });
    tick(STACK_CHANGE_MS);
    expect(front()).toBe("To-dos");
    await act(async () => { box.value = ""; box.dispatchEvent(new Event("input", { bubbles: true })); });
    tick(STACK_CHANGE_MS);
    expect(front()).toBe("Focus timer");
  });

  it("flips with the dots, the arrows and the keyboard, and holds the card for a while", () => {
    put(FOCUS, timer);
    mount();
    expect(front()).toBe("Focus timer");
    expect(dots().map((d) => d.getAttribute("aria-label"))).toEqual(["To-dos", "Focus timer", "Up next"]);
    act(() => { must(root.querySelector<HTMLButtonElement>("[aria-label='Next widget']")).click(); });
    expect(front()).toBe("Up next");
    act(() => { must(dots()[0]).click(); });
    expect(front()).toBe("To-dos");
    const key = (k: string) => act(() => { must(root.querySelector("[role=tab][aria-selected=true]")).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    key("ArrowLeft");
    expect(front()).toBe("Up next");
    expect(document.activeElement).toBe(dots()[2]);
    key("Home");
    expect(front()).toBe("To-dos");
    expect(dots().map((d) => d.tabIndex)).toEqual([0, -1, -1]);
    act(() => { (document.activeElement as HTMLElement).blur(); });
    tick(STACK_HOLD_MS - 1000);
    expect(front()).toBe("To-dos");
    put(FOCUS, timer);
    tick(1000);
    expect(front()).toBe("Focus timer");
  });

  it("chooses nothing by what is private while presenting", () => {
    put(NOTES, { ...todos, items: [{ title: "Water plants", private: true }] });
    put(FOCUS, { ...timer, private: true });
    presenting.value = true;
    mount();
    expect(front()).toBe("To-dos");
    expect(root.textContent).not.toContain("Water plants");
  });
});

it("a right press on a widget opens the options its ⋯ has, and in its own box the words keep the engine's menu", () => {
  sidebarStack.value = false;
  mount();
  const card = must(root.querySelector<HTMLElement>(".sw"), "a widget");
  const right = (el: Element) => { const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }); act(() => { el.dispatchEvent(ev); }); return ev; };
  const field = document.createElement("input"); card.append(field);
  expect(right(field).defaultPrevented).toBe(false);
  expect(document.querySelector("[role=menu]")).toBeNull();
  right(must(card.querySelector(".sw-title"), "its heading"));
  expect(document.querySelector("[role=menu]")?.getAttribute("aria-label")).toBe("To-dos options");
});
