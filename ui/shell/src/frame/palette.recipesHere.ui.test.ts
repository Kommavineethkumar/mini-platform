// @vitest-environment happy-dom
// Recipes' lab "Recipes for the app you're in" in the launcher: one row for the app it is open over, out of the way of what
// Return does, that asks Recipes only when it is pressed. With the switch off there is no row.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { PaletteItem } from "../state/rank";
import { apps, eventTaps, focused, focusedId, layout, paletteOpen, paletteSeed, toasts } from "../state/store";
import { labBar } from "../state/labs";
import { launcherSettings } from "../state/launcherSettings";
import { NO_LAUNCHER_SETTINGS } from "@mini/types/launcherSettings";
import { must } from "../testSupport";
import { Palette } from "./Palette";
import { OWN_GROUP_KEY } from "./palette/bar";
import { PINNED_GROUP_KEY } from "./palette/pins";
import { RECIPES_HERE_GROUP_KEY, RECIPES_HERE_ID, namesRecipes, placeRecipesHere, recipesHereRow, resetRecipesHereForTest } from "./palette/recipesHere";

const RECIPES = "dev.mini.recipes", SCREEN = "recipes.launcher.recipes.v1";
const A = (id: string, appId: string, appName: string, title: string, sideEffect = "none") => ({ id, appId, appName, title, sideEffect, input: { type: "object", properties: {} } });
const ACTIONS = [A(SCREEN, RECIPES, "Recipes", "Search recipes in the command bar"), A("browser.read.v1", "dev.mini.browser", "Browser", "Read the page")];
const calls: { action: string; input: unknown }[] = [];
let settings: Record<string, unknown> = {};
const read = vi.fn(async (_id: string) => settings);
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, settings: (id: string) => read(id), coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    invoke: async (r: { action: string; input: unknown }) => {
      calls.push({ action: r.action, input: r.input });
      return { status: "ok", invocation: "i", output: { screen: "list", items: [{ id: "summarise-page", title: "Summarise this page", actions: [{ do: "open", title: "Open recipe", view: "main", params: { recipeId: "summarise-page" } }] }] } };
    } } };
});

const app = (id: string, name: string, manifest: object = {}) => ({ id, enabled: true, scope: { kind: "local" }, version: "1.0.0", manifest: { id, name, category: "other", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions: [], ...manifest } });
const APPS = [app("dev.mini.browser", "Browser"), app("dev.mini.vault", "Vault"), app(RECIPES, "Recipes", { actions: [{ id: SCREEN, title: "Search recipes in the command bar", sideEffect: "none" }] })];
let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const options = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
const title = (el: Element | null | undefined) => el?.querySelector(".a")?.textContent ?? "";
const titles = () => options().map(title);
const selected = () => title(root.querySelector('[role="option"][aria-selected="true"]'));
const row = () => options().find((o) => title(o).startsWith("Recipes for "));
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
const type = async (v: string) => { const el = field(); el.value = v; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const key = async (k: string) => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await flush(); };
const show = async (over: string, props: { standalone?: boolean } = {}) => { focusedId.value = over; paletteOpen.value = true; act(() => render(h(Palette, props), root)); await flush(20); };
const close = () => act(() => { render(null, root); paletteOpen.value = false; });
const turn = (on: boolean) => act(async () => { for (const tap of [...eventTaps]) tap({ type: "app.settings", appId: RECIPES, settings: { labsRecipesHere: on } } as never); });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); calls.length = 0; read.mockClear(); toasts.value = []; settings = { labsRecipesHere: true };
  launcherSettings.value = NO_LAUNCHER_SETTINGS; labBar.value = false;
  apps.value = APPS as never;
  layout.value = { mode: 2, items: APPS.map((a) => ({ id: a.manifest.name.toLowerCase(), appId: a.id, viewId: "main", slot: "pane" as const })) };
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { close(); root.remove(); resetRecipesHereForTest(); paletteSeed.value = ""; apps.value = []; layout.value = { mode: 1, items: [] }; labBar.value = false; vi.unstubAllGlobals(); });

describe("with the switch off", () => {
  it("lists what it did before, and asks Recipes nothing", async () => {
    settings = {};
    await show("browser");
    expect(row()).toBeUndefined();
    await type("recipes for");
    expect(row()).toBeUndefined();
    expect(calls).toEqual([]);
    expect(read.mock.calls).toEqual([[RECIPES]]);
    // The switch is read once, not each time the launcher opens.
    close(); await show("browser");
    expect(read).toHaveBeenCalledTimes(1);
  });
  it("tries a read that failed again the next time it opens, and not before", async () => {
    read.mockRejectedValueOnce(new Error("away"));
    await show("browser");
    await type("rec"); await type("");
    expect(read).toHaveBeenCalledTimes(1);
    expect(row()).toBeUndefined();
    close(); await show("browser");
    expect(read).toHaveBeenCalledTimes(2);
    expect(row()).toBeDefined();
    close(); await show("browser");
    expect(read).toHaveBeenCalledTimes(2);
  });
  it("reads no switch when Recipes is not here", async () => {
    apps.value = APPS.filter((a) => a.id !== RECIPES) as never;
    await show("browser");
    expect(read).not.toHaveBeenCalled();
    expect(row()).toBeUndefined();
  });
});

describe("with the switch on", () => {
  it("offers one row for the app in front, and Return still does what it did", async () => {
    settings = {};
    await show("browser");
    const before = titles(), first = selected();
    close(); resetRecipesHereForTest(); settings = { labsRecipesHere: true };
    await show("browser");
    expect(title(row())).toBe("Recipes for Browser");
    expect(must(row()).textContent).toContain("Yours and ready-made ones that use Browser");
    expect(selected()).toBe(first);
    expect(titles().filter((t) => t !== "Recipes for Browser")).toEqual(before);
    expect(root.querySelector(`[data-group="${RECIPES_HERE_GROUP_KEY}"]`)?.getAttribute("aria-label")).toBe("In Browser");
  });

  it("leaves the typed list as it was unless the words name recipes, so Return does what it did", async () => {
    const list = async (q: string) => { await type(q); return titles(); };
    const words = ["b", "browser", "r", "run", "for", "read", "yours"];
    settings = {};
    await show("browser");
    const before: string[][] = [];
    for (const w of words) before.push(await list(w));
    close(); resetRecipesHereForTest(); settings = { labsRecipesHere: true };
    await show("browser");
    for (const [i, w] of words.entries()) expect(await list(w), w).toEqual(before[i]);
    for (const w of ["recipe", "recipes for browser", "workflow"]) { await type(w); expect(row(), w).toBeDefined(); }
  });

  it("follows the app in front while the launcher is open", async () => {
    await show("browser");
    await act(async () => { focusedId.value = "recipes"; }); await flush();
    expect(row()).toBeUndefined();
    await act(async () => { focusedId.value = "browser"; }); await flush();
    expect(title(row())).toBe("Recipes for Browser");
    await type("recipes for browser"); await key("Enter"); await flush(20);
    await key("Escape");
    expect(root.querySelector('[data-place="screen"]')).toBeNull();
    expect(paletteOpen.value).toBe(true);
    expect(field().value).toBe("recipes for browser");
    expect(calls).toHaveLength(1);
  });

  it("tells Recipes which app only when the row is pressed, and opens a recipe there without running it", async () => {
    await show("browser");
    await type("recipes for browser");
    expect(calls).toEqual([]);
    expect(selected()).toBe("Recipes for Browser");
    await key("Enter"); await flush(20);
    expect(calls).toEqual([{ action: SCREEN, input: { app: "dev.mini.browser" } }]);
    expect(must(root.querySelector('[data-place="screen"]')).textContent).toContain("Recipes for Browser");
    await key("Enter");
    expect(calls).toHaveLength(1);
    expect(paletteOpen.value).toBe(false);
    expect(focused.value?.appId).toBe(RECIPES);
    expect(layout.value.items.find((i) => i.appId === RECIPES)?.params).toEqual({ recipeId: "summarise-page" });
  });

  it("has no row over Recipes, over an app no recipe can use, or in the floating launcher", async () => {
    for (const over of ["recipes", "vault"]) { await show(over); expect(row(), over).toBeUndefined(); close(); }
    await show("browser", { standalone: true });
    expect(row()).toBeUndefined();
  });

  it("comes and goes with the switch while the launcher is open, and keeps the selected row", async () => {
    settings = {};
    await show("browser");
    await key("ArrowDown"); await key("ArrowDown"); await key("ArrowDown"); await key("ArrowDown"); await key("ArrowDown"); await key("ArrowDown"); await key("ArrowDown");
    const at = selected();
    await turn(true);
    expect(row()).toBeDefined();
    expect(selected()).toBe(at);
    await turn(false);
    expect(row()).toBeUndefined();
  });

  it("is hidden like any other row", async () => {
    launcherSettings.value = { ...NO_LAUNCHER_SETTINGS, hidden: [RECIPES_HERE_ID] };
    await show("browser");
    expect(row()).toBeUndefined();
  });
});

describe("the row and its place", () => {
  const it_ = (id: string): PaletteItem => ({ id, kind: "view", title: id });
  const here = must(recipesHereRow({ appId: "dev.mini.browser", name: "Browser" }, ACTIONS as never));
  const ids = (gs: { items: PaletteItem[] }[]) => gs.map((g) => g.items.map((i) => i.id));

  it("is found by words for recipes, from their first letters on", () => {
    for (const q of ["rec", "Recipes", "recipes for br", "run recipe", "workflow", "automa"]) expect(namesRecipes(q), q).toBe(true);
    for (const q of ["", " ", "re", "record", "browser", "auto", "work", "run", "recipes2"]) expect(namesRecipes(q), q).toBe(false);
  });

  it("cuts a long name, and is not offered by a Recipes that has no such screen", () => {
    expect(recipesHereRow({ appId: "dev.mini.browser", name: "x".repeat(200) }, ACTIONS as never)?.title.length).toBeLessThanOrEqual(60);
    expect(recipesHereRow({ appId: "dev.mini.browser", name: "Browser" }, ACTIONS.slice(1) as never)).toBeNull();
    expect(recipesHereRow(null, ACTIONS as never)).toBeNull();
  });

  it("is second among the app's own commands, or after the first group, and is listed once", () => {
    const g = (key: string | undefined, ...items: PaletteItem[]) => ({ kind: "view" as const, title: "t", items, ...(key ? { key } : {}) });
    expect(ids(placeRecipesHere([g(OWN_GROUP_KEY, it_("a"), it_("b")), g(undefined, here, it_("c"))], here, "Browser"))).toEqual([["a", here.id, "b"], ["c"]]);
    expect(ids(placeRecipesHere([g(undefined, it_("a"), here), g(undefined, it_("b"))], here, "Browser"))).toEqual([["a"], [here.id], ["b"]]);
    expect(ids(placeRecipesHere([g(PINNED_GROUP_KEY, it_("a"), here), g(undefined, it_("b"))], here, "Browser"))).toEqual([["a", here.id], ["b"]]);
    // Hidden by the person: the list is as it was.
    expect(ids(placeRecipesHere([g(undefined, it_("a"))], undefined, "Browser"))).toEqual([["a"]]);
    expect(ids(placeRecipesHere([], here, "Browser"))).toEqual([[here.id]]);
  });
});
