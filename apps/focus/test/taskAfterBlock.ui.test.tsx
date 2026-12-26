// @vitest-environment happy-dom
// A block that starts from a Board task: handed over by another app, and marked done on its board once it ends.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const LIST = "teamboard.tasks.list.v1", MOVE = "teamboard.task.update.v1";
const TASK = { id: "tsk_1", title: "Write the launch post" };
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
let at = "doing", onBoard = false;
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 6; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(text));
const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.focus(); b.click(); }); await flush(); };
const intention = () => root.querySelector<HTMLInputElement>(".intention input")?.value;
const says = () => root.querySelector(".task-after")?.textContent ?? "";
const hand = async (params: Record<string, unknown>, h?: { initial: boolean; resume: boolean }) => { await act(async () => host.hand(params, h)); await flush(); };
const board = () => {
  host.state.actions.set(LIST, () => ({ board: { columns, ...(onBoard ? { finishOnBoard: true } : {}) }, tasks: [{ ...TASK, columnId: at }] }));
  host.state.actions.set(MOVE, (i) => { at = String(i.column); return { task: { ...TASK, columnId: at } }; });
};
const finished = async () => { host.state.params = { task: TASK }; await mount(); await press("Start 25m"); await press("Finish early"); };

beforeEach(() => { host.reset(); at = "doing"; onBoard = false; board(); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

describe("handed over from a task", () => {
  it("fills the intention and links the block, with no lab on and nothing started", async () => {
    host.state.params = { task: TASK };
    await mount();
    expect(intention()).toBe(TASK.title);
    expect(host.callsTo("focus.session.start.v1")).toEqual([]);
    expect(host.callsTo(LIST)).toEqual([]);
    await press("Start 25m");
    const { startedAt } = host.store().get("focus.session") as { startedAt: string };
    expect(host.store().get("focus.taskLink")).toEqual({ startedAt, taskId: "tsk_1", place: { workspace: "local:one" } });
  });

  it("takes a later one in the open view, and leaves a restored window and a bad one alone", async () => {
    await mount();
    await hand({ task: { id: "nope", title: "Bad" } });
    await hand({ task: TASK }, { initial: true, resume: true });
    expect(intention()).toBe("");
    await hand({ task: TASK });
    expect(intention()).toBe(TASK.title);
  });

  it("arrives with the move to its workspace and still links", async () => {
    await mount();
    await act(async () => { host.setContext({ workspace: "local:two" }); host.hand({ task: { ...TASK, place: { workspace: "local:two" } } }); }); await flush();
    expect(intention()).toBe(TASK.title);
    await press("Start 25m");
    expect(host.store("local:two").get("focus.taskLink")).toMatchObject({ taskId: "tsk_1" });
  });

  it("waits while another block runs, and says so", async () => {
    await mount();
    await press("Start 25m");
    await hand({ task: TASK });
    expect(root.querySelector(".handed")?.textContent).toBe(`“${TASK.title}” is ready for your next block.`);
    expect(host.store().get("focus.session")).toMatchObject({ title: "Deep block", status: "active" });
    await press("Finish early");
    expect(intention()).toBe(TASK.title);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 60_000 });
    await press("Start another 25m");
    expect(root.querySelector(".handed")).toBeNull();
    expect(host.store().get("focus.session")).toMatchObject({ title: TASK.title });
  });
});

describe("once the block ends", () => {
  it("moves the task to done with one press, sends only its column, and puts it back", async () => {
    await finished();
    expect(button("Open task")).toBeTruthy();
    const b = button("Mark done in Board");
    await act(async () => { b?.focus(); b?.click(); b?.click(); }); await flush();
    expect(host.callsTo(MOVE).map((c) => c.input)).toEqual([{ id: "tsk_1", column: "done" }]);
    expect(says()).toContain("Moved to Done on Board.");
    expect(says()).not.toMatch(/[Oo]thers/);
    expect(document.activeElement?.textContent).toBe("Undo");
    await press("Undo");
    expect(at).toBe("doing");
    expect(says()).toContain("Moved back to Doing.");
    expect(document.activeElement).toBe(button("Mark done in Board"));
  });

  it("leaves a task somebody moved since where it is", async () => {
    await finished();
    await press("Mark done in Board");
    at = "todo";
    await press("Undo");
    expect(at).toBe("todo");
    expect(host.callsTo(MOVE)).toHaveLength(1);
    expect(says()).toContain("The task was moved to To do since, so it was left there.");
  });

  it("offers only Open task for one that is done, gone or on another board, and moves none that was finished meanwhile", async () => {
    await finished();
    at = "done";
    await press("Mark done in Board");
    expect(host.callsTo(MOVE)).toEqual([]);
    expect(says()).toContain("The task is already in Done on Board.");
    expect(button("Mark done")).toBeUndefined();
    at = "doing";
    await act(async () => { host.setContext({ workspace: "local:one", account: "a", project: "p2" }); }); await flush();
    expect(button("Mark done")).toBeUndefined();
    expect(button("Open task")).toBeTruthy();
  });

  it("does not offer it when Board has no way to move a task", async () => {
    host.state.actions.delete(MOVE);
    await finished();
    expect(button("Mark done")).toBeUndefined();
    expect(button("Open task")).toBeTruthy();
  });

  it("says when it waits for the person's answer, and what a refusal means", async () => {
    let decide: (v: true | { code: string; message: string }) => void = () => {};
    host.state.rule = (_name, waiting) => { waiting(); return new Promise((r) => { decide = r; }); };
    await finished();
    await press("Mark done in Board");
    expect(says()).toContain("Waiting for your answer in Requests.");
    await act(async () => decide({ code: "request_denied", message: "The request was denied." })); await flush();
    expect(root.querySelector(".task-after [role=alert]")?.textContent).toBe("The task was not moved. You did not allow it.");
    expect(at).toBe("doing");
    host.state.rule = async () => true;
    await press("Mark done in Board");
    expect(at).toBe("done");
  });

  it("reads the board when Board's answer was lost, instead of guessing", async () => {
    await finished();
    host.state.actions.set(MOVE, () => { at = "done"; throw Object.assign(new Error("lost"), { code: "network_error" }); });
    await press("Mark done in Board");
    expect(says()).toContain("Moved to Done on Board.");
  });

  it("only opens a team's task, which a person finishes on the board itself", async () => {
    host.state.context = { workspace: "ws", account: "a", org: "o", project: "p1" };
    onBoard = true;
    await finished();
    expect(button("Mark done")).toBeUndefined();
    expect(button("Open task")).toBeTruthy();
  });
});
