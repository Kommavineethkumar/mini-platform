// @vitest-environment happy-dom
// The List / Week switch in the Routines tab (Labs, `labsRoutineWeek`): off, the tab is as it was and nothing is read or kept;
// on, the choice is remembered, and a press in the week opens that routine's row with its history. It changes no routine.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, type RunRecord } from "../src/core";
import { type RoutineRow, api } from "../src/ui/api";
import { App } from "../src/ui/App";
import { VIEW_KEY } from "../src/ui/Week";

const data = vi.hoisted(() => ({ routines: [] as unknown[], refresh: vi.fn(async () => {}) }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: BUILTIN, routines: data.routines, actions: [], installed: new Set(), error: null, routineError: null, refresh: data.refresh }) };
});

const NOON = new Date(2026, 11, 9, 12).getTime();
const rec = (o: Partial<RunRecord> = {}): RunRecord => ({ id: "run1", recipeId: "daily-standup", at: NOON - 3_600_000, durationMs: 1, via: "schedule", status: "ok", summary: "All good", steps: [], ...o });
const row = (id: string, label: string, o: Partial<RoutineRow> = {}): RoutineRow => ({
  id, recipeId: "daily-standup", label, inputs: {}, schedule: { kind: "daily", at: "18:00" }, tzOffsetMinutes: -new Date(NOON).getTimezoneOffset(), notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [], ...o,
});

let root: HTMLElement;
let oldUi: PropertyDescriptor | undefined;
let listeners: Map<string, Set<(v: unknown) => void>>;
let settings: Record<string, unknown>;
let kept: unknown;
let kvGet: { mock: { calls: unknown[][] } };
let kvSet: { mock: { calls: unknown[][] } };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOON });
  settings = { labsRoutineWeek: true };
  kept = null;
  listeners = new Map();
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: { tab: "routines" } });
  vi.spyOn(mini, "settings", "get").mockImplementation(() => settings);
  vi.spyOn(mini, "on").mockImplementation(((ev: string, cb: (v: unknown) => void) => {
    const s = listeners.get(ev) ?? new Set(); s.add(cb); listeners.set(ev, s);
    return () => { s.delete(cb); };
  }) as never);
  kvGet = vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => (k === VIEW_KEY ? kept : null)) as never);
  kvSet = vi.spyOn(mini.kv, "set").mockResolvedValue();
  vi.spyOn(mini, "onActive").mockImplementation((cb) => { cb(true); const s = listeners.get("active") ?? new Set(); s.add(cb as never); listeners.set("active", s); return () => { s.delete(cb as never); }; });
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {} } });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  if (oldUi) Object.defineProperty(mini, "ui", oldUi);
  vi.restoreAllMocks(); vi.useRealTimers(); data.routines = [];
});
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const show = async (routines: RoutineRow[]) => { data.routines = routines; await act(() => render(<App />, root)); await settle(); };
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`No button ${name}`); await act(() => { b.click(); }); await settle(); };
const emit = async (ev: string, v: unknown) => { await act(() => { for (const cb of [...(listeners.get(ev) ?? [])]) cb(v); }); await settle(); };
const week = () => root.querySelector(".wk");
const touched = (m: { mock: { calls: unknown[][] } }) => m.mock.calls.filter(([k]) => k === VIEW_KEY);

it("off, the tab is the list as it was, and nothing about a view is read or kept", async () => {
  settings = {}; kept = "week";
  await show([row("a", "Morning")]);
  expect(root.querySelector(".wk-switch")).toBeNull();
  expect(week()).toBeNull();
  expect(root.querySelector(".rc-tab")?.children).toHaveLength(1);
  expect(root.querySelector(".rc-tab > .rc-list")).toBeTruthy();
  expect(touched(kvGet)).toEqual([]); expect(touched(kvSet)).toEqual([]);
});

it("Week shows the days with the mark for now between what ran and what comes, and is remembered", async () => {
  await show([row("a", "Morning", { history: [rec()] }), row("b", "Often", { schedule: { kind: "minutes", every: 15 } }), row("c", "Off", { enabled: false })]);
  expect(root.querySelector(".rc-list")).toBeTruthy(); // the list until Week is chosen
  await press("Week");
  expect(touched(kvSet)).toEqual([[VIEW_KEY, "week"]]);
  expect(root.querySelector(".rc-list")).toBeNull();
  expect(root.querySelectorAll(".wk-day")).toHaveLength(7);
  const today = root.querySelector(".wk-day.today .wk-list");
  expect([...(today?.children ?? [])].map((e) => e.getAttribute("aria-label") ?? e.textContent)).toEqual([
    "11:00 Morning, Done", "Now 12:00", "18:00 Morning", "Often, Every 15 minutes, 47 more times today",
  ]);
  expect(week()?.textContent).toContain("1 paused routine is left out.");
  await press("Show the list");
  expect(week()).toBeNull();
  expect(root.textContent).toContain("Off");
  expect(touched(kvSet).at(-1)).toEqual([VIEW_KEY, "list"]);
});

it("opens in Week when that was the last choice, and a press opens the routine's row with its history and the focus", async () => {
  kept = "week";
  const save = vi.spyOn(api, "saveRoutine");
  await show([row("a", "Morning", { history: [rec()] }), row("b", "Evening")]);
  expect(week()).toBeTruthy();
  await press("11:00 Morning, Done");
  expect(week()).toBeNull();
  expect(root.querySelector('.rc-hist[aria-label="History of Morning"]')?.textContent).toContain("All good");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Hide history of Morning");
  expect(touched(kvSet)).toEqual([]); // the way there does not change what is remembered
  expect(save).not.toHaveBeenCalled();
});

it("a routine opened from elsewhere brings the list back, even the one that was open before", async () => {
  await show([row("a", "Morning")]);
  await press("Show history of Morning");
  await press("Week");
  await emit("command", { name: "view.params", args: { routineId: "a", tab: "routines" } });
  expect(week()).toBeNull();
  expect(button("Hide history of Morning")).toBeTruthy();
});

it("says when three start together, and opens them; shows events apart", async () => {
  await show([row("a", "One"), row("b", "Two"), row("c", "Three", { triggerOnEvent: "teamboard.task.assigned" })]);
  await press("Week");
  expect(root.querySelector(".wk-clash")?.textContent).toContain("start within five minutes of each other, at about 18:00 on 7 days this week.");
  expect(root.querySelector('section[aria-label="When something happens"]')?.textContent).toContain("Board: a task is given to a bot");
  await press("Open Two");
  expect(button("Hide history of Two")).toBeTruthy();
});

it("turned off while Week shows, the list is back; turned on, the switch is too", async () => {
  await show([row("a", "Morning")]);
  await press("Week");
  settings = {}; await emit("settings", settings);
  expect(week()).toBeNull();
  expect(root.querySelector(".wk-switch")).toBeNull();
  expect(button("Show history of Morning")).toBeTruthy();
  kept = "week"; settings = { labsRoutineWeek: true }; await emit("settings", settings);
  expect(week()).toBeTruthy();
});

it("the mark for now moves each minute while shown, rests while hidden, and today becomes tomorrow at midnight", async () => {
  await show([row("a", "Morning")]);
  await press("Week");
  await act(() => { vi.advanceTimersByTime(61_000); });
  expect(root.querySelector(".wk-now")?.textContent).toBe("Now 12:01");
  await emit("active", false);
  const before = vi.getTimerCount();
  await act(() => { vi.advanceTimersByTime(12 * 3_600_000); });
  expect(root.querySelector(".wk-now")?.textContent).toBe("Now 12:01");
  await emit("active", true);
  expect(vi.getTimerCount()).toBe(before + 1);
  expect(root.querySelector(".wk-now")?.textContent).toBe("Now 00:01");
  expect(root.querySelectorAll(".wk-date")[2]?.textContent).toBe("Sat 12 Dec");
});

it("no routines keeps the empty state with the recipes; all paused offers them too", async () => {
  await show([]);
  expect(root.querySelector(".wk-switch")).toBeNull();
  expect(button("Browse recipes")).toBeTruthy();
  await act(() => render(null, root));
  kept = "week";
  await show([row("a", "Morning", { enabled: false })]);
  expect(root.textContent).toContain("Nothing planned this week");
  await press("Browse recipes");
  expect(root.querySelector(".rc-grid")).toBeTruthy();
});
