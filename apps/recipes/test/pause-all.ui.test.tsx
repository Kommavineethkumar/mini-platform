// @vitest-environment happy-dom
// Pausing all routines in the Routines tab: one press in More, the line that says so, a day to end on, the way back, what the
// rows and a new routine say meanwhile, and where the keyboard is after each press. And "What it may do" in both sheets.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, KEY, type Recipe } from "../src/core";
import { PAUSE_KEY, type PauseAll, heldOf, withHeld } from "../src/pauseAll";
import type { ActionInfo, RoutineRow } from "../src/ui/api";
import { App } from "../src/ui/App";

const data = vi.hoisted(() => ({ routines: [] as unknown[], actions: [] as unknown[], draw: undefined as undefined | (() => void) }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  const { useState, useCallback } = await import("preact/hooks");
  return { ...actual, useData: () => {
    const [, n] = useState(0);
    const refresh = useCallback(async () => { data.draw?.(); n((x) => x + 1); }, []);
    return { recipes: BUILTIN, routines: data.routines, actions: data.actions, installed: new Set(), error: null, routineError: null, refresh, catalogue: "checked" };
  } };
});

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("Missing"); return x; };
const recipe = must(BUILTIN.find((r) => r.id === "open-todos")) as Recipe;
const NOW = new Date(2026, 11, 24, 15, 0).getTime(); // a Thursday
const at = (day: number, h: number) => new Date(2026, 11, day, h).getTime();
const row = (o: Partial<RoutineRow> = {}): RoutineRow => ({
  id: "rt_a", recipeId: recipe.id, label: "Morning brief", inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: -new Date(NOW).getTimezoneOffset(), notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [],
  host: { id: "rt_a", nextAt: at(25, 9), runs: 3, describe: "Daily 09:00", enabled: true }, ...o,
} as RoutineRow);
const LISTED = [
  { id: "notes.todos.open.v1", appId: "dev.mini.notes", title: "List open to-dos", sideEffect: "none" },
  { id: "notes.append.v1", appId: "dev.mini.notes", title: "Add to a note", sideEffect: "local" },
] as ActionInfo[];

const kv = new Map<string, unknown>();
const toast = vi.fn(), toastError = vi.fn(), calls = vi.fn();
let rows: RoutineRow[] = [];
beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); for (const f of [toast, toastError, calls]) f.mockReset(); kv.clear(); data.actions = []; });

const settle = () => new Promise<void>((r) => setTimeout(r, 25));
async function open(list: RoutineRow[], params: Record<string, unknown> = { tab: "routines" }) {
  rows = list;
  // As the worker lists them: the ones that are on say that they wait.
  data.draw = () => { data.routines = rows.map((r) => withHeld(r, heldOf((kv.get(PAUSE_KEY) as PauseAll) ?? null, Date.now()))); };
  data.draw();
  for (const r of list) kv.set(KEY.routine + r.id, r);
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params } as never);
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => kv.get(k) ?? null) as never);
  vi.spyOn(mini.kv, "set").mockImplementation((async (k: string, v: unknown) => { kv.set(k, v); }) as never);
  vi.spyOn(mini.kv as { getPrefix: (p: string) => Promise<unknown> }, "getPrefix").mockImplementation((async (p: string) => [...kv].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value }))));
  vi.spyOn(mini, "cap").mockImplementation((async () => ({ schedule: { nextAt: at(25, 8) } })) as never);
  vi.spyOn(mini, "call").mockImplementation((async (id: string, input: { until?: number }) => {
    calls(id, input);
    if (calls.mock.results.at(-1)?.value === "fail") throw new Error("Mini is busy. Try again.");
    if (id === "recipes.routines.pause.v1") { kv.set(PAUSE_KEY, { from: Date.now(), by: "you", ...(input.until ? { until: input.until } : {}) }); return { paused: { since: Date.now(), ...(input.until ? { until: input.until } : {}) }, on: 1 }; }
    if (id === "recipes.routines.resume.v1") { kv.set(PAUSE_KEY, { ...(kv.get(PAUSE_KEY) as PauseAll), ended: Date.now() }); return { on: 1 }; }
    return {};
  }) as never);
  const oldUi = must(Object.getOwnPropertyDescriptor(mini, "ui"));
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast, toastError } });
  const root = document.createElement("div"); document.body.append(root);
  await act(async () => { render(<App />, root); await settle(); });
  await act(settle); // what its effects read
  return { root, close: async () => { await act(() => render(null, root)); root.remove(); Object.defineProperty(mini, "ui", oldUi); } };
}
const click = async (e: HTMLElement | null | undefined) => { const b = must(e); await act(async () => { b.focus(); b.click(); await settle(); }); };
const more = async (root: HTMLElement) => { await click(root.querySelector<HTMLElement>('[aria-label="More"]')); return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]; };
const item = (items: HTMLElement[], text: string) => items.find((b) => b.textContent?.trim() === text);
const line = (root: HTMLElement) => root.querySelector<HTMLElement>(".rc-paused");
const button = (box: ParentNode, text: string) => [...box.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === text);
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const radio = (text: string) => must([...must(dialog()).querySelectorAll("label")].find((l) => l.textContent?.startsWith(text)));

describe("Pause all routines", () => {
  it("one press pauses them, the line says so, and Turn back on brings the keyboard back to the list", async () => {
    const v = await open([row(), row({ id: "rt_b", label: "Off one", enabled: false })]);
    expect(line(v.root)).toBeNull();
    expect(v.root.textContent).toContain("Next run");
    await click(item(await more(v.root), "Pause all routines"));
    expect(calls).toHaveBeenCalledWith("recipes.routines.pause.v1", {});
    expect(line(v.root)?.querySelector('[role="status"]')?.textContent).toBe("All routines are paused");
    expect(v.root.querySelector("#routine-rt_a-when")?.textContent).toContain("Waits until routines are back on");
    expect(v.root.querySelector("#routine-rt_b-when")?.textContent).toContain("Paused");
    // Drawn once: the menu has it no more.
    const items = await more(v.root);
    expect(item(items, "Pause all routines")).toBeUndefined();
    await click(v.root.querySelector<HTMLElement>('[aria-label="More"]'));
    await click(button(must(line(v.root)), "Turn back on"));
    expect(calls).toHaveBeenLastCalledWith("recipes.routines.resume.v1", {});
    expect(line(v.root)).toBeNull();
    expect(toast).toHaveBeenCalledWith("Routines are back on. What they missed is not run");
    expect(document.activeElement?.className).toContain("rc-row-open");
    expect(v.root.querySelector("#routine-rt_a-when")?.textContent).toContain("Next run");
    expect(kv.get(`${KEY.routine}rt_b`)).toMatchObject({ enabled: false });
    await v.close();
  });

  it("is not offered with nothing on, nor under Recipes", async () => {
    let v = await open([row({ enabled: false })]);
    expect(item(await more(v.root), "Pause all routines")).toBeUndefined();
    await v.close();
    v = await open([row()], {});
    expect(item(await more(v.root), "Pause all routines")).toBeUndefined();
    await v.close();
  });

  it("a day to end on: next Monday, or one's own; a one-time routine that would miss its day is named first", async () => {
    kv.set(PAUSE_KEY, { from: NOW - 1000, by: "you" });
    const v = await open([row(), row({ id: "rt_c", label: "Call the garage", schedule: { kind: "once", date: "2026-12-26", at: "10:00" } })]);
    const set = must(button(must(line(v.root)), "Set an end day…"));
    await click(set);
    expect(radio("Until next Monday").textContent).toContain("Monday 28 December");
    expect(must(dialog()).textContent).not.toContain("one time only"); // it runs after tomorrow
    await click(radio("Until next Monday").querySelector("input"));
    expect(must(dialog()).textContent).toContain("“Call the garage” runs one time only, before then, so it will not run.");
    await click(button(must(dialog()), "Save"));
    expect(calls).toHaveBeenLastCalledWith("recipes.routines.pause.v1", { until: at(28, 0) });
    expect(dialog()).toBeNull();
    expect(line(v.root)?.textContent).toContain("All routines are paused until Monday 28 December");
    expect(v.root.querySelector("#routine-rt_a-when")?.textContent).toContain("Next run");
    expect(v.root.querySelector("#routine-rt_a-when")?.textContent).toContain("Monday");
    expect(v.root.querySelector("#routine-rt_c-when")?.textContent).toContain("so it will not run");
    expect(document.activeElement?.textContent).toBe("Change the day…");
    await click(document.activeElement as HTMLElement);
    await click(radio("Until a day I choose").querySelector("input"));
    const field = must(must(dialog()).querySelector<HTMLInputElement>('input[type="date"]'));
    await act(async () => { field.value = "2026-12-24"; field.dispatchEvent(new Event("input", { bubbles: true })); await settle(); });
    expect(must(dialog()).textContent).toContain("Choose tomorrow or a later day.");
    expect((button(must(dialog()), "Save") as HTMLButtonElement).disabled).toBe(true);
    await v.close();
  });

  it("the line goes by itself when the day has come", async () => {
    kv.set(PAUSE_KEY, { from: NOW - 1000, until: NOW + 50, by: "you" });
    const v = await open([row()]);
    expect(line(v.root)).not.toBeNull();
    vi.setSystemTime(NOW + 60);
    await act(async () => { await new Promise((r) => setTimeout(r, 160)); });
    expect(line(v.root)).toBeNull();
    await v.close();
  });

  it("a press that fails says so and leaves them on", async () => {
    calls.mockReturnValue("fail");
    const v = await open([row()]);
    await click(item(await more(v.root), "Pause all routines"));
    expect(toastError).toHaveBeenCalledWith("Mini is busy. Try again.");
    expect(line(v.root)).toBeNull();
    await v.close();
  });

  it("a routine that is made or changed meanwhile says when it starts, and what is saved holds nothing of the pause", async () => {
    kv.set(PAUSE_KEY, { from: NOW - 1000, by: "you" });
    data.actions = LISTED;
    const v = await open([row()]);
    await click(v.root.querySelector<HTMLElement>('[aria-label="More for Morning brief"]'));
    await click(item([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')], "Edit"));
    const sheet = must(dialog());
    expect(sheet.querySelector('[role="note"]')?.textContent).toBe("All routines are paused, so this one starts when you turn them back on.");
    expect(sheet.textContent).not.toContain("Next runs:");
    await click(button(sheet, "Save"));
    expect(toast).toHaveBeenCalledWith("Routine saved. All routines are paused, so this one starts when you turn them back on");
    expect(kv.get(`${KEY.routine}rt_a`)).not.toHaveProperty("held");
    await v.close();
  });
});

describe("What it may do", () => {
  const fold = () => [...must(dialog()).querySelectorAll("details")].find((d) => d.querySelector("summary")?.textContent?.startsWith("What it may do"));
  const groups = () => Object.fromEntries([...must(fold()).querySelectorAll("dl > div")].map((d) => [d.querySelector("dt")?.textContent, [...d.querySelectorAll("dd")].map((x) => x.textContent)]));
  it("is folded in a recipe's sheet and in its routine's, with the same plain lines", async () => {
    data.actions = LISTED;
    let v = await open([row()], { recipeId: recipe.id });
    expect(must(fold()).open).toBe(false);
    const said = { Reads: ["Lists open to-dos in Notes"], Changes: ["Adds to a note: “Open to-dos”"], "May leave this computer": ["Its steps send nothing out"] };
    expect(groups()).toEqual(said);
    await v.close();
    v = await open([row({ allow: ["notes.todos.open.v1"] })]);
    await click(v.root.querySelector<HTMLElement>('[aria-label="More for Morning brief"]'));
    await click(item([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')], "Edit"));
    expect(must(fold()).open).toBe(false);
    expect(groups()).toMatchObject({ Reads: said.Reads, Changes: ["Nothing"] });
    expect(groups()["Left out"]?.[0]).toMatch(/: not allowed in this routine$/);
    await v.close();
    // An app that is not here: what its step does is not known, so nothing is promised.
    data.actions = LISTED.slice(0, 1);
    v = await open([], { recipeId: recipe.id });
    expect(Object.keys(groups())).toEqual(["Reads", "Not known, because its app is not here"]);
    await v.close();
  });
});
