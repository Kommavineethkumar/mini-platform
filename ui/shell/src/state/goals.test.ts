import { describe, expect, it } from "vitest";
import type { CoreEntry } from "@mini/types/coreRoom";
import { GOAL_TITLE, LINKS_MAX, REACHED_MS, cleanGoal, dueWords, farOf, farWords, goalId, goalValue, goalsOf, isLate, oldGoals, parseGoal, sameGoal, workOf } from "./goals";

const NOW = new Date(2027, 0, 13, 10).getTime(), DAY = 864e5;
const none = { tasks: [], milestones: [], shelf: [] };
const entry = (id: string, value: unknown, seq = 1): CoreEntry => ({ id, value, seq, by: "u_asha", at: NOW });
const board = {
  board: { columns: [{ id: "todo" }, { id: "doing" }, { id: "done" }] },
  tasks: [
    { id: "t1", title: "Write the copy", column: "done" }, { id: "t2", title: "Take the pictures", column: "todo", due: "2027-01-20", milestoneId: "m1" },
    { id: "t3", title: "Check it on phones", column: "doing", due: "2027-01-15", milestoneId: "m1" }, { id: "t4", title: "Book the room", column: "done", milestoneId: "m1" },
  ],
};
const marks = { milestones: [{ id: "m1", title: "Beta", status: "open", dueDate: "2027-01-22" }, { id: "m2", title: "Press", status: "closed" }, { id: "m3", title: "Party", status: "open" }, { id: "m4", status: "open" }] };
const work = workOf(board, marks);

describe("what a teammate wrote", () => {
  it("is taken part by part, cut to one line, and dropped where it is not a goal", () => {
    const g = parseGoal(entry("goal-a", { v: 1, title: `  Open the\n beta ${"x".repeat(200)}`, day: "2027-02-30", tasks: ["t1", "t1", 4, ""], milestones: "m1", shelf: Array.from({ length: 90 }, (_, i) => `s${i}`), reached: "yes", pos: "first" }));
    expect(g).toMatchObject({ id: "a", tasks: ["t1"], milestones: [], pos: 0, seq: 1 });
    expect([...(g?.title ?? "")].length).toBeLessThanOrEqual(GOAL_TITLE);
    expect(g?.title.startsWith("Open the beta x")).toBe(true);
    expect(g?.shelf.length).toBe(LINKS_MAX);
    expect(g?.reached).toBeUndefined();
    for (const [id, v] of [["goal-", { v: 1, title: "A" }], ["goal-../x", { v: 1, title: "A" }], ["other", { v: 1, title: "A" }], ["goal-a", { v: 2, title: "A" }], ["goal-a", { v: 1, title: "  " }], ["goal-a", null]] as const) expect(parseGoal(entry(id, v))).toBeNull();
  });
  it("comes back as it was kept", () => {
    const words = { title: "Open the beta", day: "2027-01-22", tasks: ["t1"], milestones: ["m1"], shelf: ["s1"] };
    const g = parseGoal(entry(goalId("a"), goalValue({ ...words, pos: 2 })));
    expect(g).toMatchObject({ ...words, pos: 2 });
    expect(sameGoal(words, g ?? none as never)).toBe(true);
    expect(sameGoal(words, { ...words, day: undefined })).toBe(false);
    expect(cleanGoal({ title: "x", day: "soon" })).toEqual({ title: "x", ...none });
  });
});

it("lists open goals in the order they were added, reached ones for a while, and old ones to be taken out", () => {
  const all = [
    entry("goal-b", goalValue({ title: "B", ...none, pos: 2 })), entry("goal-a", goalValue({ title: "A", ...none, pos: 1 })),
    entry("goal-c", goalValue({ title: "C", ...none, pos: 3, reached: NOW - DAY })), entry("goal-d", goalValue({ title: "D", ...none, pos: 4, reached: NOW - REACHED_MS - 1 })), entry("goal-e", goalValue({ title: "E", ...none, pos: 5, reached: NOW - 400 * DAY })),
  ];
  const got = goalsOf(all, NOW);
  expect(got.open.map((g) => g.title)).toEqual(["A", "B"]);
  expect(got.reached.map((g) => g.title)).toEqual(["C"]);
  expect(oldGoals(all, NOW).map((g) => g.title)).toEqual(["E"]);
});

describe("how far a goal is", () => {
  it("counts each piece of work once, open ones first by the day they are due", () => {
    const far = farOf({ tasks: ["t1", "t3"], milestones: ["m1"], shelf: ["s1"] }, work);
    expect(far).toMatchObject({ done: 2, total: 4 });
    expect(far.pieces.map((p) => p.title)).toEqual(["Check it on phones", "Take the pictures", "Book the room", "Write the copy"]);
  });
  it("lets a milestone without tasks stand for itself", () => {
    expect(farOf({ ...none, milestones: ["m2", "m3"] }, work)).toMatchObject({ done: 1, total: 2 });
  });
  it("does not count or name what its reader cannot see", () => {
    const far = farOf({ tasks: ["t1", "gone"], milestones: ["m9", "m4"], shelf: [] }, work);
    expect(far).toMatchObject({ done: 1, total: 1 });
    expect(farOf({ tasks: ["t1"], milestones: [], shelf: [] }, workOf(null, "no"))).toEqual({ done: 0, total: 0, pieces: [] });
  });
  it("says it in words", () => {
    const says = (done: number, total: number) => farWords({ done, total });
    expect([says(0, 0), says(0, 1), says(0, 7), says(3, 7), says(7, 7), says(1, 1)]).toEqual(["No work linked yet", "Not done yet", "None of 7 done yet", "3 of 7 done", "All 7 done", "Done"]);
  });
});

it("says when a goal is due, was due and was reached", () => {
  expect(dueWords({ day: "2027-01-13" }, NOW)).toBe("Due today");
  expect(dueWords({ day: "2027-01-12" }, NOW)).toBe("Was due yesterday");
  expect(dueWords({}, NOW)).toBe("");
  expect(dueWords({ day: "2027-01-12", reached: NOW }, NOW)).toBe("Reached today");
  expect(isLate({ day: "2027-01-13" }, NOW)).toBe(false);
  expect(isLate({ day: "2027-01-12" }, NOW)).toBe(true);
  expect(isLate({ day: "2027-01-12", reached: NOW }, NOW)).toBe(false);
});
