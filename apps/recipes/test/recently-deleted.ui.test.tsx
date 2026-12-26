// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import type { Recipe } from "../src/core";
import type { DeletedItem } from "../src/recentlyDeleted";
import { api } from "../src/ui/api";
import { App } from "../src/ui/App";

const data = vi.hoisted(() => ({ recipes: [] as unknown[], routines: [] as unknown[] }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: data.recipes, routines: data.routines, actions: [], installed: new Set(), error: null, routineError: null, refresh: async () => {} }) };
});
const item = (id: string, o: Partial<DeletedItem> = {}): DeletedItem => ({ kind: "recipe", id, title: `Recipe ${id}`, keptAt: Date.now() - 1000, by: "you", ...o });
let root: HTMLElement;
let left: DeletedItem[];
let command: ((c: { name: string; args?: unknown }) => void) | undefined;
const toast = vi.fn(), toastError = vi.fn(), putBack = vi.fn();
const oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
beforeEach(async () => {
  data.recipes = []; left = [];
  for (const f of [toast, toastError]) f.mockReset();
  putBack.mockReset().mockImplementation(async (d: DeletedItem) => { left = left.filter((x) => x !== d); return 0; });
  vi.spyOn(api, "deleted").mockImplementation(async () => left);
  vi.spyOn(api, "putBack").mockImplementation(putBack);
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", params: {} } as never);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  vi.spyOn(mini.kv, "delete").mockResolvedValue();
  vi.spyOn(mini, "on").mockImplementation(((n: string, f: typeof command) => { if (n === "command") command = f; return () => {}; }) as never);
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast, toastError, openView() {} } });
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); if (oldUi) Object.defineProperty(mini, "ui", oldUi); vi.restoreAllMocks(); });
const wait = () => new Promise<void>((r) => setTimeout(r, 0));
const show = () => act(async () => { render(<App />, root); await wait(); });
const find = (name: string) => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem],.rc-card")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent)?.trim().startsWith(name)).at(-1);
const press = async (name: string) => { await act(async () => { const b = find(name); if (!b) throw new Error(`no ${name}`); b.focus(); b.click(); await wait(); await wait(); }); await act(wait); };

it("is not under More while nothing was deleted", async () => {
  await show(); await press("More");
  expect(find("Recently deleted")).toBeUndefined();
});

it("lists what can be put back with who and when; Put back takes its row and gives focus to the next", async () => {
  left = [item("a"), item("b", { kind: "routine", title: "Standup", by: "agent", when: "Weekdays 09:00" })];
  putBack.mockImplementationOnce(async (d: DeletedItem) => { left = left.filter((x) => x !== d); return 2; });
  await show(); await press("More"); await press("Recently deleted");
  const text = [...document.querySelectorAll(".rd li")].map((x) => x.textContent);
  expect(text[0]).toMatch(/^Recipe aRecipeDeleted today \d\d:\d\dPut back$/);
  expect(text[1]).toMatch(/^StandupRoutine, Weekdays 09:00Deleted today \d\d:\d\d by the agentPut back$/);
  await press("Put back Recipe a");
  expect(toast).toHaveBeenCalledWith("Put back “Recipe a”. Its 2 routines run again");
  expect(document.querySelectorAll(".rd li")).toHaveLength(1);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Put back Standup");
  await press("Put back Standup");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Nothing left to put back.");
  expect(document.activeElement?.textContent).toBe("Done");
});

it("says why one could not be put back, and keeps it", async () => {
  left = [item("a")];
  putBack.mockRejectedValue(new Error("A recipe with that id is there now, so nothing was put back."));
  await show(); await press("More"); await press("Recently deleted"); await press("Put back Recipe a");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("nothing was put back");
  expect(document.querySelectorAll(".rd li")).toHaveLength(1);
});

it("deleting a recipe says it can be put back, and Undo on the message does it once", async () => {
  data.recipes = [{ id: "mine", title: "Mine", description: "", icon: "wand", category: "notes", mode: "ask", prompt: "x", inputs: [], steps: [], apps: [], actions: [] } satisfies Recipe];
  vi.spyOn(api, "deleteRecipe").mockImplementation(async () => { left = [item("mine", { title: "Mine" })]; return 0; });
  await show(); await press("Mine"); await press("More for this recipe"); await press("Edit"); await press("Delete recipe");
  expect(document.querySelector('[role="dialog"][aria-label="Delete this recipe?"]')?.textContent).toContain("put it back for 30 days");
  await press("Delete recipe");
  expect(toast).toHaveBeenCalledWith("Recipe deleted", "Undo");
  const undo = () => act(async () => { command?.({ name: "toast.action", args: { action: "Undo" } }); await wait(); await wait(); });
  await undo(); await undo();
  expect(putBack).toHaveBeenCalledTimes(1);
  expect(toast).toHaveBeenLastCalledWith("Put back “Mine”");
});
