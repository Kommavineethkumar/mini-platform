// @vitest-environment happy-dom
// The line over a draft, "What you said, what happened" and "Up next into tasks", as a person meets them.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { body, box, button, cap, click, fake, local, mount, must, post, request, reset, root, saveLocal, send, settle, SHARED, state, type } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";

const MONDAY = local(2026, 12, 14), NOW = local(2026, 12, 16);
const weekday = new Date(MONDAY).toLocaleDateString(undefined, { weekday: "long" });
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const task = (id: string, title: string, column = "todo", rest: object = {}) => ({ id, title, column, columnId: column, updatedAt: MONDAY - 1, ...rest });
const openView = vi.fn();
const usual = must(cap.getMockImplementation(), "cap"), asked = must(request.getMockImplementation(), "request");
let sent: { input: Record<string, unknown>; idempotencyKey: string }[] = [], provides: string[] = [], answer: () => unknown;
const said = () => root.querySelector(".said-card"), left = () => root.textContent?.includes("Pick up where you left off");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  saveLocal([post("last", MONDAY, body("- Old", "- Plan the launch\n- Write the guide\n- Ring Theo", "- Keys"))]);
  state.tasks = [task("1", "Plan the launch", "done", { updatedAt: MONDAY + 5 }), task("2", "Write the guide", "doing"), task("3", "Someday"), task("4", "Old", "done", { updatedAt: MONDAY + 5 })];
  sent = []; provides = ["teamboard.tasks.list.v1", "teamboard.task.create.v1", "teamboard.task.delete.v1"]; answer = () => undefined;
  openView.mockReset();
  Object.assign(fake.ui, { openView });
  vi.spyOn(fake, "call").mockImplementation((async (action: string, input: { id: string }) => {
    if (action === "teamboard.task.delete.v1") { state.tasks = state.tasks.filter(t => (t as { id: string }).id !== input.id); return { deleted: true }; }
    return { board: { columns }, tasks: state.tasks };
  }) as never);
  cap.mockImplementation(async (name, op, a) => {
    if (name === "actions.invoke" && op === "list") return { actions: provides.map(id => ({ id })) };
    if (name === "actions.invoke" && op === "invoke") {
      const call = a as unknown as (typeof sent)[number];
      sent.push(call);
      const other = answer();
      if (other) return other;
      const made = task(`new${sent.length}`, String(call.input.title));
      state.tasks = [...state.tasks, made];
      return { status: "ok", output: { task: made } };
    }
    return usual(name, op, a);
  });
});
afterEach(async () => { await reset(); cap.mockImplementation(usual); request.mockImplementation(asked); vi.restoreAllMocks(); vi.useRealTimers(); });
const titles = () => state.tasks.map(t => (t as { title: string }).title);
const focused = () => document.activeElement;

it("the draft adds to typed text, says what it went by, and offers the other open tasks", async () => {
  await mount(App);
  await type("Completed", "Typed first");
  await click("Draft from my tasks");
  expect(box("Completed").value).toBe("Typed first\n- Plan the launch");
  expect(box("Up next").value).toBe("- Write the guide");
  const line = () => root.querySelector(".kept-draft")?.textContent;
  expect(line()).toBe(`Added 2 lines from your tasks since your check-in on ${weekday}. Undo 1 more open task. Add it`);
  await click("Add it");
  expect(box("Up next").value).toBe("- Write the guide\n- Someday");
  expect(line()).toBe("Added 1 line from your other open tasks. Undo");
  await click("Undo"); // only the last press; the draft keeps its own Undo
  expect(box("Up next").value).toBe("- Write the guide");
  expect(line()).toContain("Undo 1 more open task. Add it");
  // Finished on the Board in the meantime: the draft's own line moves with it.
  state.tasks = [task("1", "Plan the launch", "done", { updatedAt: MONDAY + 5 }), task("2", "Write the guide", "done", { updatedAt: NOW })];
  await click("Draft from my tasks");
  expect(box("Completed").value).toBe("Typed first\n- Plan the launch\n- Write the guide");
  expect(box("Up next").value).toBe("");
  await click("Post check-in");
  expect(line()).toBeUndefined();
  // Nothing is new after posting, and the open task is still there to add.
  state.tasks = [...state.tasks, task("3", "Someday")];
  await click("Draft from my tasks");
  expect(line()).toBe("Nothing new in your tasks since your check-in today. 1 more open task. Add it");
});

it("both new switches off: no trace and nothing asked", async () => {
  saveLocal([post("last", MONDAY, body("- Old", "- Plan the launch", ""))]); // a blocker would ask for the Board by itself
  await mount(App);
  expect(said()).toBeNull();
  await type("Up next", "Something new");
  await click("Post check-in");
  expect(root.textContent).toContain("Check-in posted.");
  expect(root.querySelector(".next-offer")).toBeNull();
  expect(fake.call).not.toHaveBeenCalled();
  // Once, for whether a reminder could be shown here (OwnReminder.tsx): nothing about the Board.
  expect(cap.mock.calls.filter(c => c[0] === "actions.invoke")).toEqual([["actions.invoke", "list", {}]]);
});

it("says what became of the last plan, opens its tasks, and carries what is not done", async () => {
  await mount(App, { labsSaidAndDone: true });
  const fold = must(said()?.querySelector("button"), "folded line");
  expect(fold.textContent).toBe("Last time you planned 3 things: 1 done, 1 under way, 1 not on the board.");
  expect(fold.getAttribute("aria-expanded")).toBe("false");
  await act(async () => { fold.click(); });
  expect([...must(said(), "card").querySelectorAll("li")].map(l => l.textContent)).toEqual(["Plan the launchDone", "Write the guideUnder way", "Ring TheoNot on the board"]);
  await act(async () => { must(said()?.querySelector<HTMLButtonElement>("li button"), "task").click(); });
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "1" } });
  await type("Up next", "write the guide.");
  await click("Carry 1 into Up next");
  expect(box("Up next").value).toBe("write the guide.\n- Ring Theo");
  await click("Take it back out");
  expect(box("Up next").value).toBe("write the guide.");
  await click("Post check-in");
  expect(said()).toBeNull();
});

it("with Pick up where you left off on too, one of them shows: this one once the Board knows a line", async () => {
  const both = { labsSaidAndDone: true, labsLeftOff: true };
  await mount(App, both);
  expect([!!said(), left()]).toEqual([true, false]);
  await reset();
  saveLocal([post("last", MONDAY, body("", "- Nobody knows this one", ""))]);
  await mount(App, both);
  expect([!!said(), left()]).toEqual([false, true]);
  await reset();
  provides = [];
  saveLocal([post("last", MONDAY, body("", "- Plan the launch", ""))]);
  await mount(App, both);
  expect([!!said(), left()]).toEqual([false, true]);
});

it("offers what the board lacks, adds only the chosen lines, one after another, and opens them", async () => {
  await mount(App, { labsNextToTasks: true });
  await type("Up next", "- Write the guide\n- Call the venue\n- Order the cake\n- Think about spring");
  await click("Post check-in");
  expect(must(root.querySelector(".next-offer"), "offer").textContent).toContain("Check-in posted. 3 lines in your Up next are not on the board.");
  // One notice at a time: the offer says it, so the line at the top is empty again.
  expect(root.textContent?.match(/Check-in posted/g)).toHaveLength(1);
  await click("Make them tasks");
  expect(focused()).toBe(root.querySelector(".next-row input"));
  const boxes = () => [...root.querySelectorAll<HTMLInputElement>(".next-row input[type=checkbox]")];
  await act(async () => { boxes()[2]?.click(); });
  const day = must(root.querySelector<HTMLInputElement>('.next-row input[type=date]'), "date");
  await act(async () => { day.value = "2026-12-20"; day.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Make 2 tasks");
  expect(sent.map(s => s.input)).toEqual([{ title: "Call the venue", due: "2026-12-20", assignee: "me" }, { title: "Order the cake", assignee: "me" }]);
  expect(new Set(sent.map(s => s.idempotencyKey)).size).toBe(2);
  expect(boxes()).toHaveLength(1);
  await act(async () => { must([...root.querySelectorAll<HTMLButtonElement>(".next-added button")].find(b => b.textContent?.startsWith("Order the cake")), "added").click(); });
  expect(openView).toHaveBeenLastCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "new2" } });
  expect(focused()?.textContent).toContain("Call the venue"); // nothing is left to make, so focus is on what was made
  boxes()[0]?.focus();
  await act(async () => { boxes()[0]?.click(); });
  must(button("Make 1 task"), "add").focus();
  await click("Make 1 task");
  expect(root.textContent).toContain("“Think about spring” is on the board.");
  expect(focused()?.textContent).toContain("Call the venue");
  await click("Close");
  expect(root.querySelector(".lab-card")).toBeNull();
  expect(focused()).toBe(box("Completed"));
});

it("a refusal is said beside its line, and a second try adds it once", async () => {
  await mount(App, { labsNextToTasks: true });
  await type("Up next", "Call the venue");
  await click("Post check-in");
  await click("Make it a task");
  answer = () => ({ status: "denied", error: { code: "forbidden", message: "You can only read this board." } });
  await click("Make 1 task");
  expect(root.querySelector('.next-card [role="alert"]')?.textContent).toBe("“Call the venue” was not added to the board. You can only read this board.");
  answer = () => undefined;
  await click("Make 1 task");
  expect(state.tasks.filter(t => (t as { title: string }).title === "Call the venue")).toHaveLength(1);
  expect(root.querySelector('.next-row')).toBeNull();
});

it("a press can be taken back whole, and the lines are offered again", async () => {
  await mount(App, { labsNextToTasks: true });
  await type("Up next", "Call the venue\nOrder the cake");
  await click("Post check-in");
  await click("Make them tasks");
  await click("Make 2 tasks");
  expect(root.textContent).toContain("2 tasks are on the board.");
  await click("Undo");
  expect(root.textContent).toContain("2 tasks are off the board again.");
  expect(titles().filter(t => ["Call the venue", "Order the cake"].includes(t))).toEqual([]);
  await click("Make 2 tasks");
  expect(titles().filter(t => ["Call the venue", "Order the cake"].includes(t))).toHaveLength(2);
  expect(new Set(sent.map(s => s.idempotencyKey)).size).toBe(4);
});

it("a line that is a blocker too is one task: either way of making it finds the other's", async () => {
  await mount(App, { labsNextToTasks: true });
  await type("Up next", "Call the venue");
  await type("Blockers", "Call the venue");
  await click("Post check-in");
  await click("Make it a task");
  await click("Make a task"); // under the check-in, as a blocker
  await click("Make 1 task");
  expect(titles().filter(t => t === "Call the venue")).toHaveLength(1);
  expect(sent).toHaveLength(1);
  expect(button("Undo")).toBeDefined(); // only where the task was made
  expect(root.querySelector(".next-card")?.textContent).not.toContain("Undo");
});

it("the same plan again, once its task is finished, is a new task", async () => {
  await mount(App, { labsNextToTasks: true });
  for (const n of [1, 2]) {
    await type("Up next", "Weekly report");
    await click("Post check-in");
    await click("Make it a task");
    await click("Make 1 task");
    expect(titles().filter(t => t === "Weekly report")).toHaveLength(n);
    state.tasks = state.tasks.map(t => ((t as { title: string }).title === "Weekly report" ? { ...(t as object), column: "done", columnId: "done" } : t)) as typeof state.tasks;
  }
});

it("is not shown when everything is on the board, or when the Board is not here", async () => {
  await mount(App, { labsNextToTasks: true });
  await type("Up next", "Write the guide\nsomeday");
  await click("Post check-in");
  expect(root.querySelector(".next-offer")).toBeNull();
  provides = ["teamboard.tasks.list.v1"];
  await type("Up next", "Call the venue");
  await click("Post check-in");
  expect(root.querySelector(".next-offer")).toBeNull();
});

it("in a shared project: goes by my own check-in, by id, and my tasks", async () => {
  Object.assign(state, { context: SHARED, updates: [post("theirs", MONDAY + 60_000, body("", "- Not mine", ""), { id: "u2", name: "Asha" }), post("mine", MONDAY, body("- Old", "- Plan the launch", ""), { id: "me1", name: "Me" })] });
  request.mockImplementation(async (account, method, path, data) => {
    if (method === "GET" && path.includes("/board")) return { board: { columns }, tasks: path.includes("assignee=me") ? [task("1", "Plan the launch", "done", { updatedAt: MONDAY + 5 }), task("5", "Launch day", "todo", { blocked: true, blockedBy: [{ id: "9", title: "Get the keys" }] })] : state.tasks };
    return asked(account, method, path, data);
  });
  await mount(App, { labsSaidAndDone: true, labsNextToTasks: true });
  expect(said()?.textContent).toContain("Last time you planned 1 thing: done.");
  await click("Draft from my tasks");
  expect(box("Completed").value).toBe("- Plan the launch");
  expect(box("Blockers").value).toBe("- Launch day (waiting on “Get the keys”)");
  expect(root.querySelector(".kept-draft")?.textContent).toBe(`Added 2 lines from your tasks since your check-in on ${weekday}. Undo`);
  await type("Up next", "Call the venue");
  await click("Post check-in");
  await settle();
  await click("Make it a task");
  await click("Make 1 task");
  expect(sent.map(s => s.input)).toEqual([{ title: "Call the venue", assignee: "me" }]);
  await send("context", { ...SHARED, project: "p2" });
  expect(root.querySelector(".next-row, .next-added")).toBeNull();
});
