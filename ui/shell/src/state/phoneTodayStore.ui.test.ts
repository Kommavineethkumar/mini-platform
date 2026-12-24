// @vitest-environment happy-dom
// Today on your phone, the computer's side (state/phoneTodayStore.ts): with the switch on and a phone paired that may read, today's
// next events and what is due are published in the Remote state, from the apps' own read-only answers. The phone names a thing by
// the id it was given, and a tick does what the launcher's "Mark as done" does. Off, locked or with no such phone: nothing is asked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";
import { MAX_DUE, TODAY_STATUS, parseToday } from "../../../../apps/remote/src/today";

const h = vi.hoisted(() => { const h = { locked: null as unknown as { value: boolean }, context: null as unknown as { value: { workspace: string } }, contexts: { peek: () => ({ active: { account: "acc", workspace: h.team } }) }, team: "acme", taps: new Set<(e: unknown) => void>(), openView: vi.fn() }; return h; });
vi.mock("./audience", async () => { const { signal } = await import("@preact/signals"); h.locked = signal(false); return { lockedNow: h.locked }; });
vi.mock("./store", async () => { const { signal } = await import("@preact/signals"); h.context = signal({ workspace: "ws1" }); return { activeContext: h.context, contexts: h.contexts, eventTaps: h.taps, openView: h.openView }; });
vi.mock("../api/client", () => ({ api: { actions: vi.fn(), invoke: vi.fn() }, req: vi.fn(), explain: (e: unknown) => (e as Error).message }));
const { labPhoneToday } = await import("./labSignals");
const { FRESH_MS, LOOK_EVERY_MS, __resetPhoneTodayForTests, phoneTodayDigest, takeTodayFromPhone, wirePhoneToday } = await import("./phoneTodayStore");

// Thursday 24 December 2026, 11:20.
const NOW = new Date(2026, 11, 24, 11, 20).getTime(), MIN = 60_000;
const at = (hh: number, mm = 0) => new Date(2026, 11, 24, hh, mm).getTime();
const act = (id: string, appId: string) => ({ id, appId, appName: id.split(".")[0], sideEffect: "none" }) as unknown as ActionInfo;
const ACTIONS = [act("schedule.events.list.v1", "dev.mini.schedule"), act("teamboard.tasks.list.v1", "dev.mini.teamboard"), act("notes.todos.dated.v1", "dev.mini.notes"), act("schedule.dates.day.v1", "dev.mini.schedule")];
const COLUMNS = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
let world: { events: object[]; tasks: object[]; todos: object[]; board: object; fails: string[] };
let asked: InvokeRequest[] = [];
let phones: { devices: object[]; deviceTtlMinutes?: number; scope?: string };
let onChange: (r: InvokeRequest) => InvokeResponse;
const ok = (output: unknown) => ({ status: "ok", output, invocation: "i" }) as InvokeResponse;
const invoke = async (r: InvokeRequest): Promise<InvokeResponse> => {
  asked.push(r);
  if (world.fails.includes(r.action)) throw new Error("off");
  if (r.action === "schedule.events.list.v1") return ok({ events: world.events, truncated: false });
  if (r.action === "teamboard.tasks.list.v1") return ok({ tasks: world.tasks, board: world.board });
  if (r.action === "notes.todos.dated.v1") return ok({ todos: world.todos, more: false });
  return onChange(r);
};
const settle = () => vi.advanceTimersByTimeAsync(20);
const sent = (id: string, kind: string) => { takeTodayFromPhone({ today: 1, kind, id }); return settle(); };
const task = (id: string, due: string, more: object = {}) => ({ id, title: `Task ${id}`, column: "To do", columnId: "todo", due, assignee: null, ...more });
const event = (id: string, from: string, to: string, more: object = {}) => ({ id, title: id, start: `2026-12-24T${from}`, end: `2026-12-24T${to}`, day: "2026-12-24", ...more });
const changes = () => asked.filter((r) => r.action.includes("update") || r.action.includes("todo.set"));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  h.locked.value = false; h.context.value = { workspace: "ws1" }; h.team = "acme"; h.openView.mockClear();
  asked = []; phones = { devices: [{ id: "p", pairedAt: NOW }], deviceTtlMinutes: 240, scope: "full" };
  world = {
    events: [event("Standup", "09:00", "09:15"), event("Design review", "11:00", "12:00", { link: "https://meet.example/abc" }), event("Dentist", "15:00", "15:30", { private: true }), event("Call Ana", "16:00", "16:30")],
    tasks: [task("t1", "2026-12-24"), task("t2", "2026-12-20"), task("t3", "2026-12-29"), task("t4", "2026-12-24", { columnId: "done", column: "Done" })],
    todos: [{ id: "n1:2", noteId: "n1", note: "House", text: "Pay the gas bill", due: "2026-12-24", open: "2:Pay the gas bill by 24 Dec" }],
    board: { workspace: null, columns: COLUMNS }, fails: [],
  };
  onChange = () => ok({});
  wirePhoneToday({ phones: async () => phones, actions: async () => ACTIONS, invoke });
});
afterEach(() => { labPhoneToday.value = false; __resetPhoneTodayForTests(); vi.useRealTimers(); });
const start = async () => { labPhoneToday.value = true; await settle(); return phoneTodayDigest.value!; };
const due = (title: string) => phoneTodayDigest.value!.due.find((x) => x.title === title)!;

describe("what is published", () => {
  it("nothing at all with the switch off, and nothing is asked", async () => {
    await vi.advanceTimersByTimeAsync(5 * LOOK_EVERY_MS);
    expect(phoneTodayDigest.value).toBeNull();
    expect(asked).toEqual([]);
  });

  it("what is on now and next, and what is due, with ids of its own and no more than that", async () => {
    const d = await start();
    expect(d.day).toBe("2026-12-24");
    expect(d.events.map((e) => [e.title, e.start, e.join])).toEqual([["Design review", at(11), { url: "https://meet.example/abc" }], [undefined, at(15), undefined], ["Call Ana", at(16), undefined]]);
    expect(d.due.map((x) => [x.title, x.where, x.late, x.can])).toEqual([["Task t1", "To do", undefined, true], ["Pay the gas bill", "House", undefined, true], ["Task t2", "To do", true, true]]);
    const said = JSON.stringify(d);
    for (const kept of ["Dentist", "\"n1", "\"t1\"", "24 Dec\"", "dev.mini", "Standup"]) expect(said).not.toContain(kept);
    // Trips, bills and the like of other apps stay on this computer: Schedule is not even asked for them.
    expect(asked.map((r) => r.action)).not.toContain("schedule.dates.day.v1");
    // What the phone reads back is the same.
    expect(parseToday(JSON.parse(said))).toEqual(d);
    expect(TODAY_STATUS).toBe("core.today");
  });

  it("in a workspace of one's own every event has its name: there the mark sets nothing apart", async () => {
    h.team = "local:ws1";
    const d = await start();
    expect(d.events.map((e) => e.title)).toEqual(["Design review", "Dentist", "Call Ana"]);
  });

  it("nothing of the day while Mini is locked, and it comes back after", async () => {
    await start();
    h.locked.value = true;
    expect(phoneTodayDigest.value).toEqual({ v: 1, day: "", events: [], more: 0, due: [], dueMore: 0, silent: [], locked: true });
    const n = asked.length;
    await vi.advanceTimersByTimeAsync(2 * FRESH_MS);
    takeTodayFromPhone({ today: 1, kind: "look" });
    await settle();
    expect(asked).toHaveLength(n);
    h.locked.value = false;
    await settle();
    expect(phoneTodayDigest.value?.due).toHaveLength(3);
  });

  it.each([["no phone", { devices: [] }], ["a phone whose time is over", { devices: [{ pairedAt: NOW - 5 * 3_600_000 }], deviceTtlMinutes: 240, scope: "full" }], ["a phone for approvals only", { devices: [{ pairedAt: NOW }], scope: "approvals_only" }], ["a phone for some apps", { devices: [{ pairedAt: NOW }], scope: "selected_apps" }]])("asks nothing with %s", async (_name, p) => {
    phones = p as typeof phones;
    const d = await start();
    expect(d.day).toBe("");
    expect(asked).toEqual([]);
  });

  it("is read again when a widget of these apps changes, when the phone looks after a while, and in another workspace", async () => {
    await start();
    world.tasks = [];
    for (const tap of h.taps) tap({ type: "widget.changed", appId: "dev.mini.teamboard" });
    await vi.advanceTimersByTimeAsync(1500);
    expect(phoneTodayDigest.value?.due.map((x) => x.title)).toEqual(["Pay the gas bill"]);
    world.todos = [];
    takeTodayFromPhone({ today: 1, kind: "look" });
    await settle();
    expect(phoneTodayDigest.value?.due).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(FRESH_MS + LOOK_EVERY_MS);
    expect(phoneTodayDigest.value?.due).toEqual([]);
    world.tasks = [task("t9", "2026-12-24")];
    h.context.value = { workspace: "ws2" };
    await settle();
    expect(phoneTodayDigest.value?.due.map((x) => x.title)).toEqual(["Task t9"]);
  });

  it("names an app that did not answer, and keeps to a few with the rest as a number", async () => {
    world.fails = ["schedule.events.list.v1"];
    world.tasks = Array.from({ length: 30 }, (_, i) => task(`x${i}`, "2026-12-24"));
    const d = await start();
    expect([d.silent, d.events, d.due.length, d.dueMore]).toEqual([["schedule"], [], MAX_DUE, 31 - MAX_DUE]);
  });
});

describe("what a phone can do", () => {
  it("ticks a task as Mark as done does, keeps it crossed out, and puts it back", async () => {
    await start();
    const { id } = due("Task t1");
    await sent(id, "tick");
    expect(changes()).toEqual([{ action: "teamboard.task.update.v1", input: { id: "t1", column: "done" }, context: { workspace: "ws1" } }]);
    expect(due("Task t1").done).toBe(true);
    // Read again without it: it stays, at the end, still to be put back.
    world.tasks = world.tasks.slice(1);
    await vi.advanceTimersByTimeAsync(FRESH_MS + LOOK_EVERY_MS);
    expect(phoneTodayDigest.value?.due.at(-1)).toMatchObject({ id, done: true });
    await sent(id, "untick");
    expect(changes().at(-1)?.input).toEqual({ id: "t1", column: "todo" });
    expect(due("Task t1").done).toBeUndefined();
  });

  it("ticks a to-do in its note at its own line", async () => {
    await start();
    await sent(due("Pay the gas bill").id, "tick");
    expect(changes()[0]).toMatchObject({ action: "notes.todo.set.v1", input: { id: "n1", line: 2, text: "Pay the gas bill by 24 Dec", done: true } });
  });

  it("ticks nothing it was not shown, twice, or that only a reviewer finishes", async () => {
    world.board = { workspace: null, columns: COLUMNS, reviewed: "done", review: { column: "done" } };
    await start();
    for (const id of ["t1", "abc", "../x"]) await sent(id, "tick");
    expect(changes()).toEqual([]);
    await sent(due("Pay the gas bill").id, "untick");
    expect(changes()).toEqual([]);
    await sent(due("Pay the gas bill").id, "tick");
    await sent(due("Pay the gas bill").id, "tick");
    expect(changes()).toHaveLength(1);
  });

  it("says when it waits for a yes or could not be done, and leaves the box as it was", async () => {
    await start();
    const { id } = due("Task t1");
    onChange = () => ({ status: "pending", request: "r1", invocation: "i" }) as InvokeResponse;
    await sent(id, "tick");
    expect(phoneTodayDigest.value?.say).toEqual({ id, text: "This needs your yes first. It waits in Requests." });
    onChange = () => { throw new Error("Board is not here."); };
    await sent(id, "tick");
    expect(phoneTodayDigest.value?.say?.text).toBe("Board is not here.");
    expect(due("Task t1").done).toBeUndefined();
    onChange = () => ok({});
    await sent(id, "tick");
    expect(phoneTodayDigest.value?.say).toBeUndefined();
  });

  it("opens a thing on this computer, by what this computer knows of it", async () => {
    const d = await start();
    await sent(d.events[0]!.id, "open");
    expect(h.openView).toHaveBeenLastCalledWith({ appId: "dev.mini.schedule", viewId: "main", params: { eventId: "Design review", day: "2026-12-24" } });
    await sent(due("Pay the gas bill").id, "open");
    expect(h.openView).toHaveBeenLastCalledWith({ appId: "dev.mini.notes", viewId: "main", params: { noteId: "n1", todo: "2:Pay the gas bill by 24 Dec" } });
    expect(changes()).toEqual([]);
    await vi.advanceTimersByTimeAsync(MIN);
  });
});
