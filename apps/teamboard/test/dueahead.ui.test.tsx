// @vitest-environment happy-dom
// Due dates ahead (Labs) on the real board: off it leaves no trace; on, a day shows only its tasks and shows them all again,
// the numbers follow the other filters, midnight moves the strip on, and it goes at once when it is turned off.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Task } from "../src/core";

const h = vi.hoisted(() => ({ request: vi.fn(), settings: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>(), set: vi.fn() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" },
  get settings() { return h.settings; },
  kv: { get: async () => undefined, set: h.set }, ui: { toast() {}, toastError() {}, openView() {} },
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const task = (id: string, due: string | null, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o,
});
let tasks: Task[] = [];
let snapshot: Record<string, unknown> | null = null;
const created: Record<string, unknown>[] = [];
const root = document.createElement("div");
document.body.append(root);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 23, 0, 0) }); // a Thursday, an hour before midnight where the test runs
  h.settings = { labsDueAhead: true }; h.set.mockResolvedValue(undefined); snapshot = null; created.length = 0;
  tasks = [task("late", "2026-12-20"), task("now", "2026-12-24"), task("x1", "2026-12-29", { assignee: "user:ana" as Task["assignee"], assigneeLabel: "Ana" }), task("x2", "2026-12-29", { column: "doing" }), task("x3", "2026-12-29"), task("ok", "2026-12-29", { column: "done" }), task("free", null)];
  h.request.mockImplementation(async (_a: string, method: string, path: string, body?: Record<string, unknown>) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true,
        columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], fields: [] },
      tasks: structuredClone(tasks), people: [], can: { write: true, columns: true },
    };
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: { id: "ana", name: "Ana" } };
    if (method === "POST" && path.endsWith("/snapshots")) { snapshot = body ?? null; return {}; }
    if (method === "POST" && path.endsWith("/tasks") && body) { created.push(body); return { task: task("made", (body.due as string | undefined) ?? null, { title: String(body.title), order: 9 }) }; }
    return {};
  });
});
afterEach(async () => { await act(() => render(null, root)); h.request.mockReset(); h.set.mockReset(); h.on.clear(); vi.useRealTimers(); });

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => {
  await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle();
};
const press = async (el: Element | null | undefined) => { if (!(el instanceof HTMLElement)) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const strip = () => root.querySelector<HTMLElement>(".due-strip");
const buttons = () => [...(strip()?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label"));
const day = (label: string) => strip()?.querySelector<HTMLButtonElement>(`button[aria-label^="${label}"]`);
const cards = () => [...root.querySelectorAll<HTMLElement>("[data-task]")].map((c) => c.dataset.task).sort().join(" ");
const byText = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const fire = async (type: string, v: unknown) => { await act(async () => { for (const fn of h.on.get(type) ?? []) fn(v); }); await settle(); };

it("leaves no trace when it is off, and is hidden when nothing is due", async () => {
  h.settings = {};
  await mount();
  expect(strip()).toBeNull();
  await act(() => render(null, root));
  h.settings = { labsDueAhead: true }; tasks = [task("free", null), task("far", "2027-06-01"), task("ok", "2026-12-24", { column: "done" })];
  await mount();
  expect(strip()).toBeNull();
});

it("says each day in words with today marked, and one sentence for the day that stands out", async () => {
  await mount();
  expect(buttons()).toEqual(["1 task past its date", "Thursday, December 24, today: 1 task due", "Tuesday, December 29: 3 tasks due"]);
  expect(strip()?.querySelectorAll("li")).toHaveLength(15);
  expect(strip()?.querySelector('[aria-current="date"]')?.textContent).toContain("Today 24");
  expect([...(strip()?.querySelectorAll("li[data-weekend] .tb-sr") ?? [])][0]?.textContent).toBe("Saturday, December 26: nothing due");
  expect(strip()?.querySelector(".due-words")?.textContent).toBe("3 tasks are due on Tuesday.");
});

it("shows only a day's open tasks, and every task again on a second press", async () => {
  await mount();
  const all = cards();
  await press(day("Tuesday"));
  expect([cards(), day("Tuesday")?.getAttribute("aria-pressed"), document.activeElement === day("Tuesday")]).toEqual(["x1 x2 x3", "true", true]);
  expect(root.querySelector(".tb-count")?.textContent).toBe("3 of 7 tasks");
  expect(root.querySelector<HTMLElement>("#tb-filters")?.hidden).toBe(true); // nothing opens under the pointer
  await press(day("1 task past"));
  expect([cards(), buttons().length]).toEqual(["late", 3]); // the other days keep their numbers
  await press(day("1 task past"));
  expect(cards()).toBe(all);
});

it("follows the other filters, keeps a pressed day that has none left, and one button brings all tasks back", async () => {
  await mount();
  await press(day("Tuesday")); await press(byText("Filters")); await press(byText("Me"));
  expect([cards(), buttons()]).toEqual(["x1", ["Tuesday, December 29: 1 task due"]]);
  const search = root.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]');
  await act(async () => { if (search) { search.value = "nothing"; search.dispatchEvent(new Event("input", { bubbles: true })); } }); await settle();
  expect([cards(), buttons()]).toEqual(["", ["Tuesday, December 29: nothing due"]]);
  await press(byText("Show all tasks"));
  expect([cards().split(" ").length, strip()?.querySelector('[aria-pressed="true"]')]).toEqual([7, null]);
});

it("gives a task added on a day that day, and names the day in a shared snapshot", async () => {
  await mount(); await press(day("Tuesday"));
  await press(root.querySelector('[aria-label="Add a task to To do"]'));
  const title = root.querySelector<HTMLInputElement>('input[aria-label="New task in To do"]');
  await act(async () => { if (title) { title.value = "Fresh"; title.dispatchEvent(new Event("input", { bubbles: true })); } });
  await press(byText("Add task"));
  expect(created).toMatchObject([{ title: "Fresh", due: "2026-12-29" }]);
  expect(cards()).toBe("made x1 x2 x3");
  await press(root.querySelector('button[aria-label="More"]')); await press(byText("Share snapshot")); await press(byText("Share snapshot"));
  expect(JSON.parse(String(snapshot?.content))).toMatchObject({ filter: { due: "2026-12-29" }, counts: { shown: 4 } });
  expect(String(snapshot?.title)).toContain("Due Dec 29");
});

it("moves on at midnight: a day that has gone by is not shown alone any more", async () => {
  const timers = vi.spyOn(window, "setTimeout");
  await mount(); await press(day("Thursday"));
  expect(timers.mock.calls.filter(([, ms]) => ms === 3_600_050)).toHaveLength(1); // looks again just after midnight by itself
  timers.mockRestore();
  expect(cards()).toBe("now");
  vi.setSystemTime(new Date(2026, 11, 25, 0, 0, 1));
  await fire("visibility", true);
  expect(strip()?.querySelector('[aria-current="date"] .tb-sr')?.textContent).toBe("Friday, December 25, today: nothing due");
  expect(buttons()[0]).toBe("2 tasks past their date");
  expect(cards().split(" ")).toHaveLength(7);
});

it("a board that stays open past midnight says what is due on the new day, with nothing else on", async () => {
  h.settings = {};
  const timers = vi.spyOn(window, "setTimeout");
  await mount();
  const midnight = timers.mock.calls.filter(([, ms]) => ms === 3_600_050).map(([fn]) => fn as () => void);
  timers.mockRestore();
  const says = (id: string) => root.querySelector(`[data-task="${id}"]`)?.textContent;
  expect(says("now")).toContain("Due today");
  vi.setSystemTime(new Date(2026, 11, 25, 0, 0, 1));
  await act(async () => { for (const fn of midnight) fn(); }); // nothing is read, and nobody touches it
  expect(says("now")).toContain("Overdue 1 day");
});

it("goes at once when it is turned off, with the day it showed, and keeps nothing", async () => {
  await mount(); await press(day("Tuesday"));
  h.settings = {}; await fire("settings", {});
  expect([strip(), cards().split(" ").length]).toEqual([null, 7]);
  h.settings = { labsDueAhead: true }; await fire("settings", h.settings);
  expect([strip()?.querySelector('[aria-pressed="true"]'), h.set.mock.calls.filter(([key]) => !/^teamboard\.(read|offline)\./.test(String(key))).length]).toEqual([null, 0]);
});

it("works beside the selection of Change several tasks", async () => {
  h.settings = { labsDueAhead: true, labsSeveralTasks: true };
  await mount(); await press(root.querySelector('[aria-label="Select Task x1"]')); await press(root.querySelector('[aria-label="Select Task now"]'));
  await press(day("Tuesday"));
  expect(root.querySelector(".sel-words")?.textContent).toBe("1 selected");
});
