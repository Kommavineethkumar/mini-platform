// @vitest-environment happy-dom
// A recipe by typing it in the launcher, with its details: Recipes is asked as the person types, Return does what the row says for
// the words as they are, and what it did is said in one line with its Undo.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apps, layout, paletteOpen, toasts } from "../state/store";
import { usageInfo } from "../state/usage";
import { must } from "../testSupport";

const RECIPES = "dev.mini.recipes", SEARCH = "recipes.launcher.search.v1";
const A = (id: string, sideEffect = "none") => ({ id, appId: RECIPES, appName: "Recipes", title: id, sideEffect, input: { type: "object", properties: {} } });
const ACTIONS = [A(SEARCH), A("recipes.run.v1", "local"), A("recipes.run.undo.v1", "local"), A("recipes.run.undo.delete.v1", "destructive")];
let undo = "recipes.run.undo.v1";
const answer = (query: string) => {
  const text = /^log (.+)$/.exec(query)?.[1];
  const run = { do: "run", title: "Run recipe", action: "recipes.run.v1", input: { id: "daily-log", inputs: { text } } }, open = { do: "open", title: "Open the form", view: "main", params: { recipeId: "daily-log", inputs: { text } } };
  return { screen: "list", search: "app", items: text ? [{ id: "say:daily-log", title: `Add “${text}” to today’s log`, subtitle: "Runs now", keywords: [query], actions: text.includes(" ") ? [run, open] : [open] }] : [] };
};
const invoke = vi.fn(async (r: { action: string; input?: { query?: string } }) => ({ status: "ok", invocation: "i", output: r.action === SEARCH ? answer(r.input?.query ?? "") : r.action === "recipes.run.v1" ? { message: "“Add to today’s log” is done. See “Daily log”.", undo: { action: undo, input: { runId: "r1", recipeId: "daily-log" }, title: "Undo it" } } : { message: "Undone." } }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), invoke: (r: { action: string }) => invoke(r), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({ recorded: true }), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
const { Palette } = await import("./Palette");

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
const type = (text: string) => act(async () => { const el = field(); el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
const press = (key: string) => act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const selected = () => root.querySelector('[role="option"][aria-selected="true"]')?.textContent ?? "";
const Shell = () => (paletteOpen.value ? h(Palette, {}) : null);
const open = async () => { paletteOpen.value = true; act(() => render(h(Shell, {}), root)); await flush(); };
const ran = (id: string) => invoke.mock.calls.map(([r]) => r).filter((r) => r.action === id);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  undo = "recipes.run.undo.v1";
  localStorage.clear(); usageInfo.value = null; layout.value = { mode: 1, items: [] };
  apps.value = [{ id: RECIPES, enabled: true, firstParty: true, scope: { kind: "local" }, manifest: { name: "Recipes", capabilities: [], entry: { ui: "index.html" }, actions: ACTIONS, launcher: { search: { action: SEARCH, title: "Recipes" } }, views: [{ id: "main", title: "Recipes", slots: ["pane"] }] } }] as never;
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; toasts.value = []; apps.value = []; vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("a recipe typed in the launcher", () => {
  it("leads once Recipes answers, runs with the words, and says where they are with an Undo", async () => {
    await open(); await type("log call Ravi"); await flush(260);
    expect(selected()).toContain("Add “call Ravi” to today’s log");
    await press("Enter"); await flush(20);
    expect(paletteOpen.value).toBe(false);
    expect(ran("recipes.run.v1").map((r) => r.input)).toEqual([{ id: "daily-log", inputs: { text: "call Ravi" } }]);
    const t = must(toasts.value.at(-1));
    expect([t.text, t.action]).toEqual(["“Add to today’s log” is done. See “Daily log”.", "Undo"]);
    await act(async () => { t.onAction?.(); }); await flush(20);
    expect(ran("recipes.run.undo.v1").map((r) => r.input)).toEqual([{ runId: "r1", recipeId: "daily-log" }]);
  });

  it("never runs what was typed before", async () => {
    await open(); await type("log call Ravi"); await flush(260);
    await type("log call Rav");
    expect(root.textContent).not.toContain("Add “call Ravi”");
    await press("Enter"); await flush(20);
    expect(ran("recipes.run.v1")).toEqual([]);
  });

  it("opens the form with the words when the row says so", async () => {
    await open(); await type("log dentist"); await flush(260);
    await press("Enter"); await flush(20);
    expect(ran("recipes.run.v1")).toEqual([]);
    expect(layout.value.items.at(-1)).toMatchObject({ appId: RECIPES, params: { recipeId: "daily-log", inputs: { text: "dentist" } } });
  });

  it("an undo that deletes asks first", async () => {
    undo = "recipes.run.undo.delete.v1";
    await open(); await type("log call Ravi"); await flush(260); await press("Enter"); await flush(20);
    await act(async () => { must(toasts.value.at(-1)).onAction?.(); }); await flush(60);
    expect(ran("recipes.run.undo.delete.v1")).toEqual([]);
    expect(paletteOpen.value).toBe(true);
  });
});
