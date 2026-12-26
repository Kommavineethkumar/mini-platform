// @vitest-environment happy-dom
// The week on the board (Labs) on the real board: off it is not offered; on, tasks stand on the day they are due, a move by
// key, menu or drag is the board's own date change with its undo, a slipped task is spread only after it was shown, and a
// day says what fills it. On a personal board, then on a team's.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ctx, Task } from "../src/core";
import { personalKey, type PersonalState } from "../src/personal";

const WS = "local:ws_p";
const h = vi.hoisted(() => ({
  kv: new Map<string, unknown>(), get: vi.fn(), set: vi.fn(), settings: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>(),
  actions: [] as string[], cap: vi.fn(), call: vi.fn(), toast: vi.fn(), toastError: vi.fn(), request: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main", params: undefined }, context: { workspace: "local:ws_p" }, get settings() { return h.settings; },
  kv: { get: h.get, set: h.set, delete: async (k: string) => { h.kv.delete(k); } }, ui: { toast: h.toast, toastError: h.toastError, openView: vi.fn() },
  cap: h.cap, call: h.call, portal: { request: h.request }, request: async () => ({ comments: [] }),
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: (fn: (v: boolean) => void) => { fn(true); return () => {}; }, activeInterval: () => () => {},
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const WED = "2026-12-23", THU = "2026-12-24", FRI = "2026-12-25", MON = "2026-12-28";
const VIEW = "teamboard.view.workspace";
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: personalKey(WS), workspaceId: WS, projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
const root = document.createElement("div");
document.body.append(root);
const save = (tasks: Task[]) => h.kv.set(personalKey(WS), { v: 1, seq: 50, createdAt: 1, tasks, comments: [] } satisfies PersonalState);
const stored = (id: string) => (h.kv.get(personalKey(WS)) as PersonalState).tasks.find((t) => t.id === id);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 23, 10, 0).getTime() }); // a Wednesday, ten o'clock
  h.settings = { labsWeekBoard: true }; h.kv.clear(); h.actions = [];
  h.kv.set(VIEW, { view: "week", sort: null });
  h.get.mockImplementation(async (k: string) => (h.kv.has(k) ? structuredClone(h.kv.get(k)) : undefined));
  h.set.mockImplementation(async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); });
  h.cap.mockImplementation(async (cap: string, op: string) => { if (cap === "actions.invoke" && op === "list") return { actions: h.actions.map((id) => ({ id })) }; throw new Error("compareExchange is not supported"); });
  h.call.mockImplementation(async () => ({ events: [{ title: "Dentist", start: `${THU}T09:00`, end: `${THU}T11:30` }], now: "", truncated: false }));
  save([task("old", { due: "2026-12-12" }), task("late", { due: "2026-12-22", column: "doing" }), task("now", { due: WED }), task("thu", { due: THU, order: 2 }), task("next", { due: "2026-12-29" }), task("free", { order: 3 }), task("done", { column: "done", due: "2026-12-21" })]);
});
afterEach(async () => { await act(() => render(null, root)); for (const m of [h.get, h.set, h.cap, h.call, h.toast, h.toastError, h.request]) m.mockReset(); h.on.clear(); vi.useRealTimers(); });

const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (ctx: Ctx = { workspace: WS }) => { await act(async () => render(<Board ctx={ctx} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task], .tb-empty")).toBeTruthy()); await settle(); };
const week = async (ctx?: Ctx) => { await mount(ctx); await vi.waitFor(() => expect(root.querySelector(".wk-day")).toBeTruthy()); await settle(); };
const press = async (el: Element | null | undefined) => { if (!(el instanceof HTMLElement)) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const key = async (k: string, init: KeyboardEventInit = {}, target: EventTarget = document.activeElement ?? document.body) => { await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); }); await settle(); };
const named = (name: string | RegExp) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => { const n = b.getAttribute("aria-label") ?? b.textContent?.trim() ?? ""; return typeof name === "string" ? n === name : name.test(n); });
const titles = (el: Element | null | undefined) => [...(el?.querySelectorAll(".t-title") ?? [])].map((x) => x.textContent?.replace("Task ", ""));
const day = (d: string) => root.querySelector<HTMLElement>(`[data-day="${d}"]`);
const slipped = () => root.querySelector(".wk-slipped");
const card = (id: string) => root.querySelector<HTMLElement>(`[data-task="${id}"]`);
const shown = () => [...root.querySelectorAll<HTMLElement>("[data-day]")].map((x) => x.dataset.day);
const heading = () => root.querySelector(".wk-bar h2")?.textContent;
const setSettings = async (s: Record<string, unknown>) => { h.settings = s; await act(async () => { for (const fn of h.on.get("settings") ?? []) fn(s); }); await settle(); };
const drag = async (id: string, to: Element | null | undefined) => {
  const from = card(id);
  if (!from || !to) throw new Error("nothing to drag");
  const fire = async (el: Element, type: string) => { const e = new Event(type, { bubbles: true, cancelable: true }); await act(async () => { el.dispatchEvent(e); }); return e.defaultPrevented; };
  await fire(from, "DragStart");
  const takes = await fire(to, "DragOver");
  if (takes) await fire(to, "Drop");
  await fire(from, "DragEnd"); await settle();
  return takes;
};

describe("on a personal board", () => {
  it("is not offered when it is off, and gives the board back when it is turned off", async () => {
    h.settings = {};
    await mount();
    expect([...root.querySelectorAll('[aria-label="View"] [role="tab"]')].map((x) => x.textContent?.trim())).toEqual(["Board", "Table", "Timeline", "Calendar", "Insights"]);
    expect(root.querySelectorAll(".col")).toHaveLength(3); // the week was chosen before, and its switch is off
    await setSettings({ labsWeekBoard: true });
    await vi.waitFor(() => expect(root.querySelector(".wk-day")).toBeTruthy());
    await setSettings({});
    expect([root.querySelector(".wk"), root.querySelectorAll(".col").length]).toEqual([null, 3]);
    expect(h.call).not.toHaveBeenCalled();
  });

  it("lays the week out, and folds what is over and what is not on these days", async () => {
    await week();
    expect([heading(), root.querySelector(".wk-range")?.textContent]).toEqual(["This week", "Dec 21 to 25 · 1 of 3 done"]);
    expect([titles(slipped()), shown(), titles(day(WED)), titles(day(THU))]).toEqual([["old", "late"], [WED, THU, FRI], ["now"], ["thu"]]);
    expect(day(WED)?.getAttribute("aria-label")).toBe("Wednesday, December 23, today, 1 task");
    expect(card("late")?.querySelector(".wk-status")?.textContent).toBe("Doing");
    expect([titles(root).includes("free"), named("Add a task for Friday")?.textContent?.trim(), named("Add a task for Thursday")?.textContent?.trim()]).toEqual([false, "Add a task for Friday", "Add task"]);
    await press(named(/^Not on these days: No date 1 · Later 1/));
    expect(titles(root.querySelector(".wk-rest"))).toEqual(["free", "next"]);
    await press(named(/^Days that are over: Mon to Tue · 1 done/));
    expect(shown()).toEqual(["2026-12-21", "2026-12-22", WED, THU, FRI]);
    expect(titles(day("2026-12-21"))).toEqual(["done"]);
    await press(named("Weekend"));
    expect(shown().at(-1)).toBe("2026-12-27");
    expect(h.kv.get("teamboard.week")).toEqual({ v: 1, weekend: true });
  });

  it("goes to other weeks by button and key, and v goes round all four views", async () => {
    await week();
    await press(named("Week after"));
    expect([heading(), shown()[0], titles(slipped()), titles(day("2026-12-29"))]).toEqual(["Next week", MON, ["old", "late"], ["next"]]);
    await key("w", {}, document.body);
    expect(heading()).toBe("This week");
    await key(",", {}, document.body);
    expect([heading(), titles(slipped()), named(/^Add a task for/)]).toEqual(["Last week", ["old", "late"], undefined]);
    await key(",", {}, document.body);
    expect(titles(slipped())).toEqual(["late"]); // the other stands on its own day there
    expect(titles(day("2026-12-12"))).toEqual(["old"]);
    card("old")?.focus();
    await key(",");
    expect(document.activeElement).toBe(root.querySelector(".wk-bar h2")); // its card is not on that week, and the search does not take the next key
    await key("v", {}, document.body);
    expect(root.querySelector(".wk")).toBeNull();
    expect((h.kv.get(VIEW) as { view: string }).view).toBe("board");
  });

  it("moves a card by a day with Alt and an arrow, keeps the keyboard on it, and takes several steps back at once", async () => {
    await week();
    card("thu")?.focus();
    await key("ArrowRight", { altKey: true });
    expect([stored("thu")?.due, document.activeElement === card("thu")]).toEqual([FRI, true]);
    await key("ArrowRight", { altKey: true });
    expect([stored("thu")?.due, heading(), document.activeElement === card("thu")]).toEqual([MON, "Next week", true]);
    await key("z");
    expect(stored("thu")?.due).toBe(THU);
    await key("w", {}, document.body);
    card("now")?.focus();
    await key("ArrowLeft", { altKey: true });
    expect(stored("now")?.due).toBe(WED); // never to a day that is over
    card("old")?.focus();
    await key("ArrowRight", { altKey: true });
    expect(stored("old")?.due).toBe(WED);
    await key("ArrowRight");
    expect(document.activeElement).toBe(card("thu")); // plain arrows go from card to card
  });

  it("names the days in a menu, and taking the date off has an undo too", async () => {
    await week();
    await press(named("Move Task thu to another day"));
    expect([...document.querySelectorAll('[role^="menuitem"] .t')].map((x) => x.textContent)).toEqual(["Today, Wed, Dec 23", "Tomorrow, Thu, Dec 24", "Friday, Fri, Dec 25", "Next week, Mon, Dec 28", "Pick a date…", "No date"]);
    await press([...document.querySelectorAll('[role^="menuitem"]')].at(-1));
    expect(stored("thu")?.due).toBeNull();
    expect(root.querySelector(".tb-undo")?.textContent).toContain("No due date");
    await press(named(/^Undo/));
    expect(stored("thu")?.due).toBe(THU);
  });

  it("takes a dragged card on a day ahead, not on one that is over, and off its date in the drawer", async () => {
    await week();
    expect(await drag("old", day(FRI))).toBe(true);
    expect([stored("old")?.due, titles(day(FRI))]).toEqual([FRI, ["old"]]);
    await press(named(/^Days that are over/));
    expect(await drag("old", day("2026-12-21"))).toBe(false);
    expect(await drag("thu", root.querySelector(".wk-rail-rest"))).toBe(true);
    expect([stored("old")?.due, stored("thu")?.due]).toEqual([FRI, null]);
  });

  it("moves the whole selection when one of it is dropped", async () => {
    h.settings = { labsWeekBoard: true, labsSeveralTasks: true };
    await week();
    for (const id of ["old", "late"]) await act(async () => { card(id)?.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true })); });
    await settle();
    await drag("late", day(FRI));
    await vi.waitFor(() => expect([stored("old")?.due, stored("late")?.due]).toEqual([FRI, FRI]));
    await settle();
    expect(root.querySelector(".sel-bar")?.textContent).toContain("2 tasks are due Dec 25 now.");
    await key("z", {}, document.body);
    await vi.waitFor(() => expect([stored("old")?.due, stored("late")?.due]).toEqual(["2026-12-12", "2026-12-22"]));
  });

  it("adds a task to the day it is asked for, and New task goes to today", async () => {
    await week();
    await press(named("Add a task for Friday"));
    const write = async (words: string) => { const box = day(document.activeElement?.closest<HTMLElement>("[data-day]")?.dataset.day ?? "")?.querySelector("input"); if (!box) throw new Error("no field"); await act(async () => { box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); }); };
    await write("Thank the speakers");
    await press(named("Week after"));
    expect([heading(), h.toast.mock.calls.at(-1)?.[0]]).toEqual(["This week", "Finish this task draft or choose Close first."]);
    await key("Enter", {}, day(FRI)?.querySelector("input") ?? document.body);
    expect((h.kv.get(personalKey(WS)) as PersonalState).tasks.at(-1)).toMatchObject({ title: "Thank the speakers", due: FRI, column: "todo" });
    await press([...(day(FRI)?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Close"));
    await key("c", {}, document.body);
    expect(day(WED)?.querySelector("input")).toBeTruthy();
  });

  it("shows where slipped tasks would go before anything changes, then moves them with one press and one undo", async () => {
    await week();
    await press(named("Spread over this week"));
    expect(root.querySelector(".wk-note")?.textContent).toContain("2 tasks would move: 1 tomorrow, 1 on Friday. Nothing has changed yet.");
    expect([stored("old")?.due, stored("late")?.due, root.querySelectorAll("[data-proposed]").length]).toEqual(["2026-12-12", "2026-12-22", 2]);
    expect(document.activeElement?.textContent).toBe("Move 2 tasks");
    const onFriday = [...(day(FRI)?.querySelectorAll<HTMLElement>("[data-task]") ?? [])][0];
    onFriday?.focus();
    await key("ArrowLeft", { altKey: true });
    expect([titles(day(FRI)), titles(day(THU)).length, stored("old")?.due]).toEqual([[], 3, "2026-12-12"]);
    await key("Escape", {}, document.body);
    expect([titles(slipped()), root.querySelector(".wk-note")]).toEqual([["old", "late"], null]);
    await press(named("Spread over this week"));
    await press(named("Move 2 tasks"));
    expect([stored("old")?.due, stored("late")?.due].sort()).toEqual([THU, FRI]);
    expect([root.querySelector(".wk-note")?.textContent, slipped(), document.activeElement?.textContent]).toEqual([expect.stringContaining("2 tasks have a new day now."), null, "Undo"]);
    // one that changed since stays, and is named
    const state = h.kv.get(personalKey(WS)) as PersonalState;
    h.kv.set(personalKey(WS), { ...state, tasks: state.tasks.map((t) => (t.id === "old" ? { ...t, due: "2027-01-08", updatedAt: Date.now() + 5_000 } : t)) });
    await key("z", {}, document.body);
    expect([stored("old")?.due, stored("late")?.due]).toEqual(["2027-01-08", "2026-12-22"]);
    expect(root.querySelector(".wk-note")?.textContent).toContain("“Task old” has changed since, so it was left as it is.");
  });

  it("says what fills a day: tasks, their time, events by their length alone, and what is too much", async () => {
    h.settings = { labsWeekBoard: true, labsPlanToday: true }; h.actions = ["schedule.events.list.v1"];
    h.kv.set("teamboard.today.workspace", { v: 1, days: { [WED]: { picks: [{ id: "now", minutes: 90 }, { id: "f1", minutes: 30 }] } } });
    save([task("now", { due: WED }), ...["f1", "f2", "f3", "f4"].map((id) => task(id, { due: FRI }))]);
    await week();
    expect(h.call).toHaveBeenCalledWith("schedule.events.list.v1", { from: WED, to: "2026-12-27", limit: 100 });
    expect([day(WED)?.querySelector(".wk-sub")?.textContent, day(THU)?.querySelector(".wk-sub")?.textContent, day(FRI)?.querySelector(".wk-sub")?.textContent]).toEqual(["1 task · 1 hr 30 min", "Events take 2 hr 30 min", "4 tasks · at least 30 min"]);
    expect(day(FRI)?.querySelector(".wk-full")?.textContent).toContain("Fuller than the other days");
    expect(root.textContent).not.toContain("Dentist");
  });

  it("draws a long Slipped a part at a time, and spreads all of it", async () => {
    save(Array.from({ length: 60 }, (_, i) => task(`s${i}`, { due: "2026-12-10", order: i })));
    await week();
    expect([titles(slipped()).length, slipped()?.querySelector("h3")?.textContent]).toEqual([40, "Slipped 60"]);
    await press(named("Show 20 more"));
    expect(titles(slipped())).toHaveLength(60);
    await press(named("Spread over this week"));
    expect(named("Move 60 tasks")).toBeTruthy();
  });

  it("filters as the board does, and says once that nothing matches", async () => {
    await week();
    const search = root.querySelector<HTMLInputElement>('input[type="search"]');
    const look = async (words: string) => { await act(async () => { if (search) { search.value = words; search.dispatchEvent(new Event("input", { bubbles: true })); } }); await settle(); };
    await look("late");
    expect([titles(root.querySelector(".wk")), root.querySelector(".tb-count")?.textContent]).toEqual([["late"], "1 of 7 tasks"]);
    await look("nowhere");
    expect(root.querySelector(".tb-nomatch")?.textContent).toContain("No tasks match “nowhere”.");
  });

  it("shows one day at a time in a narrow pane, with the days on a strip", async () => {
    const was = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes("700px"), addEventListener() {}, removeEventListener() {} })) as never;
    try {
      await week();
      expect([...root.querySelectorAll(".wk-tab")].map((x) => x.getAttribute("aria-label"))).toEqual(["Slipped, 2 tasks", "Monday, 0 tasks", "Tuesday, 0 tasks", "Today, Wednesday, 1 task", "Thursday, 1 task", "Friday, 0 tasks", "No date and other weeks, 2 tasks"]);
      expect(shown()).toEqual([WED]);
      card("now")?.focus();
      await key("ArrowRight", { altKey: true });
      expect([shown(), stored("now")?.due, document.activeElement === card("now")]).toEqual([[THU], THU, true]);
      await press(named("No date and other weeks, 2 tasks"));
      expect([shown(), titles(root.querySelector(".wk-rest"))]).toEqual([[], ["free", "next"]]);
    } finally { window.matchMedia = was; }
  });
});

describe("on a team's board", () => {
  const ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
  let tasks: Task[] = [], write = true, conflict: string | null = null;
  const mine = (id: string, o: Partial<Task> = {}) => task(id, { boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", assignee: "user:ana" as Task["assignee"], assigneeLabel: "Ana", ...o });
  beforeEach(() => {
    write = true; conflict = null;
    h.kv.set("teamboard.view.prj_1", { view: "week", sort: null });
    tasks = [mine("late", { due: "2026-12-21" }), mine("later", { due: "2026-12-22" }), mine("hers", { due: "2026-12-20", assignee: "user:zoe" as Task["assignee"], assigneeLabel: "Zoe" }), mine("nobody", { due: "2026-12-20", assignee: null, assigneeLabel: null }), mine("thu", { due: THU })];
    h.request.mockImplementation(async (_a: string, method: string, path: string, body?: { due?: string | null; base?: { due?: unknown } }) => {
      const at = path.replace(/^\//, "");
      if (method === "GET" && at.endsWith("/board")) return {
        board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }], fields: [] },
        tasks: structuredClone(tasks), people: [{ id: "ana", name: "Ana", email: "", role: "member" }, { id: "zoe", name: "Zoe", email: "", role: "member" }], can: { write, columns: false },
      };
      if (method === "GET" && at.includes("/milestones")) return { milestones: [] };
      if (method === "GET" && at === "me") return { user: { id: "ana", name: "Ana" } };
      const cur = tasks.find((t) => at === `tasks/${t.id}`);
      if (method === "PATCH" && cur) {
        if (conflict === cur.id) throw Object.assign(new Error("Zoe changed this task."), { code: "conflict", detail: { reason: "field_conflict" } });
        Object.assign(cur, { due: body?.due ?? null, updatedAt: cur.updatedAt + 1 });
        return { task: structuredClone(cur) };
      }
      return {};
    });
  });
  const patches = () => h.request.mock.calls.filter(([, method]) => method === "PATCH");

  it("sends what the task was with each move, and shows the teammate's date when theirs came first", async () => {
    await week(ctx);
    card("thu")?.focus();
    await key("ArrowRight", { altKey: true });
    expect(patches()[0]?.[3]).toMatchObject({ due: FRI });
    expect(tasks.find((t) => t.id === "thu")?.due).toBe(FRI);
    conflict = "thu"; tasks = tasks.map((t) => (t.id === "thu" ? { ...t, due: "2026-12-30", updatedAt: 9 } : t));
    await key("ArrowLeft", { altKey: true });
    expect(tasks.find((t) => t.id === "thu")?.due).toBe("2026-12-30");
    expect(h.toastError).toHaveBeenCalled();
    await vi.waitFor(() => expect(titles(day(FRI))).toEqual([]));
    expect(titles(day(THU))).toEqual([]);
  });

  it("spreads my tasks and those nobody has, leaves a teammate's alone, and one changed meanwhile", async () => {
    await week(ctx);
    expect(titles(slipped())).toEqual(["hers", "nobody", "late", "later"]);
    await press(named("Spread over this week"));
    expect([titles(slipped()), root.querySelector(".wk-note")?.textContent]).toEqual([["hers"], expect.stringContaining("1 that is with someone else stays in Slipped.")]);
    tasks = tasks.map((t) => (t.id === "late" ? { ...t, due: "2026-12-30", updatedAt: 9 } : t));
    await press(named("Move 3 tasks"));
    expect(patches()).toHaveLength(2);
    expect(tasks.find((t) => t.id === "late")?.due).toBe("2026-12-30");
    expect(root.querySelector(".wk-note")?.textContent).toContain("2 tasks have a new day now. 1 was left as it was.");
    expect(root.querySelector(".wk-notes")?.textContent).toContain("“Task late” was changed a moment ago");
  });

  it("lets someone who can only look see the week without the moves", async () => {
    write = false;
    await week(ctx);
    expect([titles(day(THU)), named(/^(Move|Add a task|Spread)/), card("thu")?.getAttribute("aria-keyshortcuts"), day(FRI)?.textContent]).toEqual([["thu"], undefined, null, expect.stringContaining("Nothing due")]);
    card("thu")?.focus();
    await key("ArrowRight", { altKey: true });
    expect(patches()).toEqual([]);
  });
});
