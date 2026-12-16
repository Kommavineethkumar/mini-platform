// Repeating tasks on the personal board: finishing one adds the next, once, with the next due date.
import { describe, expect, it } from "vitest";
import { personalApi, personalKey } from "../src/personal";
import type { KvStore, PersonalState } from "../src/personal";
import type { Task } from "../src/core";

function memStore(): KvStore & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  return {
    map,
    get: async (key: string) => (map.has(key) ? JSON.parse(JSON.stringify(map.get(key))) : null),
    set: async (key: string, value: unknown) => { map.set(key, JSON.parse(JSON.stringify(value))); },
  };
}
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };
const WS = "local:ws_1";
/** Noon on a local day, so "today" is that day whatever zone the tests run in. */
const noon = (day: string) => { const [y, m, d] = day.split("-").map(Number); return new Date(y ?? 0, (m ?? 1) - 1, d ?? 1, 12).getTime(); };
function board(today = "2026-12-16", writer?: string) {
  const store = memStore();
  const clock = { day: today };
  const api = personalApi(store, { workspace: WS }, () => noon(clock.day), writer);
  const state = () => store.map.get(personalKey(WS)) as PersonalState;
  const other = (w: string) => personalApi(store, { workspace: WS }, () => noon(clock.day), w);
  return { api, store, clock, state, other };
}
const titled = (tasks: Task[], title: string) => tasks.filter((t) => t.title === title);

describe("a repeating task on the personal board", () => {
  it("is set with a due date, and says so on the task", async () => {
    const { api } = board();
    const t = await api.createTask({ title: "Water the plants", due: "2026-12-16", repeat: "weekly" });
    expect(t.repeat).toEqual({ every: "weekly", anchor: "2026-12-16" });
    expect((await api.task(t.id)).task.repeat).toEqual({ every: "weekly", anchor: "2026-12-16" });
  });

  it("needs a due date and a rule it knows, in plain words", async () => {
    const { api } = board();
    await expect(api.createTask({ title: "x", repeat: "weekly" })).rejects.toThrow("A repeating task needs a due date.");
    await expect(api.createTask({ title: "x", due: "2026-12-16", repeat: "hourly" as never })).rejects.toThrow('"repeat" must be daily, weekly, monthly or yearly.');
    const t = await api.createTask({ title: "x" });
    await expect(api.updateTask(t.id, { repeat: "daily" })).rejects.toThrow("A repeating task needs a due date.");
    expect((await api.task(t.id)).task.repeat).toBeUndefined();
  });

  it("finishing it adds the next one in the first column with the next due date, and the finished one stops repeating", async () => {
    const { api } = board();
    const t = await api.createTask({ title: "Pay rent", notes: "From the joint account", due: "2026-12-16", repeat: "monthly", labels: ["Home"], fields: { priority: "high" }, risk: "low" });
    await api.addComment(t.id, "Paid.");
    const done = await api.moveTask(t.id, "done");
    expect(done.column).toBe("done");
    expect(done.repeat).toBeUndefined();
    const next = must(done.repeatNext);
    expect(next).toMatchObject({ title: "Pay rent", notes: "From the joint account", column: "todo", due: "2027-01-16", labels: ["Home"], fields: { priority: "high" }, risk: "low", commentCount: 0 });
    expect(next.repeat).toEqual({ every: "monthly", anchor: "2026-12-16" });
    expect(next.id).not.toBe(t.id);
    const { tasks } = await api.board();
    expect(titled(tasks, "Pay rent").map((x) => [x.column, x.due, x.repeat?.every])).toEqual([["done", "2026-12-16", undefined], ["todo", "2027-01-16", "monthly"]]);
    // the answer's extra is never stored
    expect(tasks.every((x) => !("repeatNext" in x))).toBe(true);
  });

  it("finishing it by changing its status in the task does the same", async () => {
    const { api } = board();
    const t = await api.createTask({ title: "Stand-up notes", due: "2026-12-16", repeat: "daily" });
    const done = await api.updateTask(t.id, { column: "done" });
    expect(done.repeatNext).toMatchObject({ due: "2026-12-17", column: "todo" });
  });

  it("monthly on the 31st: the last day of a shorter month, then the 31st again", async () => {
    const { api, clock } = board("2027-01-31");
    let t = await api.createTask({ title: "Close the books", due: "2027-01-31", repeat: "monthly" });
    const dues: string[] = [];
    for (let i = 0; i < 4; i++) {
      clock.day = must(t.due);
      t = must((await api.moveTask(t.id, "done")).repeatNext);
      dues.push(must(t.due));
    }
    expect(dues).toEqual(["2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
  });

  it("finished late, the next one is not already overdue", async () => {
    const { api } = board("2026-12-16");
    const t = await api.createTask({ title: "Back up", due: "2026-12-01", repeat: "weekly" });
    expect((await api.moveTask(t.id, "done")).repeatNext?.due).toBe("2026-12-22");
  });

  it("adds one next task only: moving the finished one back and finishing it again adds no more", async () => {
    const { api } = board();
    const t = await api.createTask({ title: "Review inbox", due: "2026-12-16", repeat: "daily" });
    await api.moveTask(t.id, "done");
    await api.moveTask(t.id, "todo");
    const again = await api.moveTask(t.id, "done");
    expect(again.repeatNext).toBeUndefined();
    expect(titled((await api.board()).tasks, "Review inbox")).toHaveLength(2);
  });

  it("moving it anywhere but the last column, or within it, adds nothing", async () => {
    const { api } = board();
    const t = await api.createTask({ title: "Plan the week", due: "2026-12-16", repeat: "weekly" });
    expect((await api.moveTask(t.id, "doing")).repeatNext).toBeUndefined();
    expect((await api.updateTask(t.id, { title: "Plan the week ahead" })).repeatNext).toBeUndefined();
    expect((await api.board()).tasks.filter((x) => x.title.startsWith("Plan the week"))).toHaveLength(1);
  });

  it("a blocked task that cannot be finished adds nothing", async () => {
    const { api } = board();
    const a = await api.createTask({ title: "First" });
    const t = await api.createTask({ title: "Then this", due: "2026-12-16", repeat: "weekly" });
    await api.addDependency(t.id, a.id);
    await expect(api.moveTask(t.id, "done")).rejects.toThrow(/blocked/);
    expect(titled((await api.board()).tasks, "Then this")).toHaveLength(1);
  });

  it("a new due date restarts the series from that day; clearing the due date or the rule stops it", async () => {
    const { api } = board();
    const t = await api.createTask({ title: "Invoice", due: "2027-01-31", repeat: "monthly" });
    expect((await api.updateTask(t.id, { due: "2027-02-15" })).repeat).toEqual({ every: "monthly", anchor: "2027-02-15" });
    expect((await api.updateTask(t.id, { repeat: "yearly" })).repeat).toEqual({ every: "yearly", anchor: "2027-02-15" });
    expect((await api.updateTask(t.id, { due: null })).repeat).toBeUndefined();
    const u = await api.updateTask(t.id, { due: "2027-03-01", repeat: "daily" });
    expect(u.repeat).toEqual({ every: "daily", anchor: "2027-03-01" });
    expect((await api.updateTask(t.id, { repeat: null })).repeat).toBeUndefined();
    expect((await api.moveTask(t.id, "done")).repeatNext).toBeUndefined();
  });

  it("the next task is not in the finished one's milestone and waits on nothing", async () => {
    const { api } = board();
    const m = await api.createMilestone({ title: "Launch" });
    const t = await api.createTask({ title: "Weekly check", due: "2026-12-16", repeat: "weekly", milestoneId: m.id });
    const next = must((await api.moveTask(t.id, "done")).repeatNext);
    expect(next.milestoneId).toBeUndefined();
    expect((await api.milestones())[0]).toMatchObject({ totalTasks: 1, doneTasks: 1 });
  });

  it("a bot's repeating task: the next one is the owner's own only when the owner finished it", async () => {
    const { api, other } = board();
    const mine = await api.createTask({ title: "Summarise the news", due: "2026-12-16", repeat: "daily", assignee: "bot:me/scout", assigneeLabel: "Scout" });
    const next = must((await api.moveTask(mine.id, "done")).repeatNext);
    expect(next).toMatchObject({ assignee: "bot:me/scout", assigneeLabel: "Scout", writtenBy: ["me"], assignedVia: "me", work: { state: "queued" } });
    // an agent's action finishes the next one: the one after it was handed to the bot by that agent, so it waits for the owner
    const after = must((await other("agent").moveTask(next.id, "done")).repeatNext);
    expect(after).toMatchObject({ writtenBy: ["me"], assignedVia: "agent", work: { state: "queued" } });
  });

  it("on a board of 10,000 tasks finishing one is a single bounded change", async () => {
    const { api, store, state } = board();
    const t = await api.createTask({ title: "Big board task", due: "2026-12-16", repeat: "daily" });
    const s = state();
    const filler = Array.from({ length: 10_000 }, (_, i): Task => ({ ...must(s.tasks[0]), id: `tsk_fill${i}`, title: `Filler ${i}`, order: 100 + i }));
    store.map.set(personalKey(WS), { ...s, tasks: [...s.tasks, ...filler] });
    const t0 = Date.now();
    const done = await api.moveTask(t.id, "done");
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(done.repeatNext?.due).toBe("2026-12-17");
    expect(state().tasks).toHaveLength(s.tasks.length + 10_001);
  });
});
