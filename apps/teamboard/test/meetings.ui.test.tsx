// @vitest-environment happy-dom
// Meetings on a task, on the real board with real rooms, against a Schedule that answers like the real one: when each is next, the
// one that is gone, the way back to the day it is on now, and the line by the due date as that date is moved in the sheet.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "./freshAsks";
import type { Ctx, Task } from "../src/core";
import { linkOf, stored, type Work } from "../src/linkedWork";
import { WHEN_ACTION } from "../src/meetingTimes";
import { device, teamNet, teamScope } from "./team";

const h = vi.hoisted(() => ({
  request: vi.fn(), collab: undefined as unknown, openView: vi.fn(), seen: new Set<(v: boolean) => void>(),
  actions: [] as { id: string }[], answer: undefined as unknown, asked: [] as unknown[],
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main", params: undefined }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  get collab() { return h.collab; },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
  cap: async (_c: string, op: string) => (op === "list" ? { actions: h.actions } : {}),
  invoke: async (action: string, input: unknown) => { h.asked.push([action, input]); return h.answer; },
  call: async () => ({}), ui: { toast: vi.fn(), toastError: vi.fn(), openView: h.openView, setTitle() {} },
  on: (name: string, cb: (v: boolean) => void) => { if (name !== "visibility") return () => {}; h.seen.add(cb); return () => { h.seen.delete(cb); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => [{ id: "dev.mini.schedule", enabled: true }, { id: "dev.mini.notes", enabled: true }],
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));
import { Board } from "../src/Board";

const ANA = { id: "ana", name: "Ana" };
const SHARED: Ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const task = (o: Partial<Task> = {}): Task => ({
  id: "t1", title: "Ship login", order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: "2026-12-29", labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o,
});
const MEETING: Work = { from: "schedule", title: "Design review", back: { eventId: "e1", day: "2026-12-22" } };
const NOTE: Work = { from: "notes", title: "Launch notes", back: { noteId: "n1" } };
/** Wednesday 23 December 2026. */
const NOW = new Date(2026, 11, 23, 9, 30).getTime();
const REVIEW = { id: "e1", title: "Design review", start: "2026-12-24T14:00", end: "2026-12-24T15:00", repeats: false };
let tasks: Task[] = [], net = teamNet();
const root = document.body.appendChild(document.createElement("div"));
const rooms: { close(): void }[] = [];
const says = (events: unknown[], asOf = NOW) => { h.answer = { status: "ok", output: { events, asOf } }; };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW);
  tasks = [task()]; net = teamNet(); h.collab = device(net, teamScope(ANA)); h.asked = []; h.actions = [{ id: WHEN_ACTION }];
  says([REVIEW]);
  h.request.mockImplementation(async (_a: string, method: string, path: string) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, fields: [], columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] },
      tasks, people: [{ ...ANA, email: "ana@x.test", role: "member" }], can: { write: true, delete: true, columns: false },
    };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: ANA };
    if (method === "GET" && /tasks\/[^/]+$/.test(path)) return { task: tasks[0], comments: [] };
    if (path.endsWith("/comments")) return { comments: [] };
    return path.includes("/milestones") ? { milestones: [] } : {};
  });
});
afterEach(async () => {
  vi.useRealTimers();
  for (const r of rooms.splice(0)) r.close();
  await act(() => render(null, root));
  h.request.mockReset(); h.openView.mockReset();
});

const settle = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const until = (check: () => void) => vi.waitFor(async () => { await settle(1); check(); }, { timeout: 5000 });
const seed = async (...works: Work[]) => {
  const room = await device(net, teamScope({ id: "asha", name: "Asha" })).room("board.work");
  rooms.push(room);
  for (const [i, w] of works.entries()) { const link = linkOf("t1", w, NOW - 1000 + i); if (link) await room.update(link.key, stored(link)); }
};
const openTask = async () => {
  await act(async () => render(<Board ctx={SHARED} />, root));
  await until(() => expect(root.querySelector("[data-task]")).toBeTruthy());
  await settle();
  await act(async () => { root.querySelector<HTMLElement>('[data-task="t1"]')?.click(); });
  await until(() => expect(document.querySelector('[aria-label="Due"]')).toBeTruthy());
  await settle();
};
const work = () => document.querySelector<HTMLElement>('section[aria-label="Linked work"]');
const rows = () => [...(work()?.querySelectorAll("li .work-t") ?? [])].map((r) => r.textContent);
const names = () => [...(work()?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label") ?? b.textContent);
const line = () => document.querySelector(".meet-due")?.textContent ?? null;
const button = (name: string) => {
  const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === name);
  if (!b) throw new Error(`no button ${name}`);
  return b;
};
const press = async (name: string) => { const b = button(name); await act(async () => { b.focus(); b.click(); }); await settle(); };
const back = async () => { await act(async () => { for (const cb of [...h.seen]) cb(true); }); await settle(); };
const setDue = async (day: string) => {
  const input = document.querySelector<HTMLInputElement>('[aria-label="Due"]');
  await act(async () => { if (input) { input.value = day; input.dispatchEvent(new Event("input", { bubbles: true })); } });
};
const whens = () => h.asked.filter((a) => (a as unknown[])[0] === WHEN_ACTION);

it("asks Schedule nothing for a task without a meeting", async () => {
  await seed(NOTE);
  await openTask();
  await until(() => expect(rows()).toEqual(["Launch notes Notes"]));
  expect([whens(), line()]).toEqual([[], null]);
});

it("says when a meeting is next, and opens it on the day it is on now", async () => {
  await seed(MEETING, NOTE);
  await openTask();
  await until(() => expect(rows()).toEqual(["Design review Tomorrow 2 – 3 PM", "Launch notes Notes"]));
  expect(whens()[0]).toEqual([WHEN_ACTION, { ids: ["e1"] }]);
  await press("Open Design review in Schedule");
  expect(h.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.schedule", view: "main", params: { eventId: "e1", day: "2026-12-24" } });
  // Moved and given another name there meanwhile: read again when the person is back, and still not kept here.
  says([{ ...REVIEW, title: "Design sign-off", start: "2026-12-22T14:00", end: "2026-12-22T15:00" }]);
  await back();
  expect(rows()[0]).toBe("Design sign-off Was yesterday");
  expect(Object.values(net.stored("board.work"))).toContainEqual(expect.objectContaining({ title: "Design review", back: MEETING.back }));
});

it("says that a meeting is gone and only lets it be taken off, and puts it back with Undo", async () => {
  says([{ id: "e1", gone: true }]);
  await seed(MEETING);
  await openTask();
  await until(() => expect(rows()).toEqual(["Design review No longer on the schedule"]));
  expect(names()).toEqual(["Remove Design review from this task"]);
  await press("Remove Design review from this task");
  expect(work()?.querySelector('[role="status"]')?.textContent).toBe("Removed “Design review”.Undo");
  await press("Undo");
  await until(() => expect(rows()).toHaveLength(1));
  expect(document.activeElement).toBe(button("Remove Design review from this task"));
  expect(Object.values(net.stored("board.work"))).toEqual([{ t: "work", v: 1, task: "t1", at: expect.any(Number), ...MEETING }]);
});

it.each([
  ["Schedule is not here, or an older one", () => { h.actions = [{ id: "schedule.about.list.v1" }]; }],
  ["Schedule refuses", () => { h.answer = { status: "denied", error: { code: "forbidden", message: "No" } }; }],
  ["the event has not reached this device yet", () => says([{ id: "e1", gone: true }], NOW - 60_000)],
])("shows the link like any other when %s", async (_why, set) => {
  set();
  await seed(MEETING);
  tasks = [task({ due: "2026-12-23" })];
  await openTask();
  await until(() => expect(rows()).toEqual(["Design review Schedule"]));
  expect(line()).toBeNull();
  await press("Open Design review in Schedule");
  expect(h.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.schedule", view: "main", params: { ...MEETING.back } });
});

it("says that the meeting is after the due date the moment the date is moved, with nothing saved and nothing asked again", async () => {
  await seed(MEETING);
  await openTask();
  await until(() => expect(rows()[0]).toContain("Tomorrow"));
  expect(line()).toBe("");
  const before = [whens().length, h.request.mock.calls.length];
  await setDue("2026-12-23");
  expect(line()).toBe("Design review is after the due date");
  await setDue("2026-12-24");
  expect(line()).toBe("Design review is on the day it is due");
  await setDue("2026-12-25");
  expect(line()).toBe("");
  await setDue("");
  expect(line()).toBe("");
  expect([whens().length, h.request.mock.calls.length]).toEqual(before);
});

it("says nothing about the due date of a finished task", async () => {
  tasks = [task({ column: "done", due: "2026-12-23" })];
  await seed(MEETING);
  await openTask();
  await until(() => expect(rows()[0]).toContain("Tomorrow"));
  expect(line()).toBe("");
});
