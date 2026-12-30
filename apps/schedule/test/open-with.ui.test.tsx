// @vitest-environment happy-dom
// "Open with Asha and Ben: 3" in an event's dialog, in the whole app: when the line is there, what a row opens, and one press
// that puts it on the meeting's list and one that takes it off again.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asha, ben, button, buttons, click, lab, me, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { answer } from "./waits";
import { App } from "../src/App";
import { runAddPoint, runTakePoint } from "../src/sharePoint";

// Monday 5 February 2024.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const todo = (n: number, person = "Asha") => ({ noteId: "n_a", note: "Trip", text: `Thing ${n}`, open: `${n}:${person}: thing ${n}`, person, date: "2024-01-30" });
const ADD = "notes.meeting.add.v1", UNDO = "notes.meeting.undo.v1", ABOUT = "notes.todos.about.v1", TASKS = "teamboard.tasks.list.v1", PEOPLE = "teamboard.project.people.v1";
const HERE = [ABOUT, ADD, UNDO, TASKS, PEOPLE].map((id) => ({ id }));
let answers: Record<string, unknown>;
const asked = (id: string) => lab.call.mock.calls.filter(([a]) => a === id).map(([, i]) => i);
const wait = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await wait(20); };
const openEvent = async (title: string) => { await click([...root.querySelectorAll<HTMLElement>("button[data-event]")].find((b) => b.textContent?.includes(title)), title); await wait(); };
const box = () => document.querySelector(".open-with");
const head = () => box()?.querySelector<HTMLElement>(".mini-disc-head");
const lines = () => [...(box()?.querySelectorAll(".ow-open") ?? [])].map((b) => [...b.children].map((c) => c.textContent).join(" | "));

beforeEach(() => {
  setUp(on(5, 7));
  lab.actions = HERE;
  answers = { [ABOUT]: { todos: [todo(1), todo(2, "Ben")] }, [ADD]: { id: "b_1", added: true, waiting: true }, [UNDO]: { removed: true }, [PEOPLE]: { people: [me, asha, ben] },
    [TASKS]: { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "t1", title: "Prepare the demo", column: "To do", columnId: "todo", assignee: "Asha", createdBy: "Rico", due: "2024-02-09" }] } };
  lab.call.mockImplementation(async (action) => { const a = answers[action]; if (a instanceof Error) throw a; return a instanceof Promise ? await a : a ?? {}; });
  lab.shared.rows = [row("a", { title: "Workshop", start: on(6, 9), end: on(6, 11), attendees: [asha, ben] }), row("z", { title: "Alone", start: on(7, 9), end: on(7, 10) }), row("o", { title: "Earlier", start: on(5, 5), end: on(5, 6), attendees: [asha] })];
  lab.mine.rows = [row("b", { title: "Set aside", start: on(8, 9), end: on(8, 10), attendees: [asha], about: { app: "dev.mini.teamboard", task: "t1", title: "Set aside" } as never }), row("d", { title: "Coffee", start: on(9, 9), end: on(9, 10), attendees: [asha] })];
});
afterEach(tearDown);

it("asks when the event is opened, says one folded line, and lists where each thing is", async () => {
  await start();
  expect(asked(ABOUT)).toEqual([]);
  await openEvent("Workshop");
  expect(asked(ABOUT)).toEqual([{ people: ["Asha", "Ben"], limit: 50 }]);
  expect(head()?.textContent).toBe("Open with Asha and Ben: 3");
  expect(head()?.getAttribute("aria-expanded")).toBe("false");
  await click(head(), "the line");
  expect(lines()).toEqual(["Prepare the demo | Asha · Board, due Fri", "Thing 1 | Asha · from Trip, Jan 30", "Thing 2 | Ben · from Trip, Jan 30"]);
  expect(box()?.textContent?.match(/Only you see this\./g)).toHaveLength(1);
  await click(box()?.querySelectorAll<HTMLElement>(".ow-open")[1], "a to-do");
  await click(box()?.querySelectorAll<HTMLElement>(".ow-open")[0], "a task");
  expect(lab.openView.mock.calls).toEqual([[{ app: "dev.mini.notes", view: "main", params: { noteId: "n_a", todo: "1:Asha: thing 1" } }], [{ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } }]]);
});

it("puts a row on this meeting's list once, also on two presses, and takes it off again", async () => {
  await start();
  await openEvent("Workshop");
  await click(head(), "the line");
  const bring = () => button("Bring up, Thing 1");
  await act(async () => { bring()?.click(); bring()?.click(); await new Promise((r) => setTimeout(r, 5)); });
  expect(asked(ADD)).toEqual([{ key: "a", title: "Workshop", start: on(6, 9), end: on(6, 11), text: "Asha: Thing 1", from: { app: "dev.mini.notes", label: "Notes", params: { noteId: "n_a" } }, expectedWorkspace: "team:first" }]);
  expect(box()?.querySelectorAll(".ow-listed")).toHaveLength(1);
  expect(bring()).toBeUndefined();
  await press("Undo, Thing 1");
  await wait();
  expect(asked(UNDO)).toEqual([{ id: "b_1", expectedWorkspace: "team:first" }]);
  expect(bring()).toBeTruthy();
});

it("says that it waits when Mini asks first, and puts it on the list once after Allow", async () => {
  await start();
  await openEvent("Workshop");
  await click(head(), "the line");
  const said = () => box()?.querySelector(".ow-said[role=alert]")?.textContent;
  lab.asks = ADD;
  await press("Bring up, Thing 1"); await wait();
  expect(said()).toBe("It waits for your approval in Mini.");
  await act(async () => answer("denied")); await wait();
  expect([said(), asked(ADD)]).toEqual(["It was not added. You did not allow it.", []]);
  await press("Bring up, Thing 1"); await wait();
  lab.asks = "";
  await act(async () => answer("allowed")); await wait();
  expect([said(), asked(ADD).length, box()?.querySelectorAll(".ow-listed").length]).toEqual([undefined, 1, 1]);
});

it("says so when it was on the list already, was refused, or could not be taken off", async () => {
  await start();
  await openEvent("Workshop");
  await click(head(), "the line");
  answers[ADD] = { id: "b_1", added: false, waiting: true };
  await press("Bring up, Thing 1"); await wait();
  expect(box()?.querySelectorAll(".ow-listed")).toHaveLength(1);
  expect(button("Undo, Thing 1")).toBeUndefined();
  answers[ADD] = new Error("There are 40 things to bring up at this meeting already. Take some off first.");
  await press("Bring up, Thing 2"); await wait();
  expect(box()?.querySelector('[role="alert"]')?.textContent).toContain("Take some off first.");
  expect(button("Bring up, Thing 2")).toBeTruthy();
  answers[ADD] = { id: "b_2", added: true, waiting: false };
  answers[UNDO] = { removed: false, message: "The line was changed in the notes since, so it stays there." };
  await press("Bring up, Thing 2"); await wait();
  await press("Undo, Thing 2"); await wait();
  expect(box()?.querySelector('[role="alert"]')?.textContent).toBe("The line was changed in the notes since, so it stays there.");
  expect(button("Undo, Thing 2")).toBeUndefined();
});

it("shows six rows, then the rest on a press", async () => {
  answers[ABOUT] = { todos: Array.from({ length: 9 }, (_, i) => todo(i + 1)) };
  answers[TASKS] = { tasks: [] };
  await start();
  await openEvent("Workshop");
  expect(head()?.textContent).toBe("Open with Asha: 9");
  await click(head(), "the line");
  expect(lines()).toHaveLength(6);
  expect(lines()[0]).toBe("Thing 1 | from Trip, Jan 30");
  await press("Show more");
  expect(lines()).toHaveLength(9);
  expect(button("Show more")).toBeUndefined();
});

it("draws nothing without anything open, without the apps, for someone alone and for time set aside for a task", async () => {
  await start();
  // What is asked at the start is only whether the task of the time set aside is done (spent.ts).
  const before = asked(TASKS).length;
  for (const title of ["Alone", "Set aside"]) { await openEvent(title); expect(box(), title).toBeNull(); expect(asked(ABOUT)).toEqual([]); await press(button("Cancel") ? "Cancel" : "Close"); }
  lab.actions = [];
  await openEvent("Workshop");
  expect(box()).toBeNull();
  expect(asked(ABOUT).concat(asked(PEOPLE))).toEqual([]);
  expect(asked(TASKS)).toHaveLength(before);
  await press("Cancel");
  lab.actions = HERE; answers[ABOUT] = new Error("no"); answers[TASKS] = "odd";
  await openEvent("Workshop");
  expect(box()).toBeNull();
});

it("an Only me event says nothing of who sees it, and one that is over has nothing to bring up at", async () => {
  await start();
  await openEvent("Coffee");
  await click(head(), "the line");
  expect(box()?.textContent).not.toContain("Only you see this");
  expect(button("Bring up, Thing 1")).toBeTruthy();
  await press("Cancel");
  await openEvent("Earlier");
  await click(head(), "the line");
  expect(buttons(box() as Element).some((b) => b.textContent === "Bring up")).toBe(false);
});

it("what answers late joins a line that is there and folded, and never makes a new one", async () => {
  let late: (v: unknown) => void = () => {};
  const tasks = answers[TASKS];
  answers[TASKS] = new Promise((r) => { late = r; });
  await start();
  await openEvent("Workshop");
  expect(box()).toBeNull();
  await wait(650);
  expect(head()?.textContent).toBe("Open with Asha and Ben: 2");
  await act(async () => { late(tasks); await new Promise((r) => setTimeout(r, 5)); });
  expect(head()?.textContent).toBe("Open with Asha and Ben: 3");
  await press("Cancel");
  answers[ABOUT] = { todos: [] };
  answers[TASKS] = new Promise((r) => { late = r; });
  await openEvent("Workshop");
  await wait(650);
  await act(async () => { late(tasks); await new Promise((r) => setTimeout(r, 5)); });
  expect(box()).toBeNull();
});

it("says where Bring up puts a row before it is pressed", async () => {
  await start();
  await openEvent("Workshop");
  await click(head(), "the line");
  expect(box()?.textContent).toContain("Only you see this. Bring up puts it in your own notes for this event.");
});

it("reads again when Schedule is back in view: what is done is gone, also while the rows are shown", async () => {
  await start();
  await openEvent("Workshop");
  await click(head(), "the line");
  answers[ABOUT] = { todos: [todo(2, "Ben")] };
  answers[TASKS] = { tasks: [] };
  await act(async () => { lab.onVisibility?.(true); await new Promise((r) => setTimeout(r, 5)); });
  expect(lines()).toEqual(["Thing 2 | from Trip, Jan 30"]);
});

describe("for everyone in the meeting", () => {
  const points = () => (lab.talk.rows as { id: string; value: unknown }[]).filter((r) => r.id.startsWith("p~")).map((r) => r.value as { text: string; name: string; event: string; start: number });
  const says = () => box()?.querySelector(".mini-disc-body > .ow-said")?.textContent;
  const choice = (name: string) => [...(box()?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])].find((b) => b.textContent === name);

  it("starts on the person's own notes each time, and says who will see it before anything is added", async () => {
    await start();
    for (const _ of [1, 2]) {
      await openEvent("Workshop");
      await click(head(), "the line");
      expect(choice("Only my notes")?.getAttribute("aria-checked")).toBe("true");
      expect(says()).toBe("Only you see this. Bring up puts it in your own notes for this event.");
      await click(choice("Everyone in the meeting"), "everyone");
      expect(says()).toBe("Bring up puts it under What to talk about, with your name. Asha and Ben will see it. Anyone who can open this schedule can too.");
      await press("Cancel");
    }
    expect(points()).toEqual([]);
  });

  it("puts a row on the event's shared list once, takes it off again, and leaves the notes alone", async () => {
    await start();
    await openEvent("Workshop");
    await click(head(), "the line");
    await click(choice("Everyone in the meeting"), "everyone");
    const bring = () => button("Bring up, Thing 1");
    await act(async () => { bring()?.click(); bring()?.click(); await new Promise((r) => setTimeout(r, 5)); });
    expect(points()).toEqual([expect.objectContaining({ text: "Asha: Thing 1", name: "Rico", event: "a", start: on(6, 9) })]);
    expect(asked(ADD)).toEqual([]);
    expect(box()?.querySelector(".ow-listed")?.textContent).toBe("On the shared list");
    // The two lists are apart: it is not in the notes, and can still go there.
    await click(choice("Only my notes"), "notes");
    expect(bring()).toBeTruthy();
    expect(box()?.querySelector(".ow-listed")).toBeNull();
    await click(choice("Everyone in the meeting"), "everyone");
    await press("Undo, Thing 1"); await wait();
    expect(points()).toEqual([]);
    expect(bring()).toBeTruthy();
    expect(asked(UNDO)).toEqual([]);
  });

  it("says why when it is refused, and is not offered to a role that only looks or without a shared list", async () => {
    await start();
    await openEvent("Workshop");
    await click(head(), "the line");
    await click(choice("Everyone in the meeting"), "everyone");
    lab.talk.batch.mockRejectedValueOnce(new Error("The Portal did not answer."));
    await press("Bring up, Thing 1"); await wait();
    expect(box()?.querySelector('[role="alert"]')?.textContent).toBe("The Portal did not answer.");
    expect(button("Bring up, Thing 1")).toBeTruthy();
    await press("Cancel");
    await openEvent("Coffee");
    await click(head(), "the line");
    expect(choice("Everyone in the meeting")).toBeUndefined();
    expect(button("Bring up, Thing 1")).toBeTruthy();
    await press("Cancel");
    await act(async () => { lab.talk.readOnly = true; lab.talk.tell(); });
    await openEvent("Workshop");
    await click(head(), "the line");
    expect(choice("Everyone in the meeting")).toBeUndefined();
  });
});

it("answers Board while it is open: the point is on that time of the event, and Undo takes it off", async () => {
  await start();
  const board = { kind: "app", appId: "dev.mini.teamboard" };
  const put = await runAddPoint({ key: "a", start: on(6, 9), text: "Write the launch post", expectedWorkspace: "team:first" }, board);
  await wait();
  expect(put).toMatchObject({ added: true });
  await openEvent("Workshop");
  expect(document.querySelector(".talk-text")?.textContent ?? document.body.textContent).toContain("Write the launch post");
  await press(button("Cancel") ? "Cancel" : "Close");
  expect(await runAddPoint({ key: "me:d", start: on(9, 9), text: "x" }, board)).toEqual({ added: false, message: "That event has no list that others see, so nothing was added." });
  expect(await runTakePoint({ id: put.id, version: put.version }, board)).toEqual({ removed: true });
  expect(lab.talk.rows.filter((r) => r.id.startsWith("p~"))).toEqual([]);
});
