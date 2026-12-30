// @vitest-environment happy-dom
// "Plan time" on an open task, against a Schedule that answers like the real one: offered only when it is there, one press
// books one event, Undo takes that one back, and the line is never older than what Schedule last said.
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "./freshAsks";
import type { BoardData, Task } from "../src/core";
import { boardApi, type PortalClient } from "../src/portal";
import { ADD_EVENT, LENGTH_KEY, OPEN_TIME, PLANNED, UNDO_EVENT } from "../src/taskTime";

const NOW = new Date(2026, 11, 3, 9, 30).getTime();
/** What Board sends in any of its asks. */
type Asked = { app: string; tasks: string[]; id: string; minutes: number; date: string; time: string; about: { task: string } };
type Row = { task: string; eventId: string; start: string; end: string };
const sched = vi.hoisted(() => ({
  here: true, events: [] as { task: string; eventId: string; start: string; end: string }[], times: [] as { start: string; end: string }[],
  calls: [] as { action: string; input: Asked }[], hold: undefined as Promise<void> | undefined, answer: {} as Record<string, unknown>,
}));
const sdk = vi.hoisted(() => {
  const kv = new Map<string, unknown>();
  const on: Record<string, ((v: unknown) => void)[]> = {};
  return { kv, on, mini: {
    on: (name: string, fn: (v: unknown) => void) => { on[name] = [...(on[name] ?? []), fn]; return () => { on[name] = (on[name] ?? []).filter((f) => f !== fn); }; },
    onActive: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { kv.set(k, v); }, compareExchange: async () => true },
    cap: async (_c: string, op: string) => (op === "list" ? { actions: sched.here ? ["schedule.time.open.v1", "schedule.event.create.v1", "schedule.event.undo.v1", "schedule.about.list.v1"].map((id) => ({ id })) : [] } : {}),
    invoke: async (action: string, input: Asked) => {
      sched.calls.push({ action, input });
      if (action in sched.answer) return sched.answer[action];
      if (action === "schedule.time.open.v1") return { status: "ok", output: { times: sched.times } };
      if (action === "schedule.about.list.v1") return { status: "ok", output: { events: sched.events.filter((e) => input.tasks.includes(e.task)) } };
      if (action === "schedule.event.create.v1") {
        await sched.hold;
        const end = `${input.date}T${String(Number(input.time.slice(0, 2)) + input.minutes / 60).padStart(2, "0")}:00`;
        sched.events.push({ task: input.about.task, eventId: "e1", start: `${input.date}T${input.time}`, end });
        return { status: "ok", output: { created: true, id: "e1", version: 7 } };
      }
      sched.events = sched.events.filter((e) => e.eventId !== input.id);
      return { status: "ok", output: { removed: true } };
    },
    portal: { request: vi.fn() }, context: { account: "a", org: "a/o", project: "a/p1", workspace: "a/w1" } as Record<string, string>,
    ui: { openView: vi.fn(), toast: vi.fn() },
  } };
});
import { answer, waiting } from "./waits";
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: Object.assign(sdk.mini, { invokeOrWait: (await import("./waits")).overInvoke(sdk.mini.invoke as never) }) }));
import { TaskSheet } from "../src/TaskSheet";

const task: Task = {
  id: "t1", boardId: "b1", workspaceId: "w1", projectId: "p1", title: "Release checklist", notes: "Ask Priya about the invoice",
  column: "todo", order: 0, assignee: null, assigneeLabel: null, due: "2026-12-04", labels: [], fields: {},
  createdBy: { id: "p", name: "Priya" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
};
const root = document.createElement("div");
document.body.append(root);
const settle = () => new Promise((r) => setTimeout(r, 0));
/** Lets what was started finish: effects run when an `act` ends, and what they ask answers a moment later. */
const calm = async () => { for (let i = 0; i < 3; i++) await act(async () => { await settle(); }); };
async function show(over: Partial<Task> = {}, write = true) {
  const t = { ...task, ...over };
  const data: BoardData = {
    board: { id: "b1", workspaceId: "w1", workspace: { id: "w1", name: "Engineering" }, project: null, fields: [], cardFields: [], columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] },
    can: { write, delete: false, columns: false }, tasks: [t], people: [],
  };
  const request = async (_m: string, path: string) => (path.endsWith("/comments") ? { comments: [] } : path.endsWith("/bots/members") ? { members: [] } : { task: t });
  const api = boardApi({ request: request as PortalClient["request"] }, { account: "a", org: "a/o", workspace: "a/w1" });
  await act(async () => {
    render(<TaskSheet key={t.id} task={t} data={data} meId="p" api={api} today="2026-12-03" agents={[]} onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root);
  });
  await calm();
}
const all = () => [...document.querySelectorAll("button")];
const button = (text: string) => all().find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === text);
const press = async (text: string) => {
  const b = button(text);
  if (!b) throw new Error(`no “${text}” among ${all().map((x) => x.textContent).join(" | ")}`);
  await act(async () => { b.click(); });
  await calm();
};
const panel = () => document.querySelector('[role="dialog"][aria-label="Plan time for this task"]');
const line = () => root.querySelector(".plan-line")?.textContent ?? null;
const asked = (action: string) => sched.calls.filter((c) => c.action === action).map((c) => c.input);
const back = async () => { await act(async () => { for (const fn of sdk.on.visibility ?? []) fn(true); }); await calm(); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW);
  sdk.kv.clear(); sdk.mini.ui.openView.mockClear(); sdk.mini.context.workspace = "a/w1";
  Object.assign(sched, { here: true, events: [], calls: [], hold: undefined, answer: {}, times: [
    { start: "2026-12-03T14:00", end: "2026-12-03T15:00" }, { start: "2026-12-04T09:00", end: "2026-12-04T10:00" }, { start: "2026-12-07T09:00", end: "2026-12-07T10:00" },
  ] });
});
afterEach(() => { act(() => render(null, root)); vi.useRealTimers(); });

it("shows nothing without Schedule, with an older one, or when it refuses, and asks it nothing it cannot answer", async () => {
  sched.here = false;
  await show();
  expect(button("Plan time")).toBeUndefined();
  expect(line()).toBeNull();
  expect(sched.calls).toEqual([]);
  act(() => render(null, root));
  sched.here = true; sched.answer = { [PLANNED]: { status: "denied", error: { code: "denied_by_rule", message: "No" } } };
  await show();
  expect(button("Plan time")).toBeUndefined();
});

it("offers open times, those before the due date first, and books one with a press that only this person sees", async () => {
  await show();
  expect(line()).toBeNull();
  await press("Plan time");
  expect(asked(OPEN_TIME)).toEqual([{ minutes: 60, limit: 4 }]);
  expect(panel()?.textContent).toMatch(/Today 2:00 – 3:00 PM.*Tomorrow 9:00 – 10:00 AM.*After the due date.*Mon 9:00 – 10:00 AM/);
  expect(panel()?.textContent).toContain("Only you see it.");
  expect(asked(ADD_EVENT)).toEqual([]);
  await press("Today 2:00 – 3:00 PM");
  expect(panel()).toBeNull();
  expect(asked(ADD_EVENT)).toEqual([{ title: "Release checklist", date: "2026-12-03", time: "14:00", minutes: 60, about: { app: "dev.mini.teamboard", task: "t1", title: "Release checklist", project: "p1" } }]);
  expect(JSON.stringify(sched.calls)).not.toContain("invoice");
  expect(line()).toContain("Planned today 2:00 – 3:00 PM");
  expect(button("Undo planning this time")).toBeDefined();
  expect(button("Plan more time")).toBeDefined();
});

it("takes that one event back, and only while Schedule still has it as it was", async () => {
  await show();
  await press("Plan time"); await press("Today 2:00 – 3:00 PM");
  await press("Undo planning this time");
  expect(asked(UNDO_EVENT)).toEqual([{ id: "e1", version: 7 }]);
  expect(line()).toBe("Taken off your Schedule.");
  expect(document.activeElement).toBe(button("Plan time"));
  await press("Plan time"); await press("Today 2:00 – 3:00 PM");
  sched.answer = { [UNDO_EVENT]: { status: "ok", output: { removed: false, message: "That event changed after it was added, so it was left on your schedule." } } };
  await press("Undo planning this time");
  expect(line()).toContain("it was left on your schedule");
  expect(root.querySelector('[aria-label="About this task"] .plan-line')?.textContent).toBe("Planned today 2:00 – 3:00 PMOpen");
  expect(button("Undo planning this time")).toBeUndefined();
});

it("follows the event when it is moved in Schedule, and the line goes when it is deleted there or Schedule goes", async () => {
  sched.events = [{ task: "t1", eventId: "e9", start: "2026-12-04T09:00", end: "2026-12-04T10:00" }] satisfies Row[];
  await show();
  expect(line()).toContain("Planned tomorrow 9:00 – 10:00 AM");
  await press("Open in Schedule");
  expect(sdk.mini.ui.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.schedule", view: "main", params: { day: "2026-12-04", at: NOW } });
  sched.events = [{ task: "t1", eventId: "e9", start: "2026-12-08T11:00", end: "2026-12-08T12:00" }];
  await back();
  expect(line()).toContain("Planned Tue 11:00 AM – 12:00 PM");
  sched.events = [];
  await back();
  expect(line()).toBeNull();
  sched.here = false;
  await back();
  expect(button("Plan time")).toBeUndefined();
});

it("drops Undo once the event is somewhere else", async () => {
  await show();
  await press("Plan time"); await press("Today 2:00 – 3:00 PM");
  sched.events = [{ task: "t1", eventId: "e1", start: "2026-12-04T11:00", end: "2026-12-04T12:00" }];
  await back();
  expect(line()).toContain("Planned tomorrow 11:00 AM – 12:00 PM");
  expect(button("Undo planning this time")).toBeUndefined();
  expect(button("Open in Schedule")).toBeDefined();
});

it("books one event however often it is pressed, and drops an answer for a workspace that was left", async () => {
  let done = () => {};
  sched.hold = new Promise((r) => { done = r; });
  await show();
  await press("Plan time");
  const row = button("Today 2:00 – 3:00 PM");
  await act(async () => { row?.click(); row?.click(); await settle(); });
  expect(line()).toContain("Adding it to your Schedule…");
  await press("Plan time");
  expect(panel()).toBeNull();
  expect(asked(ADD_EVENT)).toHaveLength(1);
  sdk.mini.context.workspace = "a/w2";
  await act(async () => { done(); });
  await calm();
  expect(line()).not.toContain("Planned");
});

it("remembers how long, and asks again when it changes", async () => {
  await show();
  await press("Plan time"); await press("2 hours");
  expect(asked(OPEN_TIME).map((i) => i.minutes)).toEqual([60, 120]);
  expect(sdk.kv.get(LENGTH_KEY)).toBe("120");
  act(() => render(null, root));
  await show();
  await press("Plan time");
  expect(asked(OPEN_TIME).at(-1)).toEqual({ minutes: 120, limit: 4 });
});

it("opens Schedule's own form at the first open time for any other time", async () => {
  await show();
  await press("Plan time"); await press("Pick a time in Schedule");
  expect(sdk.mini.ui.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.schedule", view: "main",
    params: { planFor: { app: "dev.mini.teamboard", task: "t1", title: "Release checklist", project: "p1", minutes: 60, start: "2026-12-03T14:00" }, at: NOW } });
  expect(asked(ADD_EVENT)).toEqual([]);
});

it("says it plainly when nothing is open before the due date, when nothing is at all, and when Schedule does not answer", async () => {
  sched.times = sched.times.slice(2);
  await show();
  await press("Plan time");
  expect(panel()?.textContent).toContain("Nothing is open before it is due (tomorrow). The first open time after that:Mon 9:00");
  sched.times = [];
  await press("30 min");
  expect(panel()?.textContent).toContain("No time this long is open in the next four weeks.");
  sched.answer = { [OPEN_TIME]: { status: "denied", error: { code: "timeout", message: "x" } } };
  await press("1 hour");
  expect(panel()?.textContent).toContain("Schedule did not answer.");
  sched.answer = {}; sched.times = [{ start: "2026-12-04T09:00", end: "2026-12-04T10:00" }];
  await press("Try again");
  expect(panel()?.textContent).toContain("Tomorrow 9:00 – 10:00 AM");
});

it("says why when it was not added, in Schedule's words or its own", async () => {
  await show();
  for (const [answer, words] of [
    [{ status: "ok", output: { created: false, message: "That time has already passed." } }, "That time has already passed."],
    [{ status: "denied", error: { code: "internal", message: "stack trace" } }, "That time was not added. Try again."],
  ] as const) {
    sched.answer = { [ADD_EVENT]: answer };
    await press("Plan time"); await press("Today 2:00 – 3:00 PM");
    expect(line()).toBe(words);
  }
});

it("says that it waits when Mini asks first, adds the time once after Allow, and says so after a no", async () => {
  await show();
  for (const no of ["denied", "expired"] as const) {
    sched.answer = { [ADD_EVENT]: { status: "pending", request: "r1" } };
    await press("Plan time"); await press("Today 2:00 – 3:00 PM");
    expect([line(), waiting()]).toEqual(["It waits for your approval in Mini.", 1]);
    await act(async () => { answer(no); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(line()).toBe(`That time was not added. ${no === "denied" ? "You did not allow it." : "The request was not answered in time."}`);
  }
  expect(sched.events).toEqual([]);
  await press("Plan time"); await press("Today 2:00 – 3:00 PM");
  sched.answer = {};
  await act(async () => { answer("allowed"); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(sched.events).toHaveLength(1);
  expect(line()).toContain("Planned today");
});

it("is there for someone who can only read the task, without a due date too, and not on a finished one", async () => {
  await show({ due: null }, false);
  expect(button("Plan time")).toBeDefined();
  act(() => render(null, root));
  await show({ column: "done" });
  expect(button("Plan time")).toBeUndefined();
});
