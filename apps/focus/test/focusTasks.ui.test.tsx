// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const LAB = "labsFocusTasks", LIST = "teamboard.tasks.list.v1";
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const board = (n: number) => ({ board: { columns }, tasks: Array.from({ length: n }, (_, i) => ({ id: `tsk_${i}`, title: `Task ${i}`, columnId: "doing", due: null })) });
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(text));
const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.click(); }); await flush(); };
const rows = () => [...root.querySelectorAll<HTMLButtonElement>(".lab-task")];
const intention = () => { const i = root.querySelector<HTMLInputElement>(".intention input"); if (!i) throw new Error("No intention"); return i; };
const link = () => host.store().get("focus.taskLink") as { startedAt: string; taskId: string } | undefined;

beforeEach(() => { host.reset(); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

describe("off", () => {
  it("asks Board nothing and leaves no trace", async () => {
    host.finishedBefore(); // someone new is offered a few things to focus on (suggest.ui.test.tsx)
    host.state.actions.set(LIST, () => board(3));
    await mount();
    await press("Start 25m");
    expect(root.querySelector("[class*='lab-']")).toBeNull();
    expect(host.callsTo(LIST)).toEqual([]);
    expect(link()).toBeUndefined();
  });
});

describe("on", () => {
  beforeEach(() => { host.state.settings = { [LAB]: true }; });

  it("fills the intention, waits for Start, and opens the task once that block is done", async () => {
    host.state.actions.set(LIST, () => board(7));
    await mount();
    expect(host.callsTo(LIST).map((c) => c.input)).toEqual([{ limit: 500 }]);
    expect(rows()).toHaveLength(3);
    expect(rows()[1]?.textContent).toBe("Task 1Doing");
    await act(async () => { rows()[1]?.click(); });
    expect(intention().value).toBe("Task 1");
    expect(rows()[1]?.getAttribute("aria-pressed")).toBe("true");
    expect(host.callsTo("focus.session.start.v1")).toEqual([]);
    await press("Start 25m");
    expect(rows()).toHaveLength(0);
    const session = host.store().get("focus.session") as { startedAt: string; title: string };
    expect(session.title).toBe("Task 1");
    expect(link()).toEqual({ startedAt: session.startedAt, taskId: "tsk_1", place: { workspace: "local:one" } });
    expect(button("Open task")).toBeUndefined();
    await press("Finish early");
    await press("Open task");
    expect(host.state.opened).toEqual([{ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" } }]);
    expect(host.state.calls.every((c) => c.name.startsWith("focus.") || c.name === "actions.list" || c.name === LIST)).toBe(true);
  });

  it("is one stop for Tab, with the arrows, Home and End between the tasks", async () => {
    host.state.actions.set(LIST, () => board(12));
    await mount();
    await press("Show more");
    const key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await flush(); };
    expect(rows()).toHaveLength(12);
    act(() => rows()[0]?.focus());
    await key("ArrowDown");
    expect(document.activeElement).toBe(rows()[1]);
    expect(rows().filter((b) => b.tabIndex === 0)).toEqual([rows()[1]]);
    await key("End");
    expect(document.activeElement).toBe(rows()[11]);
    await key("Home");
    expect(document.activeElement).toBe(rows()[0]);
  });

  it("opens the task on the board it came from after a move to another project", async () => {
    host.setContext({ workspace: "local:one", account: "a", project: "p1" });
    host.state.actions.set(LIST, () => board(1));
    await mount();
    await press("Task 0"); await press("Start 25m"); await press("Finish early");
    await act(async () => host.setContext({ workspace: "local:one", account: "a", project: "p2" }));
    await press("Open task");
    expect(host.state.opened).toEqual([{ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_0" }, context: { workspace: "local:one", account: "a", project: "p1" } }]);
  });

  it("keeps the link over a reload, and forgets it on cancel and on the next block", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 5, 3, 10) });
    host.state.actions.set(LIST, () => board(1));
    await mount();
    await press("Task 0"); await press("Start 25m");
    act(() => render(null, root));
    await mount();
    await press("Finish early");
    expect(button("Open task")).toBeTruthy();
    vi.setSystemTime(new Date(2026, 5, 3, 11));
    await act(async () => { intention().value = "Something else"; intention().dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Start another 25m");
    expect(link()).toBeUndefined();
    await press("Finish early");
    expect(button("Open task")).toBeUndefined();
    vi.setSystemTime(new Date(2026, 5, 3, 12));
    await press("Task 0"); await press("Start another 25m");
    expect(link()?.taskId).toBe("tsk_0");
    await press("Cancel");
    expect(link()).toBeUndefined();
    expect(button("Open task")).toBeUndefined();
  });

  it("shows more in place and puts focus on the first new task", async () => {
    host.state.actions.set(LIST, () => board(7));
    await mount();
    await press("Show more");
    expect(rows()).toHaveLength(7);
    expect(document.activeElement).toBe(rows()[3]);
    expect(button("Show more")).toBeUndefined();
  });

  it("never asks a board that is not here, and stays quiet when the list of actions cannot be read", async () => {
    await mount();
    expect(host.callsTo(LIST)).toEqual([]);
    expect(root.querySelector("[class*='lab-']")).toBeNull();
    host.state.actions.set(LIST, () => board(1));
    host.state.listing = () => { throw new Error("no"); };
    await act(async () => host.emit("visibility", true)); await flush();
    expect(host.callsTo(LIST)).toEqual([]);
  });

  it("says one quiet line for a failure or no tasks, and a block still starts", async () => {
    host.state.actions.set(LIST, () => { throw new Error("Refused"); });
    await mount();
    expect(root.querySelector(".lab-line")?.textContent).toContain("could not be read");
    host.state.actions.set(LIST, () => board(0));
    await press("Try again");
    expect(root.querySelector(".lab-line")?.textContent).toBe("No open tasks on your board.");
    await press("Start 25m");
    expect(host.store().get("focus.session")).toMatchObject({ status: "active" });
  });

  it("does not list tasks while a block runs, even when Focus opens onto one", async () => {
    host.state.actions.set(LIST, () => board(2));
    await host.mini.call("focus.session.start.v1", { title: "Running" });
    await mount();
    expect(host.callsTo(LIST)).toEqual([]);
    expect(rows()).toHaveLength(0);
  });

  it("takes the list away at once when switched off, and leaves a finished block its task", async () => {
    host.state.actions.set(LIST, () => board(2));
    await mount();
    await press("Task 0"); await press("Start 25m"); await press("Finish early");
    await act(async () => host.setLab(LAB, false));
    expect(root.querySelector("[class*='lab-']")).toBeNull();
    expect(button("Open task")).toBeTruthy();
    expect(link()?.taskId).toBe("tsk_0");
    const before = host.state.calls.length;
    await act(async () => { host.emit("visibility", true); }); await flush();
    expect(host.state.calls.slice(before).every((c) => c.name.startsWith("focus.") || c.name === "actions.list")).toBe(true);
    await act(async () => host.setLab(LAB, true)); await flush();
    expect(button("Open task")).toBeTruthy();
    // The finished block's own task has its buttons above, so the list has the other one.
    expect(rows().map((r) => r.querySelector(".lab-task-t")?.textContent)).toEqual(["Task 1"]);
  });

  it("drops a slow answer from the board of the workspace that was left", async () => {
    let answer: (v: unknown) => void = () => {};
    host.state.actions.set(LIST, () => new Promise((r) => { answer = r; }));
    await mount();
    host.state.actions.set(LIST, () => board(0));
    await act(async () => host.setContext({ workspace: "local:two" })); await flush();
    await act(async () => answer(board(4))); await flush();
    expect(rows()).toHaveLength(0);
    expect(root.querySelector(".lab-line")?.textContent).toContain("No open tasks");
  });
});
