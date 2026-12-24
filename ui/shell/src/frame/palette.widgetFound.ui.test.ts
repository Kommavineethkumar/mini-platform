// @vitest-environment happy-dom
// Everyday words in the command bar show the widget they ask for though it was put nowhere (palette/WidgetFound.tsx): live, after a
// rest, with its button to add it, and the results as they were.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const { invoke, read, watch, answer } = vi.hoisted(() => {
  const answer = { data: {} as object | null, status: "ok" };
  return {
    answer, invoke: vi.fn(async () => ({ status: "ok", output: {} })), watch: vi.fn(async () => ({ watching: 1 })),
    read: vi.fn(async (app: string, widget: string) => ({ key: "k", appId: app, widget, updatedAt: Date.now(), refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true, ...answer })),
  };
});
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), putCoreSettings: async () => ({}), iconUrl: () => "", invoke, widgetRead: read, widgetWatch: watch } };
});

import { apps, layout, paletteOpen } from "../state/store";
import { sidebarWidgets, topbarWidgets, widgetStates } from "../state/widgets";
import { must } from "../testSupport";
import { Palette } from "./Palette";

const APP = "dev.mini.habits";
let root: HTMLElement;
const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const card = () => root.querySelector<HTMLElement>(".pal-found-w");
const type = async (q: string, ms = 30) => { const f = must(root.querySelector<HTMLInputElement>('[role="combobox"]')); act(() => { f.value = q; f.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(ms); };
const rows = () => [...root.querySelectorAll('[role="option"] .a')].map((x) => x.textContent);
beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  Object.assign(answer, { status: "ok", data: { kind: "list", items: [{ id: "w", title: "Drink a glass", action: { id: "habits.done.v1", label: "Mark done", icon: "check", input: { id: "w" } } }] } });
  apps.value = [{ id: APP, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { id: APP, name: "Habits", views: [{ id: "main", title: "Main" }], capabilities: [], actions: [{ id: "habits.done.v1", title: "Done", sideEffect: "local", handler: "worker" }], widgets: [{ id: "today", title: "Habits today", placements: ["sidebar", "dashboard"] }], launcher: { commands: [{ id: "glass", title: "Log a glass of water", mode: "run", action: "habits.done.v1" }] } } }] as never;
  layout.value = { mode: 1, items: [] }; widgetStates.value = {}; topbarWidgets.value = []; sidebarWidgets.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
  paletteOpen.value = true;
  act(() => render(h(Palette, {}), root));
  await settle();
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; sidebarWidgets.value = []; widgetStates.value = {}; vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("shows the widget for a plain word once the typing rests, does a tick there, and adds it to the sidebar", async () => {
  await type("water");
  const before = rows();
  expect(before[0]).toBe("Log a glass of water");
  expect(card()).toBeNull();
  expect(watch).not.toHaveBeenCalled();
  await settle(400);
  expect(watch).toHaveBeenCalledWith("palette", [{ app: APP, widget: "today", input: undefined }]);
  expect(card()?.querySelector("h3")?.textContent).toBe("Habits today");
  expect(card()?.textContent).toContain("Drink a glass");
  expect(rows()).toEqual(before);
  await act(async () => { must(card()?.querySelector<HTMLElement>("[data-wact]")).click(); });
  expect(invoke).toHaveBeenCalledWith(expect.objectContaining({ action: "habits.done.v1", input: { id: "w" } }));
  const add = () => [...must(card()).querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Add to sidebar");
  await act(async () => { must(add()).click(); });
  await settle();
  expect(sidebarWidgets.value).toMatchObject([{ app: APP, widget: "today" }]);
  expect(paletteOpen.value).toBe(true);
  if (card()) expect(add()).toBeUndefined();
});

it("reads no widget for one or two letters, half a word or words typed over at once", async () => {
  for (const q of ["w", "wa", "wat"]) await type(q, 300);
  await type("water", 20);
  await type("water p", 300);
  expect(watch.mock.calls.filter(([, list]: unknown[]) => (list as unknown[]).length)).toEqual([]);
  expect(read).not.toHaveBeenCalled();
});

it("stays away when the widget has nothing, waits for a choice, or could not be read", async () => {
  for (const a of [{ status: "error", data: null }, { status: "ok", data: { kind: "list", chosen: { ask: "habit" } } }]) {
    Object.assign(answer, a); widgetStates.value = {};
    await type("", 30); await type("water", 400);
    expect(card()).toBeNull();
  }
  expect(read).toHaveBeenCalledTimes(2);
});
