// @vitest-environment happy-dom
// Start what you planned: the card, its order beside the other cards, the next event in it, and what follows its block.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const BLOCKS = "schedule.blocks.list.v1", EVENTS = "schedule.events.list.v1", TODAY = "teamboard.today.list.v1", LIST = "teamboard.tasks.list.v1", UPDATE = "teamboard.task.update.v1";
const DAY = "2026-06-03", at = (h: number, m = 0) => new Date(2026, 5, 3, h, m).getTime();
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Finished" }];
type Task = { id: string; title: string; columnId: string; updatedAt: number };
let root: HTMLDivElement, tasks: Task[], picked: string[], board: object, blocks: object[];
const flush = async () => { for (let r = 0; r < 6; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(text) && !b.closest("[hidden]"));
const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.click(); }); await flush(); };
const card = () => root.querySelector(".planned .next-say")?.textContent;
const starts = () => host.callsTo("focus.session.start.v1").map((c) => c.input);
const move = (id: string, column: string) => { const t = tasks.find((x) => x.id === id); if (!t) throw new Error("This task is not on the board."); t.columnId = column; t.updatedAt++; return t; };
const provide = () => {
  host.state.actions.set(BLOCKS, () => ({ blocks, now: Date.now() }));
  host.state.actions.set(TODAY, () => ({ day: DAY, tasks: picked.flatMap((id) => tasks.filter((x) => x.id === id)).map((t) => { const { id } = t; return { id, title: t.title, minutes: 30, column: "", columnId: t.columnId, due: null, done: t.columnId === "done" }; }) }));
  host.state.actions.set(LIST, () => ({ board: { columns, ...board }, tasks: structuredClone(tasks) }));
  host.state.actions.set(UPDATE, (i) => ({ task: structuredClone(move(String(i.id), String(i.column))) }));
};

beforeEach(() => {
  host.reset();
  vi.useFakeTimers({ toFake: ["Date"], now: at(10, 10) });
  root = document.createElement("div"); document.body.append(root);
  host.state.settings = { labsPlannedNext: true };
  tasks = [{ id: "tsk_1", title: "Write the launch announcement", columnId: "doing", updatedAt: 1 }, { id: "tsk_2", title: "Review the budget", columnId: "todo", updatedAt: 1 }, { id: "tsk_3", title: "Book the venue", columnId: "todo", updatedAt: 1 }];
  picked = ["tsk_2", "tsk_1"]; board = {};
  blocks = [{ id: "e1", title: "Write the launch announcement", start: at(10), end: at(11), day: DAY, taskId: "tsk_1" }, { id: "e2", title: "Focus time", start: at(14), end: at(15), day: DAY }];
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

describe("start what you planned", () => {
  it("off, asks no other app anything", async () => {
    provide(); host.state.settings = {};
    await mount();
    expect(root.querySelector(".planned")).toBeNull();
    expect(host.state.calls.some((c) => c.name === BLOCKS || c.name === TODAY)).toBe(false);
  });

  it("with neither app here, shows nothing and says nothing", async () => {
    await mount();
    expect(root.querySelector(".next-step, .lab-line, [role=alert]")).toBeNull();
    expect(host.state.calls.some((c) => c.name === BLOCKS || c.name === TODAY)).toBe(false);
  });

  it("shows the time block that is on and starts it to its end, for its task", async () => {
    provide(); await mount();
    expect(host.callsTo(BLOCKS)[0]?.input).toEqual({ from: DAY, to: DAY });
    expect(card()).toMatch(/^Planned now, until 11:00\sAM: Write the launch announcement$/);
    expect(starts()).toEqual([]);
    await press("Start 50 min");
    expect(starts()).toEqual([{ title: "Write the launch announcement", minutes: 50, linkedTaskId: "tsk_1", expectedWorkspace: "local:one" }]);
    expect(host.store().get("focus.session")).toMatchObject({ linkedTaskId: "tsk_1", linkedPlace: { workspace: "local:one" }, durationMin: 50 });
    expect(root.querySelector(".planned")).toBeNull();
  });

  it("keeps what comes later behind one press, each with its own Start", async () => {
    provide(); await mount();
    expect(button("Start 60 min")).toBeUndefined();
    await press("Later today");
    expect([...root.querySelectorAll(".planned-later li")].map((l) => l.querySelector(".planned-t")?.textContent)).toEqual(["Focus time", "Review the budget"]);
    await press("Start 30 min");
    expect(starts()[0]).toMatchObject({ title: "Review the budget", minutes: 30, linkedTaskId: "tsk_2" });
  });

  it("Not now puts it aside for the day, over a reload, with an undo that keeps focus", async () => {
    provide(); await mount();
    await press("Not now");
    expect(card()).toBeUndefined();
    expect(root.querySelector(".planned")?.textContent).toContain("Put aside for today.");
    expect(document.activeElement?.textContent).toBe("Undo");
    await press("Undo");
    expect(card()).toContain("Write the launch announcement");
    expect(document.activeElement?.textContent).toBe("Start 50 min");
    await press("Not now");
    act(() => render(null, root)); await mount();
    expect(card()).toBeUndefined();
    // The plan has moved on: what is next now is something else.
    vi.setSystemTime(at(11, 1));
    await act(async () => host.tick()); await flush();
    expect(card()).toMatch(/^Planned next, 2:00\sPM to 3:00\sPM: Focus time$/);
  });

  it("goes on with one app when the other fails", async () => {
    provide(); host.state.actions.set(BLOCKS, () => { throw new Error("Refused"); });
    await mount();
    expect(card()).toBe("Next on your list for today: Review the budget");
    expect(root.querySelector("[role=alert]")).toBeNull();
  });

  it("speaks before a next step, one card at a time, and the task list leaves its tasks out", async () => {
    provide();
    host.state.settings = { labsPlannedNext: true, labsNextStep: true, labsFocusTasks: true };
    host.store().set("focus.nextSteps", [{ id: "s", title: "Spec", step: "draft the risks", at: Date.now() - 1000 }]);
    await mount();
    expect(root.querySelectorAll(".next-card")).toHaveLength(1);
    expect([...root.querySelectorAll(".lab-task-t")].map((t) => t.textContent)).toEqual(["Book the venue"]);
    await press("Not now");
    expect(root.querySelectorAll(".next-card")).toHaveLength(1);
    expect(root.querySelector(".next-card")?.textContent).toContain("draft the risks");
    expect(root.querySelectorAll(".lab-task-t")).toHaveLength(3);
  });

  it("drops a slow answer from the workspace that was left", async () => {
    let answer: (v: unknown) => void = () => {};
    provide(); host.state.actions.set(BLOCKS, () => new Promise((r) => { answer = r; }));
    await mount();
    host.state.actions.clear();
    await act(async () => host.setContext({ workspace: "local:two" })); await flush();
    await act(async () => answer({ blocks })); await flush();
    expect(card()).toBeUndefined();
  });
});

describe("the next event and the plan", () => {
  // As Schedule answers Focus: the person's own time blocks are busy events without a title.
  const events = (...list: [string, string][]) => host.state.actions.set(EVENTS, () => ({ events: list.map(([title, start]) => (title ? { id: title, title, start: `${DAY}T${start}` } : { title: "Busy", busy: true, start: `${DAY}T${start}` })) }));
  const line = () => [...root.querySelectorAll(".event-line p")].map((p) => p.textContent?.replace(/\s/g, " "));

  it("are one card, whose block ends before the event, and its own time blocks are not said twice", async () => {
    provide(); events(["", "10:00"], ["Design review", "10:45"], ["", "14:00"]);
    await mount();
    expect(line()).toEqual(["Design review starts at 10:45 AM, in 35 minutes."]);
    expect(root.querySelector(".next-card .event-line")).toBeTruthy();
    expect(button("Focus until")).toBeUndefined();
    await press("Start 30 min");
    expect(starts()[0]).toMatchObject({ title: "Write the launch announcement", minutes: 30, linkedTaskId: "tsk_1" });
  });

  it("say nothing more when only the plan is ahead, also once it is put aside", async () => {
    provide(); events(["", "10:00"], ["", "11:00"], ["", "14:00"]);
    blocks = [...blocks, { id: "e3", title: "Second thing", start: at(11), end: at(12), day: DAY }];
    await mount();
    expect(card()).toContain("Planned now");
    expect(line()).toEqual([]);
    await press("Not now");
    expect(line()).toEqual([]);
  });

  it("offer the typed intention until the event", async () => {
    provide(); events(["Design review", "11:00"]);
    await mount();
    await act(async () => { const i = root.querySelector<HTMLInputElement>(".intention input"); if (!i) throw new Error("No intention"); i.value = "Something else"; i.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Focus until 10:55");
    expect(starts()[0]).toMatchObject({ title: "Something else", minutes: 45 });
    expect(starts()[0]).not.toHaveProperty("linkedTaskId");
  });

  it("while a block runs, a time block that comes next has its name, and the block's own does not stand in its way", async () => {
    provide(); events(["", "10:20"], ["", "10:40"]);
    blocks = [{ id: "e1", title: "Write the launch announcement", start: at(10, 20), end: at(11), day: DAY, taskId: "tsk_1" }, { id: "e2", title: "Focus time", start: at(10, 40), end: at(11, 40), day: DAY }];
    await mount(); await press("Start 40 min");
    expect(line()).toEqual(["Focus time starts at 10:40 AM, before this block ends."]);
    act(() => render(null, root)); await mount();
    expect(line()).toEqual(["Focus time starts at 10:40 AM, before this block ends."]);
  });
});

describe("after a planned block", () => {
  const finishBlock = async () => { await press("Start 50 min"); await press("Finish early"); };

  it("the task is asked about first, then what is next shows", async () => {
    provide(); await mount(); await finishBlock();
    expect(card()).toBeUndefined();
    await press("Mark done on Board");
    expect(tasks[0]?.columnId).toBe("done");
    expect(root.querySelector(".task-after")?.textContent).toContain("Moved to Finished on Board.");
    expect(card()).toMatch(/Focus time$/);
    await press("Undo");
    expect(tasks[0]?.columnId).toBe("doing");
  });

  it("goes on with the same task in a new block, unless Start would do just that", async () => {
    provide(); await mount(); await finishBlock();
    vi.setSystemTime(at(10, 20));
    await press("Keep going");
    expect(starts()[1]).toEqual({ title: "Write the launch announcement", minutes: 50, linkedTaskId: "tsk_1", expectedWorkspace: "local:one" });
    host.state.settings = { labsFocusTasks: true };
    vi.setSystemTime(at(11, 20)); act(() => render(null, root)); await mount();
    await press("Book the venue"); await press("Start another 25m"); await press("Finish early");
    expect(button("Mark done on Board")).toBeTruthy();
    expect(button("Keep going")).toBeUndefined();
  });

  it("knows the task of a block another app started, and leaves out what is not a task id", async () => {
    provide(); host.state.settings = {};
    await host.mini.call("focus.session.start.v1", { title: "From the board", linkedTaskId: "tsk_2" });
    await mount(); await press("Finish early");
    expect(button("Mark done on Board")).toBeTruthy();
    vi.setSystemTime(at(10, 40));
    await host.mini.call("focus.session.start.v1", { title: "Not an id", linkedTaskId: "<b> no" });
    expect(host.store().get("focus.session")).not.toHaveProperty("linkedTaskId");
  });

  it("in a team workspace, a block another app started keeps its board: only opened from another project", async () => {
    const team = { workspace: "w1", account: "acc", org: "o1", project: "p1" };
    host.setContext(team); provide(); host.state.settings = {};
    await host.mini.call("focus.session.start.v1", { title: "Book the venue", linkedTaskId: "tsk_3" });
    await mount(); await press("Finish early");
    expect(button("Mark done on Board")).toBeTruthy();
    await act(async () => host.setContext({ ...team, project: "p2" })); await flush();
    expect(button("Mark done on Board")).toBeUndefined();
    await press("Open task");
    expect(host.state.opened).toEqual([{ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_3" }, context: team }]);
  });
});
