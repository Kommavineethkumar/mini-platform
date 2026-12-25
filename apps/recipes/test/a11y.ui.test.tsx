// @vitest-environment happy-dom
// Recipes for a screen reader: a heading and a main part to jump to, how many recipes a search found, and a routine's
// schedule and switch said in words that match what they are.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN } from "../src/core";
import type { RoutineRow } from "../src/ui/api";
import { App } from "../src/ui/App";
import { Editor } from "../src/ui/Editor";

const data = vi.hoisted(() => ({ recipes: [] as unknown[], routines: [] as unknown[] }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: data.recipes, routines: data.routines, actions: [], installed: new Set(), error: null, routineError: null, refresh: async () => {} }) };
});
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("Missing"); return x; };
const oldUi = must(Object.getOwnPropertyDescriptor(mini, "ui"));
beforeEach(() => {
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: {} } as never);
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {} } });
});
const root = document.createElement("div");
document.body.append(root);
afterEach(() => { void act(() => render(null, root)); vi.useRealTimers(); vi.restoreAllMocks(); Object.defineProperty(mini, "ui", oldUi); });
const status = () => root.querySelector('main > [role="status"]')?.textContent;

it("has a main part with one h1", async () => {
  data.recipes = BUILTIN; data.routines = [];
  await act(() => render(<App />, root));
  expect(root.querySelectorAll("main h1")).toHaveLength(1);
});

it("says how many recipes a search found, once the typing rests", async () => {
  vi.useFakeTimers();
  data.recipes = BUILTIN; data.routines = [];
  await act(() => render(<App />, root));
  expect(status()).toBe("");
  const box = must(root.querySelector<HTMLInputElement>('input[aria-label="Search recipes"]'));
  const type = (v: string) => act(() => { box.value = v; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await type("s"); await type(must(BUILTIN[0]).title);
  expect(status()).toBe("");
  await act(() => { vi.advanceTimersByTime(500); });
  expect(status()).toBe("1 recipe found");
  await type("zzqq");
  await act(() => { vi.advanceTimersByTime(500); });
  expect(status()).toBe("No recipes found for zzqq");
});

it("reads a routine's schedule with its row, and names its switch by what on means", async () => {
  data.recipes = BUILTIN;
  data.routines = [{ id: "rt_a", recipeId: must(BUILTIN[0]).id, label: "Daily build", inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [] } as unknown as RoutineRow];
  await act(() => render(<App />, root));
  await act(() => { must([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith("Routines"))).click(); });
  const row = must(root.querySelector('[aria-label="Show history of Daily build"]'));
  expect(document.getElementById(must(row.getAttribute("aria-describedby")))?.textContent).toContain("09:00");
  const sw = must(root.querySelector('[role="switch"]'));
  expect(sw.getAttribute("aria-label")).toBe("Run Daily build on its schedule");
  expect(sw.getAttribute("aria-checked")).toBe("true");
});

it("offers a recipe's mode as one choice of three, not as tabs", async () => {
  await act(() => render(<Editor recipe={{ ...must(BUILTIN[0]), mode: "ask" }} actions={[]} onClose={() => {}} onSaved={() => {}} />, root));
  const mode = must(root.querySelector('[role="radiogroup"][aria-label="What it may do"]'));
  const all = [...mode.querySelectorAll('[role="radio"]')];
  expect(all).toHaveLength(3);
  expect(all.map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
  expect(mode.querySelector('[role="tab"]')).toBeNull();
});
