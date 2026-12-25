// @vitest-environment happy-dom
// The Agent's next steps as a list in Schedule, and the button on an event that asks the Agent.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, click, field, handOver, lab, me, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const steps = [
  { kind: "task", text: "Send the deck", who: "me", from: "send the deck" }, { kind: "task", text: "Ask legal", who: ben.id, name: "Ben", due: "2024-02-09" },
  { kind: "event", text: "Next review", date: "2024-02-12", time: "10:00", minutes: 45 }, { kind: "person", text: "Zoe Lin, zoe@z.co" },
];
const params = (over = {}) => ({ meetingSteps: { v: 1, event: "a", title: "Launch review", when: "Mon 5 Feb", workspace: "team:first", steps, ...over } });
const rows = () => [...document.querySelectorAll<HTMLElement>(".ms-row")];
const boxes = () => rows().map((r) => r.querySelector("input")?.checked);
const calls = (action: string) => lab.call.mock.calls.filter(([a]) => a === action).map(([, i]) => i);

beforeEach(() => {
  setUp(on(5, 15));
  lab.shared.rows = [row("a", { title: "Launch review", host: me, attendees: [asha, ben], start: on(5, 10), end: on(5, 11) })];
  lab.actions = ["teamboard.task.create.v1", "teamboard.tasks.list.v1", "teamboard.project.people.v1", "agent.ask.v1", "notes.meeting.find.v1", "notes.meeting.start.v1"].map((id) => ({ id }));
  lab.apps = [{ id: "dev.mini.notes", enabled: true }];
  lab.call.mockImplementation(async (a) => a === "teamboard.project.people.v1" ? { people: [me, asha, ben] } : a === "teamboard.tasks.list.v1" ? { board: { columns: [] }, tasks: [] }
    : a === "teamboard.task.create.v1" ? { task: { id: "t1" } } : a === "notes.meeting.find.v1" ? { note: { noteId: "n_1", openTodos: 1 } } : {});
});
afterEach(tearDown);

it("shows the steps with only the person's own ticked, and adds what is ticked on the press and nothing before", async () => {
  await start();
  await handOver(params());
  await settle();
  expect(boxes()).toEqual([true, false, true, undefined]);
  expect(rows()[1]?.textContent).toContain("Board task for Ben, by Fri, Feb 9");
  expect(document.body.textContent).toContain("Everyone here can see the Board.");
  expect(calls("teamboard.task.create.v1")).toEqual([]);
  await press("Add 2 steps");
  await settle();
  expect(calls("teamboard.task.create.v1")).toEqual([{ title: "Send the deck", notes: "From “Launch review”, Mon 5 Feb.", assignee: "me" }]);
  // Time in Schedule is the person's own, and nobody is asked to it.
  expect(lab.mine.rows.map((r) => r.value)).toEqual([expect.objectContaining({ title: "Next review", attendees: [], start: on(12, 10) })]);
  expect(lab.shared.rows).toHaveLength(1);
  expect(rows()[0]?.textContent).toContain("On the Board");
  // Pressed again there is only what is left.
  expect(button("Add")?.hasAttribute("disabled")).toBe(true);
  await click(rows()[1]?.querySelector("input"), "tick Ben's");
  expect(document.body.textContent).toContain("Ben will see their task on the Board");
  await press("Add 1 step");
  await settle();
  expect(calls("teamboard.task.create.v1")[1]).toEqual({ title: "Ask legal", notes: "From “Launch review”, Mon 5 Feb.", assignee: `user:${ben.id}`, due: "2024-02-09" });
});

it("says that the Board is look only, and offers no task, to somebody who may only look at it", async () => {
  const { mini } = await import("@mini/sdk");
  Object.assign(mini.collab, { teamScope: () => ({ capabilities: { canWrite: false } }) });
  try {
    await start();
    await handOver(params());
    await settle();
    expect(rows()[0]?.textContent).toContain("You can only look at the Board here.");
    expect(boxes()).toEqual([false, false, true, undefined]);
  } finally { delete (mini.collab as { teamScope?: unknown }).teamScope; }
});

it("hands a person to People to be looked over there, and says so when a task was refused", async () => {
  await start();
  await handOver(params());
  await settle();
  await press("Add “Zoe Lin, zoe@z.co” to People…");
  expect(lab.openView).toHaveBeenCalledWith({ app: "dev.mini.people", view: "main", params: { intent: "share.text", data: { text: "Zoe Lin, zoe@z.co" }, from: "dev.mini.schedule" } });
  lab.call.mockImplementation(async (a) => { if (a === "teamboard.task.create.v1") throw new Error("You can only read this board"); return {}; });
  await press("Add 2 steps");
  await settle();
  expect(rows()[0]?.textContent).toContain("Not added. You can only read this board.");
  expect(rows()[2]?.textContent).toContain("In your schedule");
});

it("asks who a step is for before anything is added", async () => {
  await start();
  await handOver(params({ steps: [{ kind: "task", text: "Call the printer", name: "Asha" }] }));
  await settle();
  expect(rows()[0]?.textContent).toContain("for who?");
  await click(rows()[0]?.querySelector("input"), "tick");
  await press("Add 1 step");
  await settle();
  expect(rows()[0]?.textContent).toContain("Choose who does it.");
  expect(rows()[0]?.querySelector("select")).toBeTruthy();
  expect(calls("teamboard.task.create.v1")).toEqual([]);
});

it("adds nothing for a meeting of another workspace, and does not come back once it was closed", async () => {
  await start();
  await handOver(params({ workspace: "team:other" }));
  await settle();
  expect(rows()).toHaveLength(0);
  expect(document.body.textContent).toContain("another workspace or project");
  await press("Close");
  await handOver(params(), { initial: true });
  await settle();
  await press("Cancel");
  await handOver(params(), { initial: true });
  await settle();
  expect(rows()).toHaveLength(0);
});

it("asks the Agent from the event only on a press, with the event beside the words", async () => {
  await start();
  await handOver({ eventId: "a", day: "2024-02-05" });
  await settle();
  await vi.waitFor(() => expect(button("Find next steps")).toBeTruthy());
  expect(lab.openView).not.toHaveBeenCalled();
  await press("Find next steps");
  expect(lab.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.agent", view: "panel", params: expect.objectContaining({
    prompt: "Turn the notes of “Launch review” into next steps for me to look over.", send: true, attachments: [expect.objectContaining({ label: "Launch review", text: expect.stringContaining("is a") })],
  }) }));
});

it("does not hand the Agent an event only the person sees until they let Chat read those", async () => {
  lab.mine.rows = [row("p", { title: "Dentist", host: me, attendees: [asha], start: on(6, 10), end: on(6, 11) })];
  await start();
  await handOver({ eventId: "p", day: "2024-02-06" });
  await settle();
  await vi.waitFor(() => expect(button("Prepare me")).toBeTruthy());
  await press("Prepare me");
  expect(lab.openView).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Let Chat read my Only me events");
});

it("lies over the event the Agent was asked from, which stays open with what was typed in it", async () => {
  await start();
  await handOver({ eventId: "a", day: "2024-02-05" });
  await settle();
  await type("Title", "Launch review, part 2");
  await handOver(params());
  await settle();
  const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
  expect(dialogs.map((d) => !!d.querySelector(".ms-row"))).toEqual([false, true]);
  await press("Cancel", dialogs[1]);
  expect(rows()).toHaveLength(0);
  expect(field("Title").value).toBe("Launch review, part 2");
});
