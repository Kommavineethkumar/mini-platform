// @vitest-environment happy-dom
// Plan today (Labs) on the real board: off it leaves no trace; on, T or More opens it, slipped tasks are added or moved with
// the board's own saves and an undo, today is put in order and kept on this device alone, Schedule and Focus are asked for
// only when they are here, and the board says in one line how today goes. On a personal board, then on a team's.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { moment } from "./freshAsks";
import type { Ctx, Task } from "../src/core";
import { personalKey, type PersonalState } from "../src/personal";
import type { Kept } from "../src/todayPicks";

const WS = "local:ws_p";
const h = vi.hoisted(() => ({
  kv: new Map<string, unknown>(), get: vi.fn(), set: vi.fn(), settings: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>(),
  actions: [] as string[], cap: vi.fn(), call: vi.fn(), openView: vi.fn(), toast: vi.fn(), toastError: vi.fn(), intent: vi.fn(), request: vi.fn(), params: undefined as unknown, invoke: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  invokeOrWait: (await import("./waits")).overInvoke(h.invoke),
  view: { id: "main", get params() { return h.params; } }, context: { workspace: "local:ws_p" }, get settings() { return h.settings; },
  kv: { get: h.get, set: h.set, delete: async (k: string) => { h.kv.delete(k); } }, ui: { toast: h.toast, toastError: h.toastError, openView: h.openView },
  cap: h.cap, call: h.call, invoke: h.invoke, intents: { send: h.intent }, portal: { request: h.request }, request: async () => ({ comments: [] }),
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: (fn: (v: boolean) => void) => { fn(true); return () => {}; }, activeInterval: () => () => {},
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";
import { answer } from "./waits";

const NOW = new Date(2026, 11, 24, 14, 30).getTime(), DAY = "2026-12-24"; // a Thursday, half past two
const KEY = "teamboard.today.workspace";
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: personalKey(WS), workspaceId: WS, projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
const root = document.createElement("div");
document.body.append(root);
const save = (tasks: Task[]) => h.kv.set(personalKey(WS), { v: 1, seq: 50, createdAt: 1, tasks, comments: [] } satisfies PersonalState);
const stored = (id: string) => (h.kv.get(personalKey(WS)) as PersonalState).tasks.find((t) => t.id === id);
const kept = (key = KEY) => (h.kv.get(key) as Kept | undefined)?.days;
const picked = (day = DAY) => kept()?.[day]?.picks.map((p) => p.id);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  h.settings = { labsPlanToday: true }; h.kv.clear(); h.actions = []; h.params = undefined;
  h.get.mockImplementation(async (k: string) => (h.kv.has(k) ? structuredClone(h.kv.get(k)) : undefined));
  h.set.mockImplementation(async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); });
  h.cap.mockImplementation(async (cap: string, op: string) => { if (cap === "actions.invoke" && op === "list") return { actions: h.actions.map((id) => ({ id })) }; throw new Error("compareExchange is not supported"); });
  h.call.mockImplementation(async () => ({ events: [], now: "", truncated: false }));
  h.intent.mockImplementation(async () => ({ ok: true, handler: "dev.mini.focus", output: { session: { status: "active" } } }));
  save([task("old", { due: "2026-12-12" }), task("late", { due: "2026-12-23", column: "doing" }), task("now", { due: DAY }), task("week", { due: "2026-12-28", order: 2 }), task("free", { order: 3 }), task("done", { column: "done" })]);
});
afterEach(async () => { await act(() => render(null, root)); for (const m of [h.get, h.set, h.cap, h.call, h.openView, h.toast, h.toastError, h.intent, h.request, h.invoke]) m.mockReset(); h.on.clear(); vi.useRealTimers(); });

const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (ctx: Ctx = { workspace: WS }) => { await act(async () => render(<Board ctx={ctx} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task], .tb-empty")).toBeTruthy()); await settle(); };
const close = async () => { await act(() => render(null, root)); await settle(); };
const press = async (el: Element | null | undefined) => { if (!(el instanceof HTMLElement)) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const key = async (k: string, target: EventTarget = document.activeElement ?? document.body, init: KeyboardEventInit = {}) => { await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); }); await settle(); };
const plan = () => root.querySelector<HTMLElement>('[role="dialog"][aria-label="Plan today"]');
const open = async () => { await key("t", document.body); await vi.waitFor(() => expect(plan()).toBeTruthy()); await settle(); };
const named = (name: string | RegExp) => [...document.querySelectorAll<HTMLElement>("button, select")].find((b) => { const n = b.getAttribute("aria-label") ?? b.textContent?.trim() ?? ""; return typeof name === "string" ? n === name : name.test(n); });
const group = (title: string) => [...(plan()?.querySelectorAll<HTMLElement>(".pt-group") ?? [])].find((g) => g.getAttribute("aria-label") === title);
const titles = (el: Element | null | undefined) => [...(el?.querySelectorAll(".pt-t") ?? [])].map((x) => x.textContent);
const sentence = () => plan()?.querySelector(".pt-fit")?.textContent;
const line = () => root.querySelector<HTMLElement>(".pt-line");
const setSettings = async (s: Record<string, unknown>) => { h.settings = s; await act(async () => { for (const fn of h.on.get("settings") ?? []) fn(s); }); await settle(); };
const day = async (el: Element | null | undefined, value: string) => { if (!(el instanceof HTMLInputElement)) throw new Error("no field"); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };

describe("on a personal board", () => {
  it("leaves no trace and reads nothing when it is off, and goes at once when it is turned off", async () => {
    h.settings = {};
    await mount(); await key("t", document.body);
    expect(plan()).toBeNull();
    await press(named("More"));
    expect(named(/^Plan today/)).toBeUndefined();
    await key("Escape");
    expect(h.get.mock.calls.some(([k]) => k === KEY)).toBe(false);
    await setSettings({ labsPlanToday: true });
    await open(); await press(named("Add Task old to Today"));
    await setSettings({});
    expect([plan(), line()]).toEqual([null, null]);
  });

  it("lists what slipped first, and adding from there moves the keyboard on", async () => {
    await mount(); await press(named("More")); await press(named(/^Plan today/));
    await vi.waitFor(() => expect(plan()).toBeTruthy());
    expect([...(plan()?.querySelectorAll(".pt-choose h3") ?? [])].map((x) => x.textContent)).toEqual(["Slipped 2", "Due today 1", "Due in the next 7 days 1"]);
    expect(titles(group("Slipped"))).toEqual(["Task old", "Task late"]);
    expect(group("Slipped")?.textContent).toContain("Was due Dec 12 · To do");
    expect(named(/^Everything else/)?.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Add Task old to Today");
    await press(document.activeElement);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Add Task late to Today");
    await press(document.activeElement); await press(document.activeElement);
    expect(picked()).toEqual(["old", "late", "now"]);
    expect(sentence()).toBe("3 tasks, 1 hr 30 min.");
    expect(group("Slipped")).toBeUndefined();
    expect(named("Put it in my schedule")).toBeUndefined(); // no Schedule here
    expect(h.call).not.toHaveBeenCalled();
    expect(stored("old")?.due).toBe("2026-12-12"); // picking changes nothing on the board
    await key("Escape");
    expect(plan()).toBeNull();
    expect(line()?.textContent).toBe("Today: 0 of 3 done·Next: Task old");
    await press(line());
    expect(plan()).toBeTruthy();
  });

  it("gives a slipped task a new date from its row, says so there, and takes it back", async () => {
    await mount(); await open();
    await press(named("Move the date of Task late"));
    expect([...document.querySelectorAll('[role="menuitem"] .t')].map((x) => x.textContent)).toEqual(["Tomorrow, Fri, Dec 25", "Next week, Mon, Dec 28", "Pick a date…", "No date"]);
    await press(named(/^Tomorrow/));
    expect(stored("late")?.due).toBe("2026-12-25");
    const row = () => [...(group("Slipped")?.querySelectorAll(".pt-row") ?? [])][1];
    expect(row()?.querySelector(".pt-m")?.textContent).toBe("Moved to tomorrow");
    expect(group("Slipped")?.querySelector("h3")?.textContent).toBe("Slipped 1");
    expect(titles(group("Due in the next 7 days"))).toEqual(["Task week"]); // once on the page
    await press(named("Undo the new date of Task late"));
    expect(stored("late")?.due).toBe("2026-12-23");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Add Task late to Today");
    await press(named("Move the date of Task old")); await press(named("Pick a date…"));
    await day(document.querySelector('input[type="date"]'), "2027-02-01"); await press(named("Move"));
    expect(stored("old")?.due).toBe("2027-02-01");
    await key("z", document.body);
    expect(stored("old")?.due).toBe("2026-12-12");
  });

  it("empties Slipped in one go, with one undo that leaves what changed since", async () => {
    await mount(); await open();
    await press(named("Move all 2")); await press(named("No date"));
    expect([stored("old")?.due, stored("late")?.due]).toEqual([null, null]);
    expect(group("Slipped")?.querySelector(".pt-batch")?.textContent).toBe("2 tasks have no date now.Undo");
    expect(group("Slipped")?.textContent).toContain("None left here.");
    const state = h.kv.get(personalKey(WS)) as PersonalState;
    h.kv.set(personalKey(WS), { ...state, tasks: state.tasks.map((t) => (t.id === "old" ? { ...t, title: "Renamed by a bot", updatedAt: NOW + 5_000 } : t)) });
    await press(group("Slipped")?.querySelector(".pt-batch button"));
    expect([stored("old")?.due, stored("late")?.due]).toEqual([null, "2026-12-23"]);
    expect(titles(group("Slipped"))).toEqual(["Renamed by a bot", "Task late"]);
    expect(plan()?.textContent).toContain("“Renamed by a bot” has changed since, so it was left as it is.");
  });

  it("puts today in order, gives it lengths, takes one out and brings it back", async () => {
    h.kv.set(KEY, { v: 1, days: { [DAY]: { picks: [{ id: "now", minutes: 30 }, { id: "gone", minutes: 30 }, { id: "week", minutes: 60 }, { id: "free", minutes: 15 }] } } });
    await mount(); await open();
    const order = () => titles(plan()?.querySelector(".pt-picks"));
    expect([order(), sentence()]).toEqual([["Task now", "Task week", "Task free"], "3 tasks, 1 hr 45 min."]);
    const time = named("Time for Task free") as HTMLSelectElement;
    await act(async () => { time.value = "120"; time.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
    expect(sentence()).toBe("3 tasks, 3 hr 30 min.");
    time.focus();
    await key("ArrowUp", time, { altKey: true }); await key("ArrowUp", time, { altKey: true });
    expect([order(), document.activeElement === time]).toEqual([["Task free", "Task now", "Task week"], true]);
    await key("ArrowUp", time, { altKey: true }); // at the top already
    await press(named("More for Task free")); await press(named(/^Move down/));
    expect(order()).toEqual(["Task now", "Task free", "Task week"]);
    await press(named("More for Task free")); await press(named("Remove from Today"));
    expect([order(), plan()?.querySelector(".pt-said")?.textContent]).toEqual([["Task now", "Task week"], "Removed “Task free” from Today.Undo"]);
    await press(named("Undo"));
    expect(order()).toEqual(["Task now", "Task free", "Task week"]);
    expect(kept()?.[DAY]?.picks.find((p) => p.id === "free")?.minutes).toBe(120);
  });

  it("marks one done with the board's own move, and Z takes that back", async () => {
    h.kv.set(KEY, { v: 1, days: { [DAY]: { picks: [{ id: "now", minutes: 30 }, { id: "week", minutes: 60 }] } } });
    await mount(); await open();
    await press(named("Task now, done"));
    expect([stored("now")?.column, sentence()]).toEqual(["done", "1 task left, 1 hr."]);
    expect(named("Task now, done")?.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Task now, done");
    await key("z"); expect(stored("now")?.column).toBe("todo");
    await press(named("Task now, done")); await press(named("Task now, done"));
    expect(stored("now")?.column).toBe("todo"); // pressed again, it goes back where it was
    await press(named("Task now, done")); await key("Escape");
    expect(line()?.textContent).toBe("Today: 1 of 2 done·Next: Task week");
  });

  it("offers what was not finished yesterday, once, and forgets it after a week", async () => {
    h.kv.set(KEY, { v: 1, days: { "2026-12-10": { picks: [{ id: "free", minutes: 30 }] }, "2026-12-23": { picks: [{ id: "late", minutes: 90 }, { id: "done", minutes: 30 }, { id: "free", minutes: 45 }] } } });
    await mount();
    expect(Object.keys(kept() ?? {})).toEqual(["2026-12-23"]);
    expect(line()).toBeNull();
    await open();
    expect(titles(group("Not finished yesterday"))).toEqual(["Task late", "Task free"]);
    expect(titles(group("Slipped"))).toEqual(["Task old"]);
    await press(named("Bring all 2 along"));
    expect([picked(), sentence()]).toEqual([["late", "free"], "2 tasks, 2 hr 15 min."]);
    await press(named("Undo"));
    expect([picked(), titles(group("Not finished yesterday"))]).toEqual([[], ["Task late", "Task free"]]);
    await press(named("Leave them"));
    expect(titles(group("Slipped"))).toEqual(["Task old", "Task late"]);
    await key("Escape"); await close(); await mount(); await open();
    expect(group("Not finished yesterday")).toBeUndefined();
  });

  /** A Schedule that keeps what is added to it and gives the next open half hour or more after half past two. */
  const PLAN = ["schedule.events.list.v1", "schedule.time.open.v1", "schedule.event.create.v1", "schedule.event.undo.v1", "schedule.about.list.v1"];
  const schedule = (events: { id: string; task?: string; start: string; end: string; title?: string; version?: number }[], day = DAY, last = 18 * 60) => {
    const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`, min = (s: string) => Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16));
    h.actions = [...PLAN, "focus.session.start.v1"];
    h.call.mockImplementation(async () => ({ events: events.filter((e) => e.start.startsWith(day)).map(({ start, end, title }) => ({ start, end, title })), now: "", truncated: false }));
    h.invoke.mockImplementation(async (id: string, input: { minutes: number; tasks: string[]; id: string; date: string; time: string; about: { task: string; app: string } }) => {
      if (id === "schedule.about.list.v1") return { status: "ok", output: { events: events.filter((e) => e.task && input.tasks.includes(e.task)).map((e) => ({ task: e.task, eventId: e.id, start: e.start, end: e.end })) } };
      if (id === "schedule.time.open.v1") {
        const taken = (at: number) => events.some((e) => e.start.startsWith(day) && at < min(e.end) && at + input.minutes > min(e.start));
        let at = 15 * 60; while (taken(at)) at += 15;
        return { status: "ok", output: { times: at + input.minutes <= last ? [{ start: `${day}T${clock(at)}`, end: `${day}T${clock(at + input.minutes)}` }] : [{ start: "2026-12-25T09:00", end: `2026-12-25T${clock(540 + input.minutes)}` }], now: "" } };
      }
      if (id === "schedule.event.create.v1") {
        const from = Number(input.time.slice(0, 2)) * 60 + Number(input.time.slice(3)), e = { id: `e${events.length}`, task: input.about.task, start: `${input.date}T${input.time}`, end: `${input.date}T${clock(from + input.minutes)}` };
        events.push(e);
        return { status: "ok", output: { created: true, id: e.id, version: 1 } };
      }
      const i = events.findIndex((e) => e.id === input.id && (e.version ?? 1) === 1);
      if (i >= 0) events.splice(i, 1);
      return { status: "ok", output: { removed: i >= 0 } };
    });
    return events;
  };
  const facts = () => [...(plan()?.querySelectorAll(".pt-pick .pt-m") ?? [])].map((x) => x.textContent);

  it("counts the free time in the hours the person set in Schedule, and none on a day off", async () => {
    schedule([]);
    h.actions = [...PLAN, "schedule.hours.read.v1"];
    const events = h.call.getMockImplementation();
    let hours: unknown = { own: true, days: [{ day: DAY, off: false, hours: [{ start: `${DAY}T10:00`, end: `${DAY}T15:00` }, { start: `${DAY}T15:30`, end: `${DAY}T19:00` }] }] };
    h.call.mockImplementation(async (id: string, input: unknown) => { if (id !== "schedule.hours.read.v1") return events?.(id, input); if (hours instanceof Error) throw hours; return hours; });
    h.kv.set(KEY, { v: 1, days: { [DAY]: { picks: [{ id: "now", minutes: 30 }] } } });
    await mount(); await open();
    expect(h.call).toHaveBeenCalledWith("schedule.hours.read.v1", { from: DAY, to: DAY });
    expect(sentence()).toBe("1 task, 30 min. You have 4 hr free before 7 PM.");
    const again = async (next: unknown) => { hours = next; vi.setSystemTime(Date.now() + 1000); await act(async () => { window.dispatchEvent(new Event("focus")); await new Promise((r) => setTimeout(r, 0)); }); };
    await again({ own: true, days: [{ day: DAY, off: true, hours: [] }] });
    expect(sentence()).toBe("1 task, 30 min.");
    await again(new Error("Refused"));
    expect(sentence()).toBe("1 task, 30 min. You have 3 hr 30 min free before 6 PM.");
  });

  it("with Schedule here, says whether it fits, gives each task an open time, and takes them all back at once", async () => {
    const events = schedule([{ id: "lunch", title: "Secret lunch", start: `${DAY}T15:00`, end: `${DAY}T16:00` }, { id: "had", task: "now", start: `${DAY}T17:00`, end: `${DAY}T17:30` }]);
    h.kv.set(KEY, { v: 1, days: { [DAY]: { picks: [{ id: "now", minutes: 30 }, { id: "week", minutes: 60 }, { id: "late", minutes: 90 }] } } });
    await mount(); await open();
    expect(sentence()).toMatch(/^3 tasks, 3 hr\. You have 2 hr 30 min free before 6 PM, so 30 min of it does not fit\.$/);
    expect(plan()?.textContent).not.toContain("Secret");
    expect(facts()[0]).toBe("Next · Planned 5:00 PM · Due today · To do");
    await press(named("Put it in my schedule"));
    expect(events.slice(2)).toEqual([{ id: "e2", task: "week", start: `${DAY}T16:00`, end: `${DAY}T17:00` }, { id: "e3", task: "late", start: "2026-12-25T09:00", end: "2026-12-25T10:30" }]);
    expect(h.invoke).toHaveBeenCalledWith("schedule.event.create.v1", { title: "Task week", date: DAY, time: "16:00", minutes: 60, about: { app: "dev.mini.teamboard", task: "week", title: "Task week" } });
    expect(facts().map((x) => x?.match(/Planned[^·]*[AP]M/)?.[0])).toEqual(["Planned 5:00 PM", "Planned 4:00 PM", "Planned tomorrow 9:00 AM"]);
    expect(plan()?.querySelector(".pt-foot .pt-said")?.textContent).toBe("2 tasks are in your schedule now. For 1 of them the next open time was on another day.Undo");
    expect(sentence()).toBe("3 tasks, 3 hr. 1 is planned for another day. You have 2 hr 30 min free before 6 PM.");
    await press(named("Open my schedule"));
    expect(h.openView.mock.calls.at(-1)?.[0]).toMatchObject({ app: "dev.mini.schedule", params: { day: DAY } });
    await key("z", document.body);
    expect(events.map((e) => e.id)).toEqual(["lunch", "had"]);
    expect([plan()?.querySelector(".pt-foot .pt-said")?.textContent, !!named("Put it in my schedule")]).toEqual(["2 tasks taken off your schedule.", true]);
  });

  it("counts a task that has two times today once, not its second time as taken", async () => {
    schedule([{ id: "one", task: "now", start: `${DAY}T15:00`, end: `${DAY}T16:00` }, { id: "two", task: "now", start: `${DAY}T16:00`, end: `${DAY}T17:00` }]);
    h.kv.set(KEY, { v: 1, days: { [DAY]: { picks: [{ id: "now", minutes: 120 }, { id: "week", minutes: 60 }] } } });
    await mount(); await open();
    expect(sentence()).toBe("2 tasks, 3 hr. You have 3 hr 30 min free before 6 PM.");
  });

  it("says why when Schedule asks for approval or does not answer, and offers nothing to an older one", async () => {
    schedule([]);
    h.kv.set(KEY, { v: 1, days: { [DAY]: { picks: [{ id: "now", minutes: 30 }, { id: "week", minutes: 60 }] } } });
    await mount(); await open();
    const answer0 = h.invoke.getMockImplementation();
    h.invoke.mockImplementation(async (id: string, input: unknown) => (id === "schedule.event.create.v1" ? { status: "pending", request: "r", expiresAt: 0, invocation: "i" } : answer0?.(id, input)));
    await press(named("Put it in my schedule"));
    expect(plan()?.querySelector(".pt-foot .pt-said")?.textContent).toBe("It waits for your approval in Mini.");
    expect(h.invoke.mock.calls.filter(([id]) => id === "schedule.event.create.v1")).toHaveLength(1);
    await act(async () => { answer("denied"); }); await settle();
    expect(plan()?.querySelector(".pt-foot .pt-said")?.textContent).toBe("That time was not added. You did not allow it.");
    // Allowed: each is added once, by the same press.
    await press(named("Put it in my schedule"));
    if (answer0) h.invoke.mockImplementation(answer0);
    await act(async () => { answer("allowed"); }); await settle();
    expect(plan()?.querySelector(".pt-foot .pt-said")?.textContent).toContain("2 tasks are in your schedule now.");
    moment();
    await act(async () => { for (const fn of h.on.get("visibility") ?? []) { h.actions = ["schedule.events.list.v1"]; fn(true); } }); await settle();
    expect([named("Put it in my schedule"), !!named("Open my schedule")]).toEqual([undefined, true]);
  });

  it("starts Focus for the next task, and says why when it cannot", async () => {
    h.actions = ["focus.session.start.v1"];
    h.kv.set(KEY, { v: 1, days: { [DAY]: { picks: [{ id: "now", minutes: 30 }] } } });
    await mount(); await open();
    await press(named("Start focus"));
    expect(h.intent).toHaveBeenCalledWith({ intent: "focus.start", data: { title: "Task now", minutes: 30, linkedTaskId: "now" } });
    expect(h.toast).toHaveBeenCalledWith("Focus started: Task now, 30 min.");
    h.intent.mockResolvedValueOnce({ ok: false, handler: "dev.mini.focus", error: { code: "conflict", message: "x" } });
    await press(named("Start focus"));
    expect(h.toastError).toHaveBeenCalledWith("A focus block is already running. Finish it in Focus, then start this one.");
  });

  it("holds the picks and says so once when this device cannot keep them", async () => {
    await mount(); await open();
    h.set.mockRejectedValue(new Error("full"));
    await press(named("Add Task old to Today")); await press(named("Add Task late to Today"));
    expect(sentence()).toBe("2 tasks, 1 hr.");
    expect(h.toastError.mock.calls).toEqual([["What you picked for today could not be kept on this device. It holds until you close the board."]]);
  });

  it("opens from the Dashboard's widget, and follows a change made in another window", async () => {
    h.params = { plan: "today" };
    await mount();
    await vi.waitFor(() => expect(plan()).toBeTruthy());
    h.kv.set(KEY, { v: 1, days: { [DAY]: { picks: [{ id: "week", minutes: 60 }] } } });
    await act(async () => { for (const fn of h.on.get("storage.changed") ?? []) fn({ appId: "dev.mini.teamboard", workspace: WS, key: KEY }); }); await settle();
    expect(sentence()).toBe("1 task, 1 hr.");
    await press(named("Add Task old to Today"));
    expect(picked()).toEqual(["week", "old"]);
  });

  it("waits for a notice, and speaks for the strip of days", async () => {
    h.settings = { labsPlanToday: true, labsSinceYou: true, labsDueAhead: true };
    h.kv.set(KEY, { v: 1, days: { [DAY]: { picks: [{ id: "week", minutes: 60 }] } } });
    save([task("a", { due: DAY }), task("b", { due: DAY }), task("c", { due: DAY }), task("week")]);
    await mount(); await close();
    save([task("a", { due: DAY }), task("b", { due: DAY }), task("c", { due: DAY }), task("week"), task("new", { createdAt: 9 })]);
    vi.setSystemTime(NOW + 3_600_000);
    await mount();
    expect([!!root.querySelector(".tb-since"), line()]).toEqual([true, null]);
    await press(named("Dismiss what changed"));
    expect([!!line(), !!root.querySelector(".due-strip"), root.querySelector(".due-words")]).toEqual([true, true, null]);
  });
});

describe("on a team's board", () => {
  const ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
  let tasks: Task[] = [], write = true;
  const mine = (id: string, o: Partial<Task> = {}) => task(id, { boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", assignee: "user:ana" as Task["assignee"], assigneeLabel: "Ana", ...o });
  beforeEach(() => {
    write = true;
    tasks = [mine("late", { due: "2026-12-22" }), mine("later", { due: "2026-12-23" }), mine("hers", { due: "2026-12-20", assignee: "user:zoe" as Task["assignee"], assigneeLabel: "Zoe" }), mine("nobody", { due: "2026-12-20", assignee: null, assigneeLabel: null })];
    h.request.mockImplementation(async (_a: string, method: string, path: string, body?: { due?: string | null; base?: { due?: unknown }; column?: string }) => {
      const at = path.replace(/^\//, "");
      if (method === "GET" && at.endsWith("/board")) return {
        board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }], fields: [] },
        tasks: structuredClone(tasks), people: [{ id: "ana", name: "Ana", email: "", role: "member" }, { id: "zoe", name: "Zoe", email: "", role: "member" }], can: { write, columns: false },
      };
      if (method === "GET" && at.includes("/milestones")) return { milestones: [] };
      if (method === "GET" && at === "me") return { user: { id: "ana", name: "Ana" } };
      const cur = tasks.find((t) => at === `tasks/${t.id}`);
      if (method === "PATCH" && cur) { Object.assign(cur, "due" in (body ?? {}) ? { due: body?.due ?? null } : {}, { updatedAt: cur.updatedAt + 1 }); return { task: structuredClone(cur) }; }
      return {};
    });
  });
  const patches = () => h.request.mock.calls.filter(([, method]) => method === "PATCH");

  it("lists only the tasks assigned to me and never writes a pick to the shared board", async () => {
    await mount(ctx); await open();
    expect(titles(group("Slipped"))).toEqual(["Task late", "Task later"]);
    await press(named("Add Task late to Today"));
    expect(kept("teamboard.today.prj_1")?.[DAY]?.picks).toEqual([{ id: "late", minutes: 30 }]);
    expect(patches()).toEqual([]);
    // handed to someone else meanwhile, it stays picked and says so
    tasks = tasks.map((t) => (t.id === "late" ? { ...t, assignee: "user:zoe" as Task["assignee"], assigneeLabel: "Zoe", updatedAt: 9 } : t));
    await act(async () => { vi.setSystemTime(Date.now() + 1_000); for (const fn of h.on.get("visibility") ?? []) fn(true); }); await settle();
    expect(plan()?.querySelector(".pt-pick .pt-m")?.textContent).toContain("With Zoe now");
  });

  it("leaves a date a teammate changed, names it on its row, and saves the rest with what each was", async () => {
    await mount(ctx); await open();
    tasks = tasks.map((t) => (t.id === "late" ? { ...t, due: "2026-12-30", updatedAt: 9 } : t));
    await press(named("Move all 2")); await press(named(/^Tomorrow/));
    expect(tasks.map((t) => t.due)).toEqual(["2026-12-30", "2026-12-25", "2026-12-20", "2026-12-20"]);
    expect(patches()).toHaveLength(1);
    expect(patches()[0]?.[3]).toMatchObject({ due: "2026-12-25" });
    expect(plan()?.textContent).toContain("1 task moved to tomorrow. 1 was not.");
    expect(plan()?.textContent).toContain("“Task late” was changed a moment ago, so it was left as it is.");
  });

  it("lets someone who can only look plan their day, without changing the board", async () => {
    write = false;
    await mount(ctx); await open();
    expect([named(/^Move/), !!named("Add Task late to Today")]).toEqual([undefined, true]);
    await press(named("Add Task late to Today"));
    expect((named("Task late, done") as HTMLButtonElement).disabled).toBe(true);
  });
});
