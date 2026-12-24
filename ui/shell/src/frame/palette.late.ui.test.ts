// @vitest-environment happy-dom
// The parts of the launcher that are read after it (palette/late.ts): a press that comes before them leaves the list and the
// keyboard where they are, and what was picked opens as soon as they are here.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen } from "../state/store";
import { Palette } from "./Palette";
import { lateParts } from "./palette/late";
import { must } from "../testSupport";

const ACTIONS = [{ id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "Create a note", sideEffect: "local", input: { type: "object", properties: { text: { type: "string" } } } },
  { id: "schedule.event.create.v1", appId: "dev.mini.schedule", appName: "Schedule", title: "Add an event", sideEffect: "local", input: { type: "object", properties: {} } }];
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "", invoke: async () => ({ status: "ok", invocation: "i", output: {} }) } };
});
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } });
let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const parts = lateParts.value;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.schedule", "Schedule")] as never;
  root = document.createElement("div"); document.body.appendChild(root); paletteOpen.value = true; lateParts.value = null;
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; layout.value = { mode: 1, items: [] }; lateParts.value = parts; vi.unstubAllGlobals(); });

it("keeps the list and the keyboard until a picked place can be drawn, then opens it once", async () => {
  act(() => render(h(Palette, {}), root));
  await flush();
  field().value = "lunch with Sam tomorrow 1pm";
  await act(async () => { field().dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
  const tab = () => act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
  await tab(); await tab();
  expect(root.querySelector("[data-place]")).toBeNull();
  expect(must(root.querySelector<HTMLElement>(".pal-root")).hidden).toBe(false);
  expect(root.querySelectorAll('[role="option"]').length).toBeGreaterThan(0);
  expect(document.activeElement).toBe(field());
  await act(async () => { lateParts.value = parts; });
  await flush();
  expect(root.querySelectorAll('[data-place="form"]')).toHaveLength(1);
  expect(must(root.querySelector<HTMLElement>(".pal-root")).hidden).toBe(true);
  expect(must(root.querySelector('[data-place="form"]')).contains(document.activeElement)).toBe(true);
});
