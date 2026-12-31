// @vitest-environment happy-dom
// "Meetings on Board tasks" (Labs) in the whole app: what an open event offers, what one press hands to Board, and that nothing of
// an Only me event in a team ever gets there.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, click, event, lab, me, press, root, row, setLabs, setUp, tearDown, type } from "./labsHarness";

const at = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (load) => {
  const mock = (await import("./labsHarness")).sdkMock(await load<object>());
  Object.defineProperty(mock.mini, "context", { get: () => at.context });
  return mock;
});
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Monday 5 February 2024, before the working day.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const TASKS = "teamboard.work.tasks.v1", BOARD = "dev.mini.teamboard";
const LOGIN = { id: "tsk_1", title: "Fix login", column: "In progress", done: false, assignee: "Priya" };
let answer: () => Promise<unknown>;
const asked = () => lab.call.mock.calls.filter(([a]) => a === TASKS).map(([, input]) => input);
const settle = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const start = async (labs: Record<string, unknown> = { labsEventTasks: true }) => {
  lab.settings = labs;
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await settle(20);
};
const openEvent = async (title: string, nth = 0) => {
  await click([...root.querySelectorAll<HTMLElement>("button[data-event]")].filter((b) => b.textContent?.includes(title))[nth], title);
  await settle();
};
const line = () => document.querySelector<HTMLElement>(".known .on-tasks");
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
/** Back to Schedule from another view, later than the last look. */
const back = async () => { vi.setSystemTime(Date.now() + 5000); await act(async () => { lab.onVisibility?.(true); window.dispatchEvent(new Event("focus")); }); await settle(); };
const sent = () => lab.openView.mock.calls.map(([o]) => o);

beforeEach(() => {
  setUp(on(5, 7));
  at.context = { account: "fixture", workspace: "team:first" };
  Object.assign(lab.shared.scope, { workspaceId: "team:first" });
  answer = async () => ({ tasks: [], total: 0 });
  lab.actions = [{ id: TASKS }];
  lab.call.mockImplementation(async (action) => (action === TASKS ? answer() : {}));
  lab.shared.rows = [row("a", { title: "Workshop", start: on(6, 9), end: on(6, 11), notes: "Bring the plan" }), row("w", { title: "Standup", start: on(5, 10), end: on(5, 11), repeat: "daily" })];
  lab.mine.rows = [row("p", { title: "Dentist", start: on(7, 9), end: on(7, 10) })];
});
afterEach(tearDown);

it("asks nothing and shows nothing with the switch off, and goes at once when it is turned off", async () => {
  await start({});
  await openEvent("Workshop");
  expect([line(), asked()]).toEqual([null, []]);
  await setLabs({ labsEventTasks: true }); await settle();
  expect(line()?.textContent).toBe("Add to a task…");
  await setLabs({}); await settle();
  expect(line()).toBeNull();
});

it("hands Board the saved event's title and the way back, and nothing else", async () => {
  await start();
  await openEvent("Workshop");
  expect(asked()).toEqual([{ from: "schedule", back: { eventId: "a", day: "2024-02-06" } }]);
  // What is typed and not saved is not the event yet.
  await type("Title", "Workshop, secret name");
  await press("Add to a task…");
  expect(sent()).toEqual([{ app: BOARD, view: "main", params: { addWork: { v: 1, id: expect.any(String), at: expect.any(Number), from: "schedule", title: "Workshop", back: { eventId: "a", day: "2024-02-06" } } } }]);
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("shows someone whose access is view only the tasks that are there, and no way to add, which Board would refuse", async () => {
  lab.mayWrite = false;
  await start();
  await openEvent("Workshop");
  expect(line()).toBeNull();
  answer = async () => ({ tasks: [LOGIN], total: 1 });
  await back();
  expect(line()?.textContent).toBe("On the Board: Fix login · In progress · Priya");
  await click(line()?.querySelector<HTMLElement>("button"), "the task");
  expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining("Fix login")]);
});

it("adds a repeating event from the day that was opened", async () => {
  await start();
  await openEvent("Standup", 2);
  await press("Add to a task…");
  expect(sent()[0]).toMatchObject({ params: { addWork: { title: "Standup", back: { eventId: "w", day: "2024-02-07" } } } });
});

it("never offers it for an Only me event in a team, and tells Board nothing of it", async () => {
  await start();
  await openEvent("Dentist");
  await back();
  expect(line()).toBeNull();
  expect([asked(), sent()]).toEqual([[], []]);
  expect(JSON.stringify(lab.call.mock.calls)).not.toMatch(/Dentist|"p"/);
});

it("does not offer it on time set aside for a task, which names that task already", async () => {
  at.context = { workspace: "local:me" };
  Object.assign(lab.shared.scope, { kind: "personal", workspaceId: "local:me" });
  lab.shared.rows = [row("a", { title: "Workshop", start: on(6, 9), end: on(6, 11), about: { app: BOARD, task: "tsk_1", title: "Fix login" } })];
  await start();
  await openEvent("Workshop");
  expect([line(), asked()]).toEqual([null, []]);
});

it("does not offer it when the schedule is another place's than the Board here", async () => {
  Object.assign(lab.shared.scope, { workspaceId: "team:other" });
  await start();
  await openEvent("Workshop");
  expect([line(), asked()]).toEqual([null, []]);
});

it("offers it for any event in a personal workspace", async () => {
  at.context = { workspace: "local:me" };
  Object.assign(lab.shared.scope, { kind: "personal", workspaceId: "local:me" });
  await start();
  await openEvent("Workshop");
  await press("Add to a task…");
  expect(sent()).toHaveLength(1);
});

it.each([["Board is not here", () => { lab.actions = [{ id: "teamboard.task.create.v1" }]; }], ["what is here cannot be told", () => { lab.actions = undefined as never; }]])("shows nothing when %s", async (_why, set) => {
  set();
  await start();
  await openEvent("Workshop");
  expect([line(), asked()]).toEqual([null, []]);
});

it("still offers it when a Board of before refuses the question", async () => {
  answer = async () => { throw new Error("invalid_input"); };
  await start();
  await openEvent("Workshop");
  expect(line()?.textContent).toBe("Add to a task…");
});

it("is not on a new event", async () => {
  await start();
  await press("New event"); await settle();
  expect([line(), asked()]).toEqual([null, []]);
});

it("says the one task it is on; behind it the task opens, or the event goes on another", async () => {
  answer = async () => ({ tasks: [LOGIN], total: 1 });
  await start();
  await openEvent("Workshop");
  const chip = line()?.querySelector("button");
  expect([chip?.textContent, chip?.getAttribute("aria-haspopup"), chip?.getAttribute("aria-expanded")]).toEqual(["On the Board: Fix login · In progress · Priya", "menu", "false"]);
  await click(chip, "the line");
  expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining("Fix login"), "Add to another task…"]);
  await click(rows()[0], "the task");
  expect(rows()).toEqual([]);
  expect(sent()).toEqual([{ app: BOARD, view: "main", params: { task: "tsk_1" } }]);
  await click(line()?.querySelector("button"), "the line");
  await click(rows()[1], "another task");
  expect(sent()[1]).toMatchObject({ params: { addWork: { from: "schedule", back: { eventId: "a" } } } });
});

it("counts several, and shows a task that was just picked when the person comes back", async () => {
  await start();
  await openEvent("Workshop");
  answer = async () => ({ tasks: [LOGIN, { id: "tsk_2", title: "Tell support", column: "Shipped", done: true }], total: 4 });
  await back();
  expect(line()?.textContent).toBe("On 4 tasks");
  // A Board that does not answer once keeps what it said.
  answer = async () => { throw new Error("offline"); };
  await back();
  expect(line()?.textContent).toBe("On 4 tasks");
  await click(line()?.querySelector("button"), "the line");
  expect(rows().map((r) => r.querySelector(".t")?.textContent)).toEqual(["Fix login, In progress · Priya", "Tell support, Done · Shipped", "2 more on the Board", "Add to another task…"]);
});

it("says why when the event is gone or its last change has not reached the team", async () => {
  await start();
  await openEvent("Workshop");
  lab.shared.rows = lab.shared.rows.map((r) => (r.id === "a" ? { ...r, pending: true as const } : r));
  await press("Add to a task…");
  expect(line()?.querySelector('[role="alert"]')?.textContent).toContain("has not reached your team yet");
  lab.shared.rows = lab.shared.rows.filter((r) => r.id !== "a");
  await press("Add to a task…");
  expect(line()?.querySelector('[role="alert"]')?.textContent).toContain("no longer on the schedule");
  expect(sent()).toEqual([]);
});

it("is there for someone who can only read the schedule", async () => {
  lab.shared.readOnly = true;
  lab.shared.rows = [{ id: "a", seq: 1, value: event({ title: "Workshop", start: on(6, 9), end: on(6, 11), host: me }) }];
  await start();
  await openEvent("Workshop");
  expect(button("Add to a task…")?.disabled).toBe(false);
});

it("says \"Add to a task…\" once: on the event's own line, else in the More menu, which makes a link only the person sees", async () => {
  const more = () => press("More", document.querySelector<HTMLElement>(".mini-dialog") ?? root);
  const inMenu = async () => { await more(); const said = rows().map((r) => r.textContent); await more(); expect(said).toContain("Send to…"); return said.includes("Add to a task…"); };
  await start();
  await openEvent("Workshop");
  expect([line()?.textContent, await inMenu()]).toEqual(["Add to a task…", false]);
  await press("Cancel");
  // An Only me event keeps the menu's.
  await openEvent("Dentist");
  expect([line(), await inMenu()]).toEqual([null, true]);
  await press("Cancel");
  // So does any event with the switch off, and with a Board that cannot say.
  await setLabs({}); await settle();
  await openEvent("Workshop");
  expect([line(), await inMenu()]).toEqual([null, true]);
  await press("Cancel");
  lab.actions = [];
  await setLabs({ labsEventTasks: true }); await settle();
  await openEvent("Workshop");
  expect([line(), await inMenu()]).toEqual([null, true]);
});
