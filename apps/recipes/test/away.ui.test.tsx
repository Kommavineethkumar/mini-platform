// @vitest-environment happy-dom
// "Since you last looked" on top of the Routines tab: when it shows, when it goes, and what its lines offer.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, type RunRecord } from "../src/core";
import { type ActionInfo, type RoutineRow, api } from "../src/ui/api";
import { App } from "../src/ui/App";
import { LOOKED_KEY } from "../src/ui/Away";

const data = vi.hoisted(() => ({ routines: [] as unknown[], actions: [] as unknown[] }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: BUILTIN, routines: data.routines, actions: data.actions, installed: new Set(), error: null, routineError: null, refresh: async () => {} }) };
});
const NOW = new Date(2026, 11, 24, 18, 0).getTime();
const ACTIONS: ActionInfo[] = [{ id: "notes.create.v1", appId: "dev.mini.notes", title: "Create a note", sideEffect: "local" }, { id: "notes.delete.v1", appId: "dev.mini.notes", title: "Delete a note", sideEffect: "destructive" }];
const run = (id: string, ago: number, o: Partial<RunRecord> = {}): RunRecord => ({ id, recipeId: "daily-standup", routineId: "rt", at: NOW - ago * 60_000, durationMs: 1, via: "schedule", status: "ok", summary: "1/1 steps done", steps: [
  { action: "notes.create.v1", label: "Save a note", status: "ok", ms: 1, made: { name: "Standup", open: { app: "dev.mini.notes", params: { noteId: "n1" } } }, undo: { action: "notes.delete.v1", input: { id: "n1" }, title: "Move “Standup” to Trash" } },
], ...o });
const failed = (id: string, ago: number) => run(id, ago, { status: "error", summary: "Failed", steps: [{ action: "notes.append.v1", label: "Add a line", status: "error", error: "No installed app provides notes.append.v1.", ms: 1 }] });
const row = (id: string, label: string, history: RunRecord[]) => ({ id, recipeId: "daily-standup", label, inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history }) as unknown as RoutineRow;

let root: HTMLElement;
let oldUi: PropertyDescriptor | undefined;
let kept: Map<string, unknown>;
const openView = vi.fn();
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  kept = new Map(); data.actions = ACTIONS; data.routines = []; openView.mockReset();
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: { tab: "routines" } } as never);
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => kept.get(k) ?? null) as never);
  vi.spyOn(mini.kv, "set").mockImplementation((async (k: string, v: unknown) => { kept.set(k, v); }) as never);
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {}, toastError() {}, openView } });
});
const close = async () => { await act(() => render(null, root)); root.remove(); };
afterEach(async () => {
  await close();
  if (oldUi) Object.defineProperty(mini, "ui", oldUi);
  vi.useRealTimers(); vi.restoreAllMocks();
});
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const show = async () => { root = document.createElement("div"); document.body.append(root); await act(() => render(<App />, root)); await pass(10); };
const section = () => root.querySelector<HTMLElement>('[data-testid="away"]');
const button = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const press = async (b: HTMLElement | null | undefined) => { if (!b) throw new Error("Nothing to press"); await act(async () => { b.click(); }); await pass(10); };

it("says what ran, stays while it is looked at and is gone the next time", async () => {
  kept.set(LOOKED_KEY, NOW - 60 * 60_000);
  data.routines = [row("a", "Morning log", [run("r1", 5), run("r2", 20)])];
  await show();
  expect(section()?.querySelector("h2")?.textContent).toBe("Since you last looked: 2 runs");
  expect(section()?.textContent).toContain("Save a note: “Standup”.");
  await pass(2000);
  expect(section()).not.toBeNull();
  expect(kept.get(LOOKED_KEY)).toBe(NOW - 5 * 60_000 + 1);
  await close(); await show();
  expect(section()).toBeNull();
});

it("goes when dismissed, and is not there on a quiet day", async () => {
  kept.set(LOOKED_KEY, NOW - 60 * 60_000);
  data.routines = [row("a", "Morning log", [run("r1", 5)])];
  await show();
  await press(button("Dismiss"));
  expect(section()).toBeNull();
  expect(kept.get(LOOKED_KEY)).toBe(NOW - 5 * 60_000 + 1);
  await close();
  data.routines = [row("a", "Morning log", [run("r1", 90, { via: "manual" })])];
  await show();
  expect(section()).toBeNull();
});

it("opens what was made, and undoes the run in place", async () => {
  const undo = vi.spyOn(api, "undoRun").mockResolvedValue({ undone: [0], left: [], text: "" });
  data.routines = [row("a", "Morning log", [run("r1", 5)])];
  await show();
  expect(section()?.querySelector("h2")?.textContent).toBe("In the last day: 1 run");
  await press(button("Open Standup"));
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n1" } });
  await press(button("Undo…: Morning log"));
  expect(section()?.textContent).toContain("Moves “Standup” to Trash.");
  await press([...(section()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Undo this run"));
  // Its undo deletes a note, so the person is asked first, as anywhere else.
  expect(undo).not.toHaveBeenCalled();
  await press([...(section()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Undo this run"));
  expect(undo).toHaveBeenCalledTimes(1);
});

it("a failure has its reason and one step here, and its row does not say it twice", async () => {
  data.routines = [row("a", "Morning log", [run("r1", 5)]), row("b", "Plant log", [failed("r2", 9)])];
  await show();
  expect(section()?.querySelector("h2")?.textContent).toBe("In the last day: 2 runs, 1 needs a look");
  expect(section()?.querySelector("li")?.textContent).toContain("Notes is turned off or not installed.");
  expect([...root.querySelectorAll("button")].filter((b) => b.textContent === "Find Notes in Library")).toHaveLength(1);
  await press(button("Find Notes in Library, for Plant log"));
  expect(openView).toHaveBeenCalledWith({ app: "core", view: "library", params: { appId: "dev.mini.notes", section: "data", show: "dev.mini.notes" } });
  await press(button("Dismiss"));
  // What still needs doing stays in the routine's own row.
  expect(root.querySelector(".rc-row-fix")?.textContent).toContain("Notes is turned off or not installed.");
});
