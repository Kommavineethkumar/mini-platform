import { describe, expect, it } from "vitest";
import type { Board, Task } from "../src/core";

import * as P from "../src/periods";

const at = (day: string, h = 12): number => new Date(`${day}T${String(h).padStart(2, "0")}:00:00`).getTime();
const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: id, order: 1, boardId: "b", workspaceId: "w", projectId: "p", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "u", name: "U" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o });
const entry = (id: string, value: unknown) => ({ id, value });
const period = (o: Partial<P.Period> = {}): P.Period => ({ id: "period.a", name: "Period 1", goal: "", start: "2026-12-01", end: "2026-12-14", at: at("2026-12-01"), tasks: {}, ...o }) as P.Period;
const FIELDS = [{ id: "pts", name: "Points", type: "number" }, { id: "note", name: "Note", type: "text" }] as unknown as Board["fields"];
const BY = { id: "u", name: "U" }, stored = (o: Record<string, unknown> = {}) => ({ t: "period", v: 1, name: "Period 1", goal: "", start: "2026-12-01", end: "2026-12-14", tasks: {}, by: BY, at: 1, ...o });

describe("what the room holds", () => {
  it("takes a whole period and an estimate, and nothing that a page could not show", () => {
    const ok = { t: "estimate", v: 1, field: "pts", unit: "points", by: BY, at: 1 }, done = { at: 1, finished: { tasks: 1, sum: 2 }, left: { tasks: 0, sum: 0 }, to: "", moved: [] };
    expect([P.planProblem("period.abc123", stored()), P.planProblem("period.abc123", stored({ done })), P.planProblem("estimate", ok)]).toEqual([null, null, null]);
    for (const [id, v] of [["period.x", stored()], ["other", stored()], ["period.abc123", ok], ["estimate", stored()], ["period.abc123", stored({ end: "2026-11-30" })], ["period.abc123", stored({ start: "soon" })], ["period.abc123", stored({ name: "" })],
      ["period.abc123", stored({ tasks: { a: "x" } })], ["period.abc123", stored({ done: { ...done, moved: "a" } })], ["estimate", { ...ok, unit: "days" }], ["period.abc123", null]] as const) expect(P.planProblem(id, v), JSON.stringify(v)).toBeTruthy();
  });
  it("puts a task in the open period it was put in last, and never in a finished one", () => {
    const done = { at: 1, finished: { tasks: 1, sum: 0 }, left: { tasks: 1, sum: 0 }, to: "", moved: ["b"] };
    const plan = P.readPlan([
      entry("period.old111", stored({ name: "Old", start: "2026-11-01", end: "2026-11-14", tasks: { a: 99 }, done })),
      entry("period.two222", stored({ name: "Two", start: "2026-12-15", end: "2026-12-28", tasks: { a: 9 } })), entry("period.one111", stored({ name: "One", tasks: { a: 5, b: 5 } })), entry("junk", 1),
    ]);
    expect(plan.periods.map((p) => p.name)).toEqual(["One", "Two", "Old"]);
    expect([plan.of.get("a")?.name, plan.of.get("b")?.name]).toEqual(["Two", "One"]);
    expect(plan.periods.map((p) => P.tasksIn(plan, p, [task("a"), task("b")]).map((t) => t.id))).toEqual([["b"], ["a"], ["a"]]);
    expect([P.currentOf(plan, "2026-12-14")?.name, P.currentOf(plan, "2026-12-29")?.name, P.currentOf(plan, "2026-11-20")?.name]).toEqual(["One", "Two", undefined]);
  });
});

describe("the days of a period", () => {
  it("says where it stands", () => {
    expect(["2026-11-30", "2026-12-01", "2026-12-13", "2026-12-14", "2026-12-15"].map((d) => P.stateWords(period(), d))).toEqual(["Starts Dec 1", "13 days left", "1 day left", "Last day", "Ended 1 day ago"]);
  });
  it("starts the next one the day after, as long as the last, and lets none overlap", () => {
    const one = period({ end: "2026-12-07" });
    expect(P.nextDraft([], "2026-12-26")).toEqual({ name: "Period 1", goal: "", start: "2026-12-26", end: "2027-01-08" });
    expect(P.nextDraft([one], "2026-12-03")).toEqual({ name: "Period 2", goal: "", start: "2026-12-08", end: "2026-12-14" });
    expect(P.nextDraft([period({ name: "Sprint 9" })], "2027-02-01")).toMatchObject({ name: "Sprint 10", start: "2027-02-01" });
    const d = { name: "Two", goal: "", start: "2026-12-07", end: "2026-12-20" };
    expect(P.draftProblem(d, [one])).toBe("These days are also in Period 1, Dec 1 to Dec 7.");
    expect([P.draftProblem({ ...d, start: "2026-12-08" }, [one]), P.draftProblem({ ...d, end: "2026-12-01" }, []), P.draftProblem({ ...d, name: " " }, []), P.draftProblem({ ...d, end: "2027-04-01" }, [])]).toEqual([null, expect.stringContaining("before"), expect.stringContaining("name"), expect.stringContaining("milestone")]);
  });
});

describe("estimates and what is left", () => {
  const plan = P.readPlan([entry("estimate", { t: "estimate", v: 1, field: "pts", unit: "points", by: BY, at: 1 })]), e = P.estimatesOf(plan, FIELDS);
  it("adds up a number field, and says nothing where there is nothing to add", () => {
    expect([P.totalWords([task("a", { fields: { pts: 0.1 } }), task("b", { fields: { pts: 0.2 } })], e), P.totalWords([task("a", { fields: { pts: 1 } })], e), P.totalWords([task("a")], e), P.totalWords([task("a", { fields: { pts: 1 } })], null)]).toEqual(["0.3 points", "1 point", "", ""]);
    expect(P.estimatesOf(plan, [])).toBeNull();
    expect(["Hours", "Time spent", "Points", "Size"].map(P.guessUnit)).toEqual(["hours", "hours", "points", "points"]);
  });
  it("draws the days that were, from the record of moves, and leaves the rest open", () => {
    const history = { from: at("2026-12-01", 0), tasks: { a: { m: [["todo", at("2026-12-01", 0)], ["done", at("2026-12-03")]] } } } as never, put = at("2026-12-01");
    const inside = [task("a", { fields: { pts: 3 }, column: "done" }), task("b", { fields: { pts: 5 } }), task("late", { fields: { pts: 2 } })];
    const p = period({ tasks: { a: put, b: put, late: at("2026-12-04") } });
    const left = P.leftOf(p, inside, e, { history, doneColumn: "done", today: "2026-12-05", now: at("2026-12-05") });
    expect(left.days.map((d) => d.left)).toEqual([8, 8, 5, 7, 7, ...Array.from({ length: 9 }, () => null)]);
    expect([left.total, left.now, left.unit, left.days.at(-1)?.pace]).toEqual([10, 7, "points", 0]);
    expect(P.paceWords(p, left, "2026-12-05")).toBe("7 of 10 points left, about at a steady pace.");
    expect(P.paceWords(p, left, "2026-12-05", true)).toBe("About at a steady pace.");
  });
  it("counts tasks where nothing is estimated, and says when all is done", () => {
    const o = { history: null, doneColumn: "done", today: "2026-12-05", now: at("2026-12-05") }, some = P.leftOf(period(), [task("a", { column: "done" }), task("b")], e, o);
    expect([some.unit, some.now, some.total, some.days[0]?.left, some.days[4]?.left]).toEqual(["tasks", 1, 2, null, 1]);
    expect(P.paceWords(period(), P.leftOf(period(), [task("a", { column: "done" })], null, o), "2026-12-05")).toBe("Everything in it is done, 1 task.");
    expect(P.paceWords(period(), some, "2026-12-20")).toContain("It is over with 1 of 2 tasks left.");
  });
});
