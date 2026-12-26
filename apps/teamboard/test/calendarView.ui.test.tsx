// @vitest-environment happy-dom
// The calendar on the real board: a tab beside the others, a task moved by key and by dragging with the board's own undo, the tasks
// without a date, a day with more than fits, a new task on a day, and what somebody who can only look, or has a slim pane, gets.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Ctx, Milestone, Task } from "../src/core";
import { CalendarView, type CalendarViewProps } from "../src/CalendarView";
import { personalKey, type PersonalState } from "../src/personal";

const WS = "local:ws_c", VIEW = "teamboard.view.workspace";
const h = vi.hoisted(() => ({ kv: new Map<string, unknown>(), settings: {} as Record<string, unknown>, toast: vi.fn(), toastError: vi.fn() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main", params: undefined }, context: { workspace: "local:ws_c" }, get settings() { return h.settings; },
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); } },
  ui: { toast: h.toast, toastError: h.toastError, openView: vi.fn(), setTitle() {} }, cap: async (c: string, op: string) => { if (c === "actions.invoke" && op === "list") return { actions: [] }; throw Object.assign(new Error("no"), { code: "unsupported" }); },
  call: async () => ({}), request: async () => ({ comments: [] }), on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {},
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));
import { Board } from "../src/Board";

const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: personalKey(WS), workspaceId: WS, projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
const root = document.createElement("div");
document.body.append(root);
const must = <T,>(v: T | null | undefined, what = "it"): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const save = (tasks: Task[]) => h.kv.set(personalKey(WS), { v: 1, seq: 50, createdAt: 1, tasks, comments: [] } satisfies PersonalState);
const stored = () => (h.kv.get(personalKey(WS)) as PersonalState).tasks;
const due = (id: string) => stored().find((t) => t.id === id)?.due;
const board = async (tasks: Task[], view: object = { view: "calendar", sort: null }) => {
  save(tasks); h.kv.set(VIEW, view);
  await act(async () => render(<Board ctx={{ workspace: WS } as Ctx} />, root));
  await vi.waitFor(() => expect(root.querySelector(".cal-day, .col")).toBeTruthy()); await settle();
};
const day = (d: string) => must(root.querySelector<HTMLElement>(`[data-day="${d}"]`), d);
const chip = (id: string) => must(root.querySelector<HTMLElement>(`.cal [data-task="${id}"]`), id);
const on = (id: string) => chip(id).closest<HTMLElement>("[data-day]")?.dataset.day ?? "none";
const key = async (k: string, init: KeyboardEventInit = {}, el: EventTarget = document.activeElement ?? document.body) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); }); await settle(); };
const press = async (el: Element | null | undefined) => { const b = must(el) as HTMLElement; await act(async () => { b.focus(); b.click(); }); await settle(); };
const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const month = () => root.querySelector(".cal-bar h2")?.textContent;
const box = (el: Element, left: number, top: number, width: number, height: number) => { el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect; };
const point = async (el: EventTarget, type: string, x: number, y: number, pointerType = "mouse") => { await act(async () => { el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: x, clientY: y, pointerType })); }); };

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 23, 10, 0).getTime() }); h.kv.clear(); h.settings = {}; });
afterEach(async () => { await act(() => render(null, root)); h.toast.mockReset(); h.toastError.mockReset(); vi.useRealTimers(); });

it("is a tab beside the others and is there the next time, by month or by week", async () => {
  await board([task("a", { due: "2026-12-24" }), task("b")], { view: "board", sort: null });
  await press([...root.querySelectorAll('[aria-label="View"] [role="tab"]')].find((t) => t.textContent?.trim() === "Calendar"));
  await vi.waitFor(() => expect(root.querySelector(".cal")).toBeTruthy());
  expect([month(), on("a"), on("b"), day("2026-12-23").getAttribute("aria-current")]).toEqual(["December 2026", "2026-12-24", "none", "date"]);
  await press([...root.querySelectorAll('[aria-label="Show"] button')].find((b) => b.textContent === "Week"));
  expect([root.querySelectorAll("[data-day]").length, chip("a").className]).toEqual([7, "cal-card"]);
  expect(h.kv.get(VIEW)).toMatchObject({ view: "calendar", calendar: { mode: "week" } });
});

it("leaves its own week out while the Week view is on", async () => {
  h.settings = { labsWeekBoard: true };
  await board([task("a", { due: "2026-12-24" })], { view: "calendar", sort: null, calendar: { mode: "week" } });
  expect([root.querySelector('[aria-label="Show"]'), root.querySelectorAll("[data-day]").length]).toEqual([null, 35]);
});

it("moves a task with Alt and an arrow, goes with it into the next month, and Z takes it back", async () => {
  await board([task("a", { due: "2026-12-30" })]);
  chip("a").focus();
  await key("ArrowRight", { altKey: true });
  expect([due("a"), document.activeElement === chip("a")]).toEqual(["2026-12-31", true]);
  await key("ArrowDown", { altKey: true });
  expect([due("a"), month(), document.activeElement === chip("a")]).toEqual(["2027-01-07", "January 2027", true]);
  await key("z");
  expect(due("a")).toBe("2026-12-30"); // one change, however many days it took
});

it("goes from day to day with the arrows, and into a day and out of it", async () => {
  await board([task("a", { due: "2026-12-24" }), task("b", { due: "2026-12-24", order: 1 })]);
  day("2026-12-23").focus();
  await key("ArrowRight");
  expect(document.activeElement).toBe(day("2026-12-24"));
  await key("Enter"); await key("ArrowDown");
  expect((document.activeElement as HTMLElement).dataset.task).toBe("b");
  await key("Escape");
  expect(document.activeElement).toBe(day("2026-12-24"));
  await key("PageDown");
  expect([month(), document.activeElement === day("2027-01-24")]).toEqual(["January 2027", true]);
  await key("t");
  expect([month(), document.activeElement === day("2026-12-23")]).toEqual(["December 2026", true]);
  await key(",", {}, document.body);
  expect(month()).toBe("November 2026");
});

it("drags a task to another day and off its date, and lets go of it with Escape", async () => {
  await board([task("a", { due: "2026-12-24" }), task("b")]);
  const place = () => { box(must(root.querySelector(".cal-main")), 0, 0, 700, 500); box(day("2026-12-29"), 100, 400, 100, 80); box(must(root.querySelector("[data-none]")), 720, 0, 200, 500); };
  place();
  await point(chip("a"), "pointerdown", 10, 10); await point(window, "pointermove", 150, 440);
  expect([day("2026-12-29").hasAttribute("data-over"), root.querySelector(".cal-ghost")?.textContent]).toEqual([true, expect.stringContaining("Task a")]);
  await key("Escape", {}, window);
  await point(window, "pointerup", 150, 440); await settle();
  expect([due("a"), root.querySelector(".cal-ghost")]).toEqual(["2026-12-24", null]);
  await point(chip("a"), "pointerdown", 10, 10); await point(window, "pointermove", 150, 440); await point(window, "pointerup", 150, 440); await settle();
  expect([due("a"), on("a")]).toEqual(["2026-12-29", "2026-12-29"]);
  place();
  await point(chip("a"), "pointerdown", 110, 410); await point(window, "pointermove", 800, 100); await point(window, "pointerup", 800, 100); await settle();
  expect([due("a"), on("a")]).toEqual([null, "none"]);
  await key("z", {}, document.body);
  expect(due("a")).toBe("2026-12-24"); // moved twice one after the other: one change, back to where it was
  await point(chip("b"), "pointerdown", 10, 10, "touch"); await point(window, "pointermove", 150, 440, "touch");
  expect(root.querySelector(".cal-ghost")).toBeNull(); // a finger scrolls
});

it("says how many more a full day has, and opens the whole day", async () => {
  await board(["a", "b", "c", "d", "e"].map((id, order) => task(id, { due: "2026-12-24", order })));
  const more = must(day("2026-12-24").querySelector<HTMLElement>(".cal-more"));
  expect([more.textContent, more.getAttribute("aria-label"), day("2026-12-24").querySelectorAll("[data-task]").length]).toEqual(["3 more", "3 more on Thu, Dec 24", 2]);
  await press(more);
  const all = must(document.querySelector(".cal-whole"));
  expect(all.querySelectorAll("[data-task]")).toHaveLength(5);
  await press(all.querySelector('[data-task="e"]'));
  expect([document.querySelector(".cal-whole"), must(document.querySelector<HTMLInputElement>('[role="dialog"] input, [role="dialog"] textarea')).value]).toEqual([null, "Task e"]);
});

it("adds a task on the day that was pressed, and again on an empty day with Enter", async () => {
  await board([task("a", { due: "2026-12-24" })]);
  const type = async (words: string) => { const i = must(root.querySelector<HTMLInputElement>('.cal-add input[aria-label^="New task in"]')); await act(async () => { i.value = words; i.dispatchEvent(new Event("input", { bubbles: true })); }); await key("Enter", {}, i); };
  await press(named("Add a task on Tue, Dec 29"));
  expect(day("2026-12-29").hasAttribute("data-adding")).toBe(true);
  await type("Call the printer");
  expect(stored().find((t) => t.title === "Call the printer")?.due).toBe("2026-12-29");
  await key("Escape", {}, must(root.querySelector(".cal-add input")));
  day("2026-12-15").focus();
  await key("Enter"); await type("Pack");
  expect(stored().find((t) => t.title === "Pack")?.due).toBe("2026-12-15");
});

it("folds the tasks without a date, shows the way to a month that has some, and keeps to the filters", async () => {
  await board([task("a", { due: "2026-10-05" }), task("b"), task("z", { column: "done" })]);
  expect(root.querySelector(".cal-hint")?.textContent).toBe("Nothing in December. Go to Oct 5");
  expect(must(named("1 overdue earlier"))).toBeTruthy();
  await press(named("Fold the tasks without a date"));
  expect([root.querySelector(".cal-tray"), root.querySelector(".cal-rail")?.textContent, h.kv.get(VIEW)]).toEqual([null, "No date · 1", expect.objectContaining({ calendar: { folded: true } })]);
  await press(named("Go to Oct 5"));
  expect([month(), on("a")]).toEqual(["October 2026", "2026-10-05"]);
  const find = must(root.querySelector<HTMLInputElement>('input[type="search"]'));
  await act(async () => { find.value = "nothing like it"; find.dispatchEvent(new Event("input", { bubbles: true })); }); await settle();
  expect(root.querySelector(".cal")?.textContent).toContain("Show all tasks");
});

const base = (o: Partial<CalendarViewProps> = {}): CalendarViewProps => ({
  tasks: [task("a", { due: "2026-12-24" }), task("b", { due: "2026-12-22" })], milestones: [{ id: "m", title: "Beta", dueDate: "2026-12-24", status: "open" } as Milestone], columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }], doneColumn: "done",
  today: "2026-12-23", selected: null, canWrite: true, view: "", mode: "month", onMode: () => {}, folded: false, onFolded: () => {}, msTitles: new Map(), onOpen: () => {}, onOpenMilestone: () => {}, onMenu: () => {}, onMove: async () => undefined,
  onSuperseded: () => {}, adding: null, onAdd: () => {}, addForm: () => null, leaveAdd: () => true, covered: false, planKey: false, say: () => {}, ...o,
});
const alone = async (o: Partial<CalendarViewProps>) => { await act(async () => render(<CalendarView {...base(o)} />, root)); await settle(); };

it("offers nothing to change to somebody who can only look", async () => {
  const onMove = vi.fn(async () => undefined), onAdd = vi.fn(), onOpen = vi.fn(), onOpenMilestone = vi.fn();
  await alone({ canWrite: false, onMove, onAdd, onOpen, onOpenMilestone });
  expect(root.querySelector(".cal-plus")).toBeNull();
  chip("a").focus(); await key("ArrowRight", { altKey: true }); day("2026-12-15").focus(); await key("Enter"); await press(day("2026-12-16"));
  expect([onMove.mock.calls.length, onAdd.mock.calls.length]).toEqual([0, 0]);
  await press(chip("a")); await press(root.querySelector(".cal-ms"));
  expect([onOpen.mock.calls.length, onOpenMilestone.mock.calls.length, chip("b").getAttribute("aria-label")]).toEqual([1, 1, expect.stringMatching(/overdue|yesterday/i)]);
});

it("leaves a task where a teammate put it while it was dragged, and turns the page for one held over the arrow", async () => {
  const onMove = vi.fn(async () => undefined), onSuperseded = vi.fn();
  await alone({ onMove, onSuperseded });
  box(must(root.querySelector(".cal-main")), 0, 0, 700, 500); box(day("2026-12-29"), 100, 400, 100, 80);
  await point(chip("a"), "pointerdown", 10, 10); await point(window, "pointermove", 150, 440);
  await alone({ onMove, onSuperseded, tasks: [task("a", { due: "2026-12-26" })] });
  await point(window, "pointerup", 150, 440); await settle();
  expect([onMove.mock.calls.length, onSuperseded.mock.calls.length]).toEqual([0, 1]);
  box(must(root.querySelector('[data-turn="next"]')), 600, 0, 40, 28);
  await point(chip("a"), "pointerdown", 10, 100); await point(window, "pointermove", 610, 10);
  await act(async () => { await new Promise((r) => setTimeout(r, 650)); });
  expect(month()).toBe("January 2027");
  await point(window, "pointerup", 610, 10);
  expect(onMove).not.toHaveBeenCalled();
});

it("writes the chosen day out under small days in a slim pane", async () => {
  const onAdd = vi.fn(), onMenu = vi.fn();
  await alone({ narrow: true, onAdd, onMenu, tasks: [task("a", { due: "2026-12-24" }), task("n")] });
  expect([root.querySelector(".cal-day [data-task]"), root.querySelector(".cal-list h3")?.textContent, root.querySelector(".cal-none")?.textContent]).toEqual([null, "Today, Wed, Dec 23", "Nothing on today."]);
  await press(day("2026-12-24"));
  expect([root.querySelector(".cal-list [data-task]")?.getAttribute("data-task"), root.querySelector(".cal-list")?.textContent]).toEqual(["a", expect.stringContaining("Beta")]);
  await press(named("Move Task a, or change it")); await press(named("Add a task on Thu, Dec 24"));
  expect([onMenu.mock.calls[0]?.[0], onAdd.mock.calls, root.querySelector(".cal-tray [data-task]")?.getAttribute("data-task")]).toEqual(["a", [["2026-12-24"]], "n"]);
});
