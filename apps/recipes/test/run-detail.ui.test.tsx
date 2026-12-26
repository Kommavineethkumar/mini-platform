// @vitest-environment happy-dom
// A run in a routine's history that opens (Labs, `labsRunDetail`): off, the history is the lines it always was.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, type RunRecord } from "../src/core";
import type { RoutineRow } from "../src/ui/api";
import { App } from "../src/ui/App";

const data = vi.hoisted(() => ({ routines: [] as unknown[] }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: BUILTIN, routines: data.routines, actions: [], installed: new Set(), error: null, routineError: null, refresh: async () => {} }) };
});
const run = (id: string, titles: string[], o: Partial<RunRecord> = {}): RunRecord => ({
  id, recipeId: "daily-standup", at: Date.now() - Number(id) * 86_400_000, durationMs: 1, via: "schedule", status: "ok", summary: `Run ${id}`,
  steps: [{ action: "notes.list.v1", label: "List notes", status: "ok", ms: 3, output: { password: "hunter2", notes: titles.map((title) => ({ title, id: `${id}${title}` })) } }], ...o,
});
const row = (history: RunRecord[]) => ({ id: "a", recipeId: "daily-standup", label: "Morning", inputs: {}, schedule: { kind: "daily", at: "18:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history }) as RoutineRow;

let root: HTMLElement;
let oldUi: PropertyDescriptor | undefined;
let onSettings: Set<(v: unknown) => void>;
let settings: Record<string, unknown>;
let call: { mock: { calls: unknown[][] } };
let kvSet: { mock: { calls: unknown[][] } };
beforeEach(() => {
  settings = { labsRunDetail: true }; onSettings = new Set();
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: { tab: "routines", routineId: "a" } });
  vi.spyOn(mini, "settings", "get").mockImplementation(() => settings);
  vi.spyOn(mini, "on").mockImplementation(((ev: string, cb: (v: unknown) => void) => { if (ev === "settings") onSettings.add(cb); return () => { onSettings.delete(cb); }; }) as never);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  kvSet = vi.spyOn(mini.kv, "set").mockResolvedValue();
  call = vi.spyOn(mini, "call").mockResolvedValue({} as never);
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {} } });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root)); root.remove();
  if (oldUi) Object.defineProperty(mini, "ui", oldUi);
  vi.restoreAllMocks(); data.routines = [];
});
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
const show = async (history: RunRecord[]) => { data.routines = [row(history)]; await act(() => render(<App />, root)); await settle(); };
const lines = () => [...root.querySelectorAll<HTMLButtonElement>(".rd-open")];
const press = async (b: HTMLElement | undefined) => { if (!b) throw new Error("Nothing to press"); await act(() => { b.click(); }); };

it("off, each run is a plain line, as before", async () => {
  settings = {};
  await show([run("1", ["A"]), run("2", ["B"])]);
  expect(lines()).toEqual([]);
  const h = [...root.querySelectorAll(".rc-hist > .h")];
  expect(h.map((x) => [x.tagName, x.children.length, x.querySelector(".sum")?.textContent])).toEqual([["DIV", 3, "Run 1"], ["DIV", 3, "Run 2"]]);
});

it("opens a run to what is different and what each step returned, reading and keeping nothing", async () => {
  await show([run("1", ["Plan", "New one"]), run("2", [], { status: "error" }), run("3", ["Plan", "Old one"])]);
  const before = kvSet.mock.calls.length;
  const [first] = lines();
  expect(first?.getAttribute("aria-expanded")).toBe("false");
  expect(root.querySelector(".rd-body")).toBeNull();
  await press(first);
  expect(first?.getAttribute("aria-expanded")).toBe("true");
  const body = root.querySelector(".rd-body");
  expect(body?.querySelector('[aria-label="What is different"]')?.textContent).toContain("Different from the last good run");
  expect([...(body?.querySelectorAll(".rd-changes li") ?? [])].map((x) => x.textContent)).toEqual(["Notes: New one is new", "Notes: Old one is gone"]);
  expect(body?.querySelector(".pr-steps")?.textContent).toContain("Plan");
  expect(body?.textContent).toContain("Hidden, it looks like a secret");
  expect(root.textContent).not.toContain("hunter2");
  expect(call.mock.calls).toEqual([]);
  expect(kvSet.mock.calls.length).toBe(before);
  await press(first);
  expect(root.querySelector(".rd-body")).toBeNull();
});

it("says when nothing is different, when there is nothing to compare with, and shows a failed step and the agent's answer", async () => {
  await show([
    run("1", ["A"], { text: "All calm today." }), run("2", ["A"]),
    run("3", [], { status: "partial", steps: [{ action: "files.read.v1", label: "Read", status: "error", error: "Folder not found", ms: 1 }] }),
    run("4", [], { status: "skipped", steps: [] }),
  ]);
  expect(lines()).toHaveLength(3); // the run that kept only its line stays a line
  for (const b of lines()) await press(b);
  const bodies = [...root.querySelectorAll(".rd-body")].map((b) => b.textContent);
  expect(bodies[0]).toContain("Nothing is different from the last good run");
  expect(bodies[0]).toContain("The agent's answerAll calm today.");
  expect(bodies[1]).toContain("No earlier run in this list finished");
  expect(bodies[2]).toContain("Folder not found");
});

it("turned off while a run is open, the plain line is back", async () => {
  await show([run("1", ["A"])]);
  await press(lines()[0]);
  settings = {}; await act(() => { for (const cb of onSettings) cb(settings); });
  expect(root.querySelector(".rd-body")).toBeNull();
  expect(root.querySelector(".rc-hist > .h")?.tagName).toBe("DIV");
});
