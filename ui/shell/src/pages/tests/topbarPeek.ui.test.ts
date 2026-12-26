// @vitest-environment happy-dom
// The card a top-bar chip opens (frame/TopbarPeek.tsx): the widget with its rows, buttons and box, done in place; closed with Escape or
// a press outside with focus back on the chip; nothing to press while Presenting, and gone for good with the chip when Mini locks.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp, WidgetData, WidgetState } from "@mini/types";
import { api, bootstrap } from "../../api/client";
import { peekFooter, peekWords } from "../../frame/TopbarPeek";
import { TopbarWidgets } from "../../frame/TopbarWidgets";
import { orgAudience, presenting } from "../../state/audience";
import { protection } from "../../state/lock";
import * as store from "../../state/store";
import { topbarWidgets, widgetStates } from "../../state/widgets";
import { instanceKey } from "../../state/widgetsModel";
import { must } from "../../testSupport";

vi.mock("../../frame/voice/IslandHost", () => ({ IslandHost: () => null }));

const APP = "dev.test.board";
const BOARD = {
  id: APP, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id: APP, name: "Board", version: "1.0.0", views: [{ id: "main", title: "Board", slots: ["full-page"] }], capabilities: [],
    actions: ["b.done.v1", "b.open.v1", "b.add.v1", "b.plan.v1"].map((id) => ({ id })), widgets: [{ id: "w", title: "My tasks", action: "b.w", placements: ["topbar"] }] },
} as unknown as InstalledApp;
const list: WidgetData = {
  kind: "list", subtitle: "2 open", glance: { text: "2 open", icon: "check" },
  items: [
    { id: "a", title: "Pay the rent", open: { app: APP, view: "main", params: { task: "a" } }, action: { id: "b.done.v1", label: "Done", icon: "check", input: { id: "a" }, done: "Marked done", undo: { id: "b.open.v1", input: { id: "a" } } } },
    { id: "b", title: "Call Priya" },
  ],
  actions: [{ id: "b.plan.v1", label: "Plan my day" }],
  add: { id: "b.add.v1", label: "Add a task", field: "title", done: "Task added" },
  footer: { text: "4 more", open: { app: APP, view: "main" } },
};
const st = (o: Partial<WidgetState> = {}): WidgetState => ({ key: "k", appId: APP, widget: "w", status: "ok", data: list, updatedAt: Date.now(), refreshSec: 30, effectiveRefreshSec: 30, throttled: false, visible: true, ...o });

let root: HTMLDivElement;
let invoke: ReturnType<typeof vi.fn>;
let openView: ReturnType<typeof vi.fn>;
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const chip = () => root.querySelector<HTMLButtonElement>("button[data-tbwg]");
const card = () => document.querySelector<HTMLElement>("[data-testid=topbar-peek]");
const within = () => must(card(), "the card");
const button = (label: string) => [...within().querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const tap = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await settle(); };
const mount = async (state = st()) => {
  widgetStates.value = { [instanceKey(APP, "w")]: state };
  vi.mocked(api.widgetRead).mockImplementation((async () => state) as never);
  await act(async () => { render(h(TopbarWidgets, { visible: true }), root); });
  await settle();
};
const openCard = async (state?: WidgetState) => { await mount(state); must(chip()).focus(); await tap(chip()); };

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  root = document.createElement("div"); document.body.append(root);
  store.apps.value = [BOARD];
  topbarWidgets.value = [{ id: "t1", app: APP, widget: "w" }];
  invoke = vi.fn(async () => ({ status: "ok", output: {} }));
  vi.spyOn(api, "invoke").mockImplementation(invoke as never);
  vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 });
  vi.spyOn(api, "widgetRead").mockResolvedValue(st());
  openView = vi.fn();
  vi.spyOn(store, "openView").mockImplementation(openView as never);
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove();
  topbarWidgets.value = []; widgetStates.value = {}; store.apps.value = []; store.toasts.value = []; protection.value = null; presenting.value = false; orgAudience.value = {};
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("the card of a top-bar chip", () => {
  it("shows the widget where the person is, read afresh, and opens the app only from its button", async () => {
    await openCard();
    expect(chip()?.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector("[role=dialog]")?.getAttribute("aria-label")).toBe("My tasks");
    expect(within().textContent).toContain("Pay the rent");
    expect(within().textContent).toContain("4 more");
    expect(api.widgetRead).toHaveBeenLastCalledWith(APP, "w", undefined, true);
    expect(openView).not.toHaveBeenCalled();
    await tap(button("Open Board"));
    expect(openView).toHaveBeenCalledExactlyOnceWith({ appId: APP, viewId: undefined, params: undefined });
    expect(card()).toBeNull();
  });

  it("finishes a row in place, says so in the card and takes it back", async () => {
    await openCard();
    await tap(within().querySelector<HTMLElement>("button.wv-tick"));
    expect(invoke).toHaveBeenLastCalledWith({ action: "b.done.v1", input: { id: "a" } });
    expect(within().querySelector(".tb-peek-f [role=status]")?.textContent).toBe("Marked done");
    expect(store.toasts.value).toEqual([]);
    await tap(button("Undo"));
    expect(invoke).toHaveBeenLastCalledWith({ action: "b.open.v1", input: { id: "a" } });
    expect(button("Undo")).toBeUndefined();
    expect(card()).not.toBeNull();
  });

  it("leaves the Undo in a notice when the card is closed right after", async () => {
    await openCard();
    await tap(within().querySelector<HTMLElement>("button.wv-tick"));
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settle();
    expect(store.toasts.value.map((t) => [t.text, t.action])).toEqual([["Marked done", "Undo"]]);
    await act(async () => { store.toasts.value[0]?.onAction?.(); });
    expect(invoke).toHaveBeenLastCalledWith({ action: "b.open.v1", input: { id: "a" } });
  });

  it("takes a typed line, with the keyboard on it from the start", async () => {
    await openCard();
    const box = must(within().querySelector<HTMLInputElement>(".wv-add input"));
    expect(document.activeElement).toBe(box);
    await act(async () => { box.value = "Buy milk"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { within().querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await settle();
    expect(invoke).toHaveBeenLastCalledWith({ action: "b.add.v1", input: { title: "Buy milk" } });
    expect(within().querySelector(".tb-peek-f [role=status]")?.textContent).toBe("Task added");
  });

  it("closes with Escape and with a press outside, and gives focus back to the chip", async () => {
    await openCard();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settle();
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(chip());
    expect(chip()?.getAttribute("aria-expanded")).toBe("false");
    await tap(chip());
    expect(card()).not.toBeNull();
    await act(async () => { document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 400, clientY: 400 })); });
    await settle();
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(chip());
  });

  it("shows what the sidebar would while Presenting, with nothing of the widget to press", async () => {
    await openCard();
    await act(async () => { presenting.value = true; });
    expect(within().textContent).not.toContain("Pay the rent");
    expect(within().textContent).toContain("hidden while presenting");
    expect([...within().querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Open Board"]);
    expect(within().querySelector("form")).toBeNull();
  });

  it("goes with its chip when Mini locks and does not come back by itself", async () => {
    await openCard();
    await act(async () => { protection.value = { state: "locked", reason: "user_locked", canUseRecovery: true } as never; });
    await settle();
    expect(card()).toBeNull();
    await act(async () => { protection.value = null; });
    await settle();
    expect(chip()).not.toBeNull();
    expect(card()).toBeNull();
  });

  it("says why a widget is not fresh, with the button that puts it right, and does not ask a failing one by itself", async () => {
    await openCard(st({ status: "error", error: "Board is offline." }));
    expect(within().textContent).toContain("Could not refresh: Board is offline.");
    expect(vi.mocked(api.widgetRead).mock.calls.filter((c) => c[3] === true)).toEqual([]);
    await tap(button("Retry"));
    expect(vi.mocked(api.widgetRead).mock.calls.filter((c) => c[3] === true)).toHaveLength(1);
  });
});

it("a footer that goes where the card's own button goes is only its words, and nothing when it says the same", () => {
  const here = { app: APP, name: "Board" };
  expect(peekFooter({ text: "4 more", open: { app: APP, view: "main" } }, here)).toEqual({ beside: "4 more" });
  expect(peekFooter({ text: "Open Board", open: { app: APP } }, here)).toEqual({});
  expect(peekFooter({ text: "2 of 3 open" }, here)).toEqual({ beside: "2 of 3 open" });
  for (const open of [{ app: "core", view: "activity" }, { app: APP, view: "reports" }, { app: APP, params: { tab: 1 } }]) expect(peekFooter({ text: "More", open }, here)).toEqual({ footer: { text: "More", open } });
  expect(peekFooter(undefined, here)).toEqual({ footer: undefined });
});

describe("the words beside the title", () => {
  it("say a list's figure with the words that end it, and leave a sentence or a value alone", () => {
    const d = (o: Partial<WidgetData>) => peekWords({ kind: "list", items: [{ title: "a" }, { title: "b" }], ...o } as WidgetData);
    expect(d({ value: 8, subtitle: "open, 2 overdue" })).toBe("8 open, 2 overdue");
    expect(d({ subtitle: "due or soon" })).toBe("2 due or soon");
    expect(d({ value: 14, unit: "shapes" })).toBe("14 shapes");
    expect(d({ subtitle: "2 open" })).toBe("2 open");
    expect(d({ kind: "chart", value: 73, unit: "%", subtitle: "Running smoothly" })).toBe("Running smoothly");
    expect(d({})).toBe("");
    expect(peekWords(undefined)).toBe("");
  });
});
