// @vitest-environment happy-dom
// Start what you planned, and Finish the task from Focus: the card, its order beside the other cards, and the task's move to done.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const BLOCKS = "schedule.blocks.list.v1", TODAY = "teamboard.today.list.v1", LIST = "teamboard.tasks.list.v1", UPDATE = "teamboard.task.update.v1";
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
  host.state.actions.set(UPDATE, () => { throw new Error("Asked without the way that can wait."); });
  host.onInvoke(({ input }) => { const i = input as { id: string; column: string }; return { status: "ok", output: { task: structuredClone(move(i.id, i.column)) } }; });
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
    expect(host.state.calls.every((c) => c.name.startsWith("focus."))).toBe(true);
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

describe("finish the task from Focus", () => {
  const finishBlock = async () => { await press("Start 50 min"); await press("Finish early"); };

  it("moves the task to the board's done column, then shows what is next, and takes it back", async () => {
    provide(); await mount(); await finishBlock();
    // One question at a time: the plan waits for the answer.
    expect(card()).toBeUndefined();
    await press("Done with this task");
    expect(host.state.invokes).toEqual([{ op: "invoke", action: UPDATE, input: { id: "tsk_1", column: "done" }, waitMs: 0 }]);
    expect(root.querySelector(".finish-line")?.textContent).toContain("The task is in Finished.");
    expect(document.activeElement?.textContent).toBe("Undo");
    expect(card()).toMatch(/Focus time$/);
    await press("Undo");
    expect(tasks[0]?.columnId).toBe("doing");
    expect(root.querySelector(".finish-line")?.textContent).toBe("Back in Doing.");
    expect(document.activeElement?.textContent).toBe("Done with this task");
  });

  it("leaves the task alone when it has changed since", async () => {
    provide(); await mount(); await finishBlock(); await press("Done with this task");
    move("tsk_1", "done");
    await press("Undo");
    expect(tasks[0]?.columnId).toBe("done");
    expect(root.querySelector("[role=alert]")?.textContent).toBe("The task has changed since, so it stays where it is.");
  });

  it("goes on with the same task in a new block", async () => {
    provide(); await mount(); await finishBlock();
    vi.setSystemTime(at(10, 20));
    await press("Keep going");
    expect(starts()[1]).toEqual({ title: "Write the launch announcement", minutes: 50, linkedTaskId: "tsk_1", expectedWorkspace: "local:one" });
  });

  it("only opens the task on a board that reviews before done", async () => {
    board = { doneColumn: "done" }; provide(); await mount(); await finishBlock();
    expect(button("Done with this task")).toBeUndefined();
    expect(root.querySelector(".finish-line")?.textContent).toBe("This board reviews a task before it is done. Open it to send it on.");
    await press("Open task");
    expect(host.state.opened).toEqual([{ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" } }]);
  });

  it("says when a yes is needed first, moves the task on it, and says so when it is refused", async () => {
    provide(); await mount(); await finishBlock();
    let allowed = false, decide: (v: unknown) => void = () => {};
    host.onInvoke(({ op, input }) => {
      if (op === "wait") return new Promise((r) => { decide = r; });
      const i = input as { id: string; column: string };
      return allowed ? { status: "ok", output: { task: structuredClone(move(i.id, i.column)) } } : { status: "pending", request: "req_1" };
    });
    await press("Done with this task");
    expect(root.querySelector(".finish-line")?.textContent).toBe("Mini needs your yes first. Allow it in Requests and the task moves.");
    await act(async () => decide({ status: "denied" })); await flush();
    expect(root.querySelector("[role=alert]")?.textContent).toBe("The task was not moved. You did not allow it.");
    await press("Done with this task");
    allowed = true;
    await act(async () => decide({ status: "allowed" })); await flush();
    expect(tasks[0]?.columnId).toBe("done");
    expect(root.querySelector("[role=alert]")).toBeNull();
  });

  it("asks the board when the answer was lost, instead of guessing", async () => {
    provide(); await mount(); await finishBlock();
    host.onInvoke(() => { move("tsk_1", "done"); throw Object.assign(new Error("late"), { code: "timeout" }); });
    await press("Done with this task");
    expect(root.querySelector(".finish-line")?.textContent).toContain("The task is in Finished.");
    host.onInvoke(() => { throw Object.assign(new Error("late"), { code: "timeout" }); });
    await press("Undo");
    expect(root.querySelector("[role=alert]")?.textContent).toBe("The task was not moved back. Mini could not confirm it. Open the task to see where it is.");
  });

  it("knows the task of a block another app started, and a task that is not there is harmless", async () => {
    provide(); host.state.settings = { labsFocusTasks: true };
    await host.mini.call("focus.session.start.v1", { title: "From the board", linkedTaskId: "tsk_2" });
    await mount(); await press("Finish early");
    expect(button("Done with this task")).toBeTruthy();
    vi.setSystemTime(at(10, 30));
    await host.mini.call("focus.session.start.v1", { title: "Stale", linkedTaskId: "tsk_404" });
    await flush(); await press("Finish early");
    expect(root.querySelector(".finish-task")).toBeNull();
    vi.setSystemTime(at(10, 40));
    await host.mini.call("focus.session.start.v1", { title: "Not an id", linkedTaskId: "<b> no" });
    expect(host.store().get("focus.session")).not.toHaveProperty("linkedTaskId");
  });

  it("in a team workspace, works on the board in front and only opens a task of another project", async () => {
    const team = { workspace: "w1", account: "acc", org: "o1", project: "p1" };
    host.setContext(team); provide(); await mount(); await finishBlock();
    expect(host.callsTo(LIST).at(-1)?.input).toEqual({ limit: 500 });
    await press("Done with this task");
    expect(tasks[0]?.columnId).toBe("done");
    vi.setSystemTime(at(14, 5));
    await host.mini.call("focus.session.start.v1", { title: "Book the venue", linkedTaskId: "tsk_3" }); await flush();
    await press("Finish early");
    await act(async () => host.setContext({ ...team, project: "p2" })); await flush();
    expect(button("Done with this task")).toBeUndefined();
    await press("Open task");
    expect(host.state.opened).toEqual([{ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_3" }, context: team }]);
  });

  it("no longer asks the day after", async () => {
    provide(); await mount(); await finishBlock();
    vi.setSystemTime(at(33));
    host.state.actions.delete(BLOCKS); host.state.actions.delete(TODAY);
    act(() => render(null, root)); await mount();
    expect(root.querySelector(".finish-task")).toBeNull();
  });
});
