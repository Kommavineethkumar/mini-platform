// Which day comes next, over month ends, clock changes and long absences; what is kept and what of it can be trusted; and a
// copy that is added once, whatever happens to the answer.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardData, Task } from "../src/core";
import { MAX_RULES, MONTH, TWO_WEEKS, WEEK, dealtWith, dueRound, everyWords, firstTime, missedWords, nextAfter, parseRules, realDay, refreshed, roundLine, ruleOf, seedOf, thereAlready, timeOf, withRule, whoKnows } from "../src/comesRound";
import type { Rule, Rules } from "../src/comesRound";
import { ON_ITS_WAY_MS, addRound, copyFor } from "../src/roundOnce";
import type { RoundPorts } from "../src/roundOnce";

const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: "Send the report", order: 0, boardId: "b1", workspaceId: "w1", projectId: null, column: "doing", notes: "- [x] Numbers", assignee: null, assigneeLabel: null, due: null, labels: ["Money"], fields: {},
  createdBy: { id: "ana", name: "Ana" }, via: null, createdAt: 1, updatedAt: 5, commentCount: 0, ...o,
});
const rule = (o: Partial<Rule> = {}): Rule => ({ id: "r1", task: "t1", every: WEEK, from: "2026-03-04", next: "2026-03-11", seed: seedOf(task("t1")), ...o });

describe("the days", () => {
  it("keeps the 31st, and takes the last day of a shorter month", () => {
    expect([1, 2, 3, 13].map((k) => timeOf(MONTH, "2026-01-31", k))).toEqual(["2026-02-28", "2026-03-31", "2026-04-30", "2027-02-28"]);
    expect(timeOf(MONTH, "2027-12-31", 2)).toBe("2028-02-29");
    expect([nextAfter(MONTH, "2026-01-31", "2026-02-28"), nextAfter(MONTH, "2026-01-31", "2026-02-27"), nextAfter(MONTH, "2026-01-31", "2026-04-30")]).toEqual(["2026-03-31", "2026-02-28", "2026-05-31"]);
  });
  it("counts calendar days over a clock change and New Year", () => {
    expect([nextAfter(WEEK, "2026-03-25", "2026-03-25"), nextAfter(WEEK, "2026-10-21", "2026-10-27"), nextAfter(TWO_WEEKS, "2026-12-24", "2026-12-24"), nextAfter({ unit: "day", n: 10 }, "2026-02-25", "2026-03-06")])
      .toEqual(["2026-04-01", "2026-10-28", "2027-01-07", "2026-03-07"]);
  });
  it("offers a new rule from today on, and never its first day", () => {
    expect([firstTime(WEEK, "2026-03-11", "2026-03-11", null), firstTime(WEEK, "2026-03-04", "2026-03-11", null), firstTime(WEEK, "2026-02-20", "2026-03-11", "2026-03-10"), firstTime(WEEK, "2026-03-30", "2026-03-11", "2026-03-30")])
      .toEqual(["2026-03-18", "2026-03-11", "2026-03-13", "2026-04-06"]);
  });
  it("leaves out the day the task itself is due, so a task counted from another day is not there twice", () => {
    // Its copy of today is there and is changed to come round every day; and one due in a week is counted from today.
    expect([firstTime({ unit: "day", n: 1 }, "2026-03-04", "2026-03-11", "2026-03-11"), firstTime(WEEK, "2026-03-11", "2026-03-11", "2026-03-18")]).toEqual(["2026-03-12", "2026-03-25"]);
  });
  it("offers one time after a long absence, and says how many went by", () => {
    expect(dueRound(rule(), "2026-03-10")).toBeNull();
    expect(dueRound(rule(), "2026-03-11")).toEqual({ on: "2026-03-11", missed: 0 });
    expect(dueRound(rule(), "2026-04-10")).toEqual({ on: "2026-04-08", missed: 4 });
    expect(dealtWith(rule(), "2026-04-10").next).toBe("2026-04-15");
    expect(missedWords({ on: "2026-04-08", missed: 4 }, "2026-04-10")).toBe("Its day was Wed, Apr 8. 4 earlier times went by, and are left out.");
    expect([missedWords({ on: "2026-04-08", missed: 0 }, "2026-04-08"), missedWords({ on: "2026-04-08", missed: 1 }, "2026-04-08")]).toEqual(["", "1 earlier time went by, and is left out."]);
  });
  it("puts it in words", () => {
    expect([WEEK, TWO_WEEKS, MONTH, { unit: "day", n: 1 } as const, { unit: "day", n: 10 } as const].map(everyWords)).toEqual(["Every week", "Every two weeks", "Every month", "Every day", "Every 10 days"]);
    expect([roundLine([{ on: "a" }], "a"), roundLine([{ on: "a" }, { on: "a" }], "a"), roundLine([{ on: "a" }, { on: "b" }], "b")]).toEqual(["1 task comes round today", "2 tasks come round today", "2 tasks have come round"]);
    expect([whoKnows(true).includes("team"), whoKnows(false).includes("Your team does not see it")]).toEqual([false, true]);
    expect(["2026-02-29", "2026-13-01", "2026-00-10", "soon", null, "2028-02-29"].map(realDay)).toEqual([false, false, false, false, false, true]);
  });
});

describe("what is kept", () => {
  it("comes back as it was, and rubbish does not", () => {
    const good = rule({ trying: { by: "w", at: 5, title: "Send", due: "2026-03-11" } });
    expect(parseRules(JSON.parse(JSON.stringify({ v: 1, rules: [good] })))).toEqual({ v: 1, rules: [good] });
    for (const raw of [undefined, null, 5, "x", [], { v: 2, rules: [good] }, { v: 1, rules: {} }]) expect(parseRules(raw).rules).toEqual([]);
    const bad = [{ ...good, id: "" }, { ...good, every: { unit: "day", n: 0 } }, { ...good, every: { unit: "day", n: 1.5 } }, { ...good, from: "2026-02-31" }, { ...good, next: 5 }, { ...good, seed: { title: " ", column: "todo" } }, { ...good, seed: null }, null, "r"];
    expect(parseRules({ v: 1, rules: [...bad, good, good] }).rules).toEqual([good]);
    expect(parseRules({ v: 1, rules: [{ ...good, trying: { by: 5 } }] }).rules[0]?.trying).toBeUndefined();
    expect(parseRules({ v: 1, rules: Array.from({ length: MAX_RULES + 5 }, (_, i) => ({ ...good, id: `r${i}` })) }).rules).toHaveLength(MAX_RULES);
  });
  it("has room for so many, and one of them can still change", () => {
    const full: Rules = { v: 1, rules: Array.from({ length: MAX_RULES }, (_, i) => rule({ id: `r${i}`, task: `t${i}` })) };
    expect(withRule(full, rule({ id: "more" }))).toBeNull();
    expect(withRule(full, rule({ id: "r3", task: "t3", every: MONTH }))?.rules[3]?.every).toEqual(MONTH);
    expect(ruleOf(full, "t7")?.id).toBe("r7");
  });
  it("follows an edit of the task, and nothing older", () => {
    const k: Rules = { v: 1, rules: [rule()] };
    expect(refreshed(k, [task("t1", { title: "Old", updatedAt: 5 }), task("t2")])).toBe(k);
    expect(refreshed(k, [task("t1", { title: "New name", updatedAt: 6 })]).rules[0]?.seed.title).toBe("New name");
    expect(refreshed(k, [])).toBe(k);
  });
});

const board = (tasks: Task[], o: Partial<BoardData["board"]> = {}): BoardData => ({
  board: { id: "b1", columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], fields: [], ...o } as unknown as BoardData["board"],
  tasks, people: [{ id: "ana", name: "Ana", email: "", role: "member" }] as BoardData["people"], can: { write: true, delete: true, columns: false },
});
const from = (b: BoardData, today: string) => ({ board: b.board, people: b.people, milestones: [], meId: "me", today, doneColumn: "done", firstColumn: "todo" });

describe("the copy", () => {
  it("is what Duplicate makes, due today, from the task as it is now", () => {
    const now = task("t1", { title: "Send the new report", column: "done", assignee: "user:ana" as Task["assignee"], due: "2026-03-20" });
    expect(copyFor(rule(), [now], from(board([]), "2026-03-11"))).toEqual({ title: "Send the new report", column: "todo", notes: "- [ ] Numbers", assignee: "user:ana", labels: ["Money"], due: "2026-03-11" });
  });
  it("of a request is no request: nobody asked for this one", () => {
    const now = task("t1", { notes: "- [x] Numbers\n\nAsked with the form “Report”." });
    expect(copyFor(rule(), [now], from(board([]), "2026-03-11")).notes).toBe("- [ ] Numbers");
    expect(copyFor(rule({ seed: seedOf(now) }), [], from(board([]), "2026-03-11")).notes).toBe("- [ ] Numbers");
  });
  it("is made from what was kept when the last one is gone, also when its column is", () => {
    expect(copyFor(rule(), [], from(board([]), "2026-03-11"))).toMatchObject({ title: "Send the report", column: "doing", notes: "- [ ] Numbers" });
    expect(copyFor(rule({ seed: { ...seedOf(task("t1")), column: "gone" } }), [], from(board([]), "2026-03-11")).column).toBe("todo");
  });
  it("is known on the board by its title and day, and another rule's task is not it", () => {
    const k: Rules = { v: 1, rules: [rule(), rule({ id: "r2", task: "t2" })] }, want = [{ title: "Send the report", due: "2026-03-11" }];
    const tasks = [task("t1", { due: "2026-03-11" }), task("t2", { due: "2026-03-11" }), task("t3", { due: "2026-03-12" })];
    expect(thereAlready(tasks, rule(), k, want)).toBeUndefined();
    expect(thereAlready([...tasks, task("t4", { due: "2026-03-11" })], rule(), k, want)?.id).toBe("t4");
  });
});

describe("adding it once", () => {
  let kept: Rules, tasks: Task[], broken: number, answers: ("lost" | "refused")[], offline: boolean;
  const made: string[] = [];
  const err = (code: string) => Object.assign(new Error(code), { code });
  const ports = (window = "a"): RoundPorts => ({
    window,
    read: async () => { if (offline) throw err("network_error"); return structuredClone(board(tasks)); },
    make: async (t) => {
      const answer = answers.shift();
      if (answer === "refused") throw err("invalid_input");
      const x = task(`new${made.length}`, { ...t, due: t.due ?? null, assignee: null, notes: t.notes ?? "", fields: {} } as Partial<Task>);
      made.push(x.id); tasks = [...tasks, x];
      if (answer === "lost") throw err("timeout");
      return x;
    },
    found: () => {},
    change: async (edit) => { if (broken > 0) { broken--; throw new Error("The disk is full."); } const next = edit(kept); if (next) kept = JSON.parse(JSON.stringify(next)) as Rules; return next; },
    copy: from,
  });
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 2, 11, 9) }); kept = { v: 1, rules: [rule()] }; tasks = [task("t1")]; broken = 0; answers = []; offline = false; made.length = 0; });
  afterEach(() => { vi.useRealTimers(); });

  it("adds it, moves on to the next week, and goes on from the new one", async () => {
    expect(await addRound(ports(), rule(), {})).toMatchObject({ kind: "on-board", new: true, kept: true, task: { id: "new0", due: "2026-03-11" } });
    expect(kept.rules).toEqual([{ ...rule({ task: "new0", next: "2026-03-18" }), seed: expect.objectContaining({ notes: "- [ ] Numbers" }) }]);
  });
  it("does not add it again from a window that has not heard", async () => {
    await addRound(ports("a"), rule(), {});
    expect(await addRound(ports("b"), rule(), {})).toEqual({ kind: "elsewhere" });
    expect(made).toHaveLength(1);
  });
  it("waits for another window that is adding it now, and looks for its copy when that window went away", async () => {
    kept = { v: 1, rules: [rule({ trying: { by: "b", at: Date.now() - 1000, title: "Send the report", due: "2026-03-11" } })] };
    expect(await addRound(ports("a"), rule(), {})).toMatchObject({ kind: "not", error: expect.stringContaining("Another window") });
    // A day later: it had been made, and its answer never came.
    tasks = [...tasks, task("late", { due: "2026-03-11" })];
    vi.setSystemTime(Date.now() + 86_400_000 + ON_ITS_WAY_MS);
    expect(await addRound(ports("a"), rule(), {})).toMatchObject({ kind: "on-board", new: false, task: { id: "late" } });
    expect([made.length, kept.rules[0]?.task, kept.rules[0]?.trying]).toEqual([0, "late", undefined]);
  });
  it("finds a teammate's copy instead of adding a second", async () => {
    tasks = [...tasks, task("theirs", { due: "2026-03-11", createdBy: { id: "zoe", name: "Zoe" } })];
    expect(await addRound(ports(), rule(), {})).toMatchObject({ kind: "on-board", new: false, task: { id: "theirs" } });
    expect(made).toHaveLength(0);
  });
  it("finds its own copy after a lost answer", async () => {
    answers = ["lost"];
    expect(await addRound(ports(), rule(), {})).toMatchObject({ kind: "on-board", new: true, task: { id: "new0" } });
    expect(kept.rules[0]).toMatchObject({ task: "new0", next: "2026-03-18" });
  });
  it("says so after a refusal, keeps the time, and tries again when asked", async () => {
    answers = ["refused"];
    expect(await addRound(ports(), rule(), {})).toMatchObject({ kind: "not" });
    expect(kept.rules).toEqual([rule()]);
    expect(await addRound(ports(), rule(), {})).toMatchObject({ kind: "on-board", new: true });
    expect(made).toHaveLength(1);
  });
  it("sends nothing while the board cannot be read or the device cannot keep a note of it", async () => {
    offline = true;
    expect(await addRound(ports(), rule(), {})).toMatchObject({ kind: "not", error: expect.stringContaining("could not be read") });
    offline = false; broken = 1;
    expect(await addRound(ports(), rule(), {})).toMatchObject({ kind: "not", error: expect.stringContaining("twice") });
    expect([made.length, kept.rules]).toEqual([0, [rule()]]);
  });
  it("says when it was added but the rule could not move on, and does not add it twice the next time", async () => {
    const p = ports(), change = p.change;
    let n = 0;
    p.change = (edit) => (++n === 2 ? Promise.reject(new Error("The disk is full.")) : change(edit));
    expect(await addRound(p, rule(), {})).toMatchObject({ kind: "on-board", new: true, kept: false });
    expect(await addRound(ports(), rule(), {})).toMatchObject({ kind: "on-board", new: false, kept: true });
    expect(made).toHaveLength(1);
  });
  it("is under way once in this window, whatever is pressed", async () => {
    const both = await Promise.all([addRound(ports(), rule(), {}), addRound(ports(), rule(), {})]);
    expect([both.map((x) => x.kind), made.length]).toEqual([["on-board", "not"], 1]);
  });
  it("adds nothing for a rule that was stopped meanwhile", async () => {
    kept = { v: 1, rules: [] };
    expect(await addRound(ports(), rule(), {})).toEqual({ kind: "elsewhere" });
    expect(made).toHaveLength(0);
  });
});
