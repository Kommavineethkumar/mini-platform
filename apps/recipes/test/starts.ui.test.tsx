// @vitest-environment happy-dom
// Ready-made automations on screen (src/ui/Starts.tsx): the shelf where there are no routines, the row where there are, and the
// sheet it opens, which keeps the recipe with the routine or leaves nothing.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { KEY, type Recipe, type Routine } from "../src/core";
import { STARTS, type Start, appsOf } from "../src/ready/starts";
import { api } from "../src/ui/api";
import { App } from "../src/ui/App";

const data = vi.hoisted(() => ({ recipes: [] as unknown[], routines: [] as unknown[], installed: new Set<string>(), actions: [] as unknown[] }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ ...data, catalogue: "checked", error: null, routineError: null, refresh: async () => {} }) };
});

let root: HTMLElement;
let settings: Record<string, unknown>;
let kv: Map<string, unknown>;
let armFails: Error | null;
let makeFails: Error | null;
const made = vi.fn();
let oldUi: PropertyDescriptor | undefined;
beforeEach(() => {
  settings = { labsWhen: true }; kv = new Map(); armFails = null; makeFails = null; made.mockClear();
  data.recipes = []; data.routines = [];
  data.installed = new Set(STARTS.flatMap(appsOf));
  data.actions = STARTS.flatMap((s) => s.recipe.actions).map((id) => ({ id, appId: "x", title: id, sideEffect: "local" }));
  vi.spyOn(mini, "settings", "get").mockImplementation(() => settings);
  vi.spyOn(mini, "isReady", "get").mockReturnValue(true);
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: { tab: "routines" } });
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => kv.get(k) ?? null) as never);
  vi.spyOn(mini.kv, "set").mockImplementation((async (k: string, v: unknown) => { kv.set(k, v); }) as never);
  vi.spyOn(mini.kv, "delete").mockImplementation((async (k: string) => { kv.delete(k); }) as never);
  vi.spyOn(mini, "cap").mockImplementation((async () => ({ actions: [] })) as never);
  vi.spyOn(mini, "call").mockImplementation((async (action: string, input: { path: string }) => {
    if (action === "files.list.v1") return { path: input.path, entries: input.path ? [] : [{ path: "Money", name: "Money", kind: "dir" }] };
    if (action === "files.folder.create.v1") { if (makeFails) throw makeFails; made(input.path); return { path: input.path }; }
    if (action === "recipes.routine.arm.v1" && armFails) throw armFails;
    return { bots: [], conversations: [] };
  }) as never);
  vi.spyOn(api, "save").mockImplementation(async (r: Recipe) => { kv.set(KEY.recipe + r.id, r); return r; });
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast: vi.fn(), openView: vi.fn() } });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  if (oldUi) Object.defineProperty(mini, "ui", oldUi);
  vi.restoreAllMocks();
});
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
const show = async () => { await act(() => render(<App />, root)); await settle(); };
const nameOf = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim();
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => nameOf(b) === name);
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`No button ${name}`); await act(() => { b.focus(); b.click(); }); await settle(); };
const cards = () => [...document.querySelectorAll<HTMLElement>(".st-card")];
const pick = async (id: string) => { const t = STARTS.find((s) => s.id === id)?.title; const c = cards().find((x) => x.querySelector(".st-title")?.textContent === t); if (!c) throw new Error(`No card ${id}`); await act(() => { c.focus(); c.click(); }); await settle(); };
const dialog = () => document.querySelector('[role="dialog"]');
const kept = (prefix: string) => [...kv].filter(([k]) => k.startsWith(prefix)).map(([, v]) => v);
const start = (id: string) => STARTS.find((s) => s.id === id) as Start;

it("with no routines, a short shelf says when and what in one glance, and the rest is one press away", async () => {
  await show();
  expect(cards()).toHaveLength(6);
  expect(cards()[0]?.textContent).toBe("Get ready for each meetingWhen An event starts in 10 minutesDo Start a note with its time, people and link, and room for yours");
  expect(cards().filter((c) => c.textContent?.includes("Uses Mini’s agent"))).toHaveLength(2);
  expect(document.querySelectorAll(".rc-tab .btn.primary")).toHaveLength(0);
  await press("Show 2 more");
  expect(cards()).toHaveLength(8);
  expect(document.activeElement).toBe(cards()[6]);
});

it("nothing of it shows with the lab off, or where no app it needs is here", async () => {
  settings = {};
  await show();
  expect(cards()).toHaveLength(0);
  expect(document.querySelector(".mini-empty")).toBeTruthy();
  await act(() => render(null, root));
  settings = { labsWhen: true }; data.installed = new Set(["dev.mini.notes"]);
  await show();
  expect(cards()).toHaveLength(0);
  expect(document.querySelector(".mini-empty")?.textContent).toContain("start when something happens");
});

it("with routines it is one closed row, without the ones there already", async () => {
  const s = start("meeting-note");
  data.recipes = [s.recipe];
  data.routines = [{ id: "rt", recipeId: s.recipe.id, label: "Mine", inputs: s.inputs, schedule: { kind: "event" }, when: s.when, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [] }];
  await show();
  const fold = document.querySelector<HTMLDetailsElement>("details.st-fold");
  expect(fold?.open).toBe(false);
  expect(fold?.querySelector("summary")?.textContent).toBe("Start from a ready-made one");
  expect(fold?.textContent).not.toContain(s.title);
});

it("a press asks only for the folder, and Save keeps the recipe and the routine together", async () => {
  await show();
  await pick("bank-file");
  expect(document.querySelector('[aria-label="What this routine does"]')?.textContent).toBe("When a CSV file arrives in a folder you chooseDo Add a bank file to Spending");
  expect(nameOf(document.activeElement as Element)).toBe("Money"); // the cursor is where the choice is
  expect(document.querySelector('[aria-label="What starts it"]')).toBeNull();
  expect(document.querySelector<HTMLDetailsElement>('[role="dialog"] details.rc-more')?.open).toBe(false);
  expect(button("Run now")).toBeUndefined();
  expect(dialog()?.querySelectorAll(".btn.primary")).toHaveLength(1);
  await press("Save");
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("Choose a folder.");
  expect(kv.size).toBe(1); // only the device's time zone, kept by the view itself
  await press("Money"); await press("Use Money"); await press("Save");
  expect(kept(KEY.recipe)).toEqual([start("bank-file").recipe]);
  const r = kept(KEY.routine)[0] as Routine;
  expect(r).toMatchObject({ recipeId: "bank-file-to-spending", label: "Add bank files to Spending", when: { on: "file", folder: "Money", match: "*.csv" }, inputs: { path: "{{event.path}}" }, schedule: { kind: "event" }, enabled: true, allow: [] });
  expect(dialog()).toBeNull();
});

it("closing it keeps nothing, and nor does a save that is refused", async () => {
  await show();
  await pick("meeting-note");
  expect(dialog()?.textContent).toContain("“A private event”");
  await press("Close");
  expect([...kept(KEY.recipe), ...kept(KEY.routine)]).toEqual([]);
  await pick("meeting-note");
  armFails = new Error("Schedule is not available here.");
  await press("Save");
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("Schedule is not available here.");
  expect([...kept(KEY.recipe), ...kept(KEY.routine)]).toEqual([]);
  armFails = null;
  await press("Save");
  expect(kept(KEY.recipe)).toHaveLength(1);
  expect(kept(KEY.routine)).toHaveLength(1);
});

it("a recipe kept from before, and changed since, is used as it is", async () => {
  data.recipes = [{ ...start("file-todo").recipe, title: "My own words" }];
  await show();
  await pick("file-todo");
  expect(document.querySelector('[aria-label="What this routine does"]')?.textContent).toContain("Do My own words");
  await press("Money"); await press("Use Money"); await press("Save");
  expect(kept(KEY.recipe)).toEqual([]);
  expect(kept(KEY.routine)).toHaveLength(1);
});

it("a folder that is not there yet is made on the spot, and why not is said", async () => {
  await show();
  await pick("bank-file");
  await press("New folder…");
  const field = document.activeElement as HTMLInputElement;
  expect(field.value).toBe("Bank files");
  makeFails = new Error('"Bank files" already exists in this folder.');
  await press("Make and use it");
  expect(document.querySelector('[role="alert"]')?.textContent).toBe('"Bank files" already exists in this folder.');
  await press("Cancel");
  expect(nameOf(document.activeElement as Element)).toBe("New folder…");
  makeFails = null;
  await press("New folder…"); await press("Make and use it");
  expect(made).toHaveBeenCalledWith("Bank files");
  expect(document.querySelector('[aria-label="What this routine does"]')?.textContent).toContain("arrives in Bank files");
  expect(nameOf(document.activeElement as Element)).toBe("Change");
});
