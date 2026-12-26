// @vitest-environment happy-dom
// "New routine" under Routines: choose what should run, then when. Before, New there opened an empty recipe.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, type Recipe } from "../src/core";
import { watchesPage } from "../src/watchPage";
import { App } from "../src/ui/App";
import { ChooseRecipe, choices } from "../src/ui/ChooseRecipe";
import { api } from "../src/ui/api";

const MINE: Recipe = { id: "mine", title: "Water the plants", description: "A note of which ones.", icon: "wand", category: "other", inputs: [], prompt: "List them.", steps: [], apps: [], actions: [], mode: "ask" };
const data = vi.hoisted(() => ({ recipes: [] as unknown[] }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: data.recipes, routines: [], actions: [], installed: new Set(), error: null, routineError: null, refresh: async () => {} }) };
});

const need = <T,>(value: T | null | undefined, what: string): T => { if (value == null) throw new Error(`no ${what}`); return value; };
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 0)); });
const button = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(words));
const press = async (words: string) => { await act(() => { need(button(words), words).click(); }); await settle(); };
const sheet = (label: string) => document.querySelector<HTMLElement>(`[role="dialog"][aria-label="${label}"]`);
const rows = () => [...need(sheet("Choose what to run"), "the choice").querySelectorAll(".pk .pk-t")].map((x) => x.textContent);
const type = async (text: string) => { const i = need(sheet("Choose what to run")?.querySelector("input"), "search"); await act(() => { i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); }); };

let root: HTMLElement;
let oldUi: PropertyDescriptor;
beforeEach(async () => {
  data.recipes = [...BUILTIN, MINE];
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini, "cap").mockResolvedValue({ actions: [] } as never);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  vi.spyOn(mini, "settings", "get").mockReturnValue({} as never);
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: { tab: "routines" } });
  oldUi = need(Object.getOwnPropertyDescriptor(mini, "ui"), "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {} } });
  root = document.body.appendChild(document.createElement("div"));
  await act(() => render(<App />, root));
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  Object.defineProperty(mini, "ui", oldUi);
  vi.restoreAllMocks();
});

it("puts the person's own recipes first and finds by title or description", () => {
  const all = [...BUILTIN, MINE];
  expect(choices(all).map((r) => r.id)).toEqual(["mine", ...BUILTIN.map((r) => r.id)]);
  expect(choices(all, " which ONES ").map((r) => r.id)).toEqual(["mine"]);
  expect(choices(all, "nothing like it")).toEqual([]);
});

it("asks what should run, and then when, and saves that routine", async () => {
  const save = vi.spyOn(api, "saveRoutine").mockResolvedValue(undefined as never);
  await press("New routine");
  expect(rows()[0]).toBe("Water the plants");
  await press("Water the plants");
  expect(sheet("Choose what to run")).toBeNull();
  expect(sheet("Routine")?.textContent).toContain("Runs “Water the plants” by itself");
  expect(save).not.toHaveBeenCalled();
  await press("Save");
  expect(save.mock.calls[0]?.[0]).toMatchObject({ recipeId: "mine", label: "Water the plants", enabled: true });
});

it("says when nothing matches, and Clear search goes back to typing", async () => {
  await press("New routine");
  await type("zebra");
  expect(sheet("Choose what to run")?.textContent).toContain("No recipe mentions “zebra”.");
  await press("Clear search");
  // Every recipe but the page watches: checking a page by itself is behind its switch in Labs.
  expect(rows()).toHaveLength(BUILTIN.filter((r) => !watchesPage(r)).length + 1);
  expect(rows()).not.toContain("Watch a web page");
  expect(document.activeElement?.tagName).toBe("INPUT");
});

it("still leads to a new recipe and to a message for a chat", async () => {
  await press("New routine"); await press("New recipe");
  expect(sheet("Recipe editor")).not.toBeNull();
  await press("Cancel");
  await press("New routine"); await press("Send a message to a chat");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Continue a chat on a schedule");
});

it("has a way on when there is no recipe at all", async () => {
  const make = vi.fn();
  await act(() => render(<ChooseRecipe recipes={[]} installed={new Set()} onPick={vi.fn()} onMessage={vi.fn()} onMake={make} onClose={vi.fn()} />, root));
  expect(sheet("Choose what to run")?.textContent).toContain("No recipes yet");
  await press("New recipe");
  expect(make).toHaveBeenCalledOnce();
});
