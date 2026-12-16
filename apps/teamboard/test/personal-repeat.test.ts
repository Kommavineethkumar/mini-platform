// Repeating tasks on the personal board: finishing one adds the next, once, with the next due date.
import { describe, expect, it } from "vitest";
import { drivePersonalWork, personalApi, personalBoard, personalKey, startPersonalWork } from "../src/personal";
import type { KvStore, PersonalState } from "../src/personal";
import { workLabel } from "../src/core";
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

  it("undoing the finish takes the untouched next task away and gives the rule back: one open task that still repeats", async () => {
    const { api } = board();
    const t = await api.createTask({ title: "Review inbox", due: "2026-12-16", repeat: "daily" });
    const done = await api.moveTask(t.id, "done");
    const next = must(done.repeatNext);
    const back = await api.moveTask(t.id, "todo");
    expect(back.repeat).toEqual({ every: "daily", anchor: "2026-12-16" });
    expect(back.repeatUndone).toBe(next.id);
    const open = titled((await api.board()).tasks, "Review inbox");
    expect(open.map((x) => [x.id, x.column, x.repeat?.every])).toEqual([[t.id, "todo", "daily"]]);
    // nothing of the answer's extras or the kept way back is left on the stored task
    expect(JSON.stringify(open)).not.toMatch(/repeated|repeatUndone/);
    // finishing it again adds the next one again, once
    const again = await api.moveTask(t.id, "done");
    expect(again.repeatNext).toMatchObject({ due: "2026-12-17", column: "todo" });
    expect(titled((await api.board()).tasks, "Review inbox")).toHaveLength(2);
  });

  it("undoing the finish by changing its status in the task does the same", async () => {
    const { api } = board();
    const t = await api.createTask({ title: "Review inbox", due: "2026-12-16", repeat: "daily" });
    await api.updateTask(t.id, { column: "done" });
    expect((await api.updateTask(t.id, { column: "doing" })).repeat).toEqual({ every: "daily", anchor: "2026-12-16" });
    expect(titled((await api.board()).tasks, "Review inbox")).toHaveLength(1);
  });

  // The rule: the next task is only taken away while nobody has touched it. Once it was edited, moved, commented on, waited
  // on or worked on, it is someone's task: both stay, and the earlier one does not get its rule back (the next one carries it).
  it("undoing the finish after the next task was edited keeps both, and the series goes on from the next one only", async () => {
    for (const touch of ["edit", "move", "comment"] as const) {
      const { api, clock } = board();
      const t = await api.createTask({ title: "Review inbox", due: "2026-12-16", repeat: "daily" });
      const next = must((await api.moveTask(t.id, "done")).repeatNext);
      clock.day = "2026-12-17"; // a later change has a later time
      if (touch === "edit") await api.updateTask(next.id, { notes: "Start with the invoices" });
      else if (touch === "move") await api.moveTask(next.id, "doing");
      else await api.addComment(next.id, "Half done.");
      const back = await api.moveTask(t.id, "todo");
      expect(back.repeat).toBeUndefined();
      expect(back.repeatUndone).toBeUndefined();
      const both = titled((await api.board()).tasks, "Review inbox");
      expect(both.map((x) => [x.id, x.repeat?.every])).toEqual([[t.id, undefined], [next.id, "daily"]]);
      // finishing the earlier one again adds nothing more
      expect((await api.moveTask(t.id, "done")).repeatNext).toBeUndefined();
      expect(titled((await api.board()).tasks, "Review inbox")).toHaveLength(2);
    }
  });

  it("undoing the finish after the next task was deleted gives the rule back (there is one open task either way)", async () => {
    const { api } = board();
    const t = await api.createTask({ title: "Review inbox", due: "2026-12-16", repeat: "daily" });
    const next = must((await api.moveTask(t.id, "done")).repeatNext);
    await api.deleteTask(next.id);
    expect((await api.moveTask(t.id, "todo")).repeat).toEqual({ every: "daily", anchor: "2026-12-16" });
    expect(titled((await api.board()).tasks, "Review inbox")).toHaveLength(1);
  });

  it("a rule set on the finished task itself is kept when it is moved back", async () => {
    const { api } = board();
    const t = await api.createTask({ title: "Review inbox", due: "2026-12-16", repeat: "daily" });
    await api.moveTask(t.id, "done");
    await api.updateTask(t.id, { repeat: "weekly" });
    expect((await api.moveTask(t.id, "todo")).repeat).toEqual({ every: "weekly", anchor: "2026-12-16" });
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
    expect(next).toMatchObject({ assignee: "bot:me/scout", assigneeLabel: "Scout", writtenBy: ["me"], assignedVia: "me" });
    // an agent's action finishes the next one: the one after it was handed to the bot by that agent, so it waits for the owner
    const after = must((await other("agent").moveTask(next.id, "done")).repeatNext);
    expect(after).toMatchObject({ writtenBy: ["me"], assignedVia: "agent" });
  });

  it("a bot's next task is not queued when it is made: the bot starts it on the day it is due, not before", async () => {
    const store = memStore();
    const clock = { day: "2026-12-16" };
    const b = personalBoard(store, { workspace: WS }, () => noon(clock.day));
    const first = await b.api.createTask({ title: "Monthly report", due: "2026-12-16", repeat: "monthly", assignee: "bot:me/scout", assigneeLabel: "Scout" });
    let runs: string[] = [];
    const run = async (_bot: string, t: Task) => { runs.push(t.id); return { state: "done" as const, text: "Done." }; };
    const drive = () => drivePersonalWork(b, run, { now: () => noon(clock.day) });
    expect(await drive()).toBe(1); // this month's
    const next = must((await b.api.moveTask(first.id, "done")).repeatNext);
    expect(next.due).toBe("2027-01-16");
    expect(next.work).toEqual({ state: "waiting_owner", wait: "start", whenDue: true });
    expect(workLabel(next.work)).toBe("Starts when due");
    runs = [];
    expect(await drive()).toBe(0);
    clock.day = "2027-01-15";
    expect(await drive()).toBe(0);
    expect(runs).toEqual([]);
    clock.day = "2027-01-16";
    expect(await drive()).toBe(1);
    expect(runs).toEqual([next.id]);
    expect((await b.api.task(next.id)).task.work).toEqual({ state: "done" });
  });

  it("a bot's next task: its owner can start it early, and a new due date moves the day it starts", async () => {
    const store = memStore();
    const clock = { day: "2026-12-16" };
    const b = personalBoard(store, { workspace: WS }, () => noon(clock.day));
    const run = async () => ({ state: "done" as const, text: "Done." });
    const drive = () => drivePersonalWork(b, run, { now: () => noon(clock.day) });
    const a = await b.api.createTask({ title: "A", due: "2026-12-16", repeat: "monthly", assignee: "bot:me/scout" });
    const nextA = must((await b.api.moveTask(a.id, "done")).repeatNext);
    expect(await startPersonalWork(b, nextA.id, run)).toBe(true);
    expect((await b.api.task(nextA.id)).task.work).toEqual({ state: "done" });
    const c = await b.api.createTask({ title: "C", due: "2026-12-16", repeat: "monthly", assignee: "bot:me/scout" });
    await drive();
    const nextC = must((await b.api.moveTask(c.id, "done")).repeatNext);
    await b.api.updateTask(nextC.id, { due: "2026-12-20" });
    clock.day = "2026-12-19";
    expect(await drive()).toBe(0);
    clock.day = "2026-12-21"; // the device was off on the day itself
    expect(await drive()).toBe(1);
    expect((await b.api.task(nextC.id)).task.work).toEqual({ state: "done" });
  });

  it("undoing the finish of a bot's task takes its waiting next task away too", async () => {
    const { api } = board();
    const t = await api.createTask({ title: "Summarise the news", due: "2026-12-16", repeat: "daily", assignee: "bot:me/scout" });
    await api.moveTask(t.id, "done");
    expect((await api.moveTask(t.id, "todo")).repeat?.every).toBe("daily");
    expect(titled((await api.board()).tasks, "Summarise the news")).toHaveLength(1);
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
