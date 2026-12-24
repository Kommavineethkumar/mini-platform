// Cards gone quiet (Labs), the pure part: which cards are quiet, for how many full days, and in which words.
import { describe, expect, it } from "vitest";
import type { Task } from "../src/core";
import { applyQuiet, fullDays, parseQuietAfter, quietCards, quietFor, quietLine } from "../src/quiet";
import { describeFilter, snapshotTitle } from "../src/snapshot";

const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }];
const at = (m: number, d: number, h = 9, min = 0) => new Date(2026, m - 1, d, h, min).getTime();
const NOW = at(3, 20);
const task = (o: Partial<Task> = {}): Task => ({
  id: "t", title: "Task", order: 0, boardId: "b", workspaceId: "w", projectId: null, column: "doing", notes: "", assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "u", name: "U" }, via: null, createdAt: 1, updatedAt: at(3, 11), commentCount: 0, ...o,
});
const days = (o: Partial<Task> = {}, after = 7) => quietFor(task(o), { columns, doneColumn: "done", now: NOW, after });

describe("fullDays", () => {
  it("counts full days on the local clock, over midnight and both clock changes", () => {
    expect(fullDays(at(3, 11), at(3, 20))).toBe(9);
    expect(fullDays(at(3, 11, 9, 1), at(3, 20))).toBe(8);
    expect(fullDays(at(3, 11, 23, 59), at(3, 12, 0, 1))).toBe(0);
    // 9:00 to 9:00 is a day whatever the clocks did between: New York 8 Mar and 1 Nov, Europe 29 Mar and 25 Oct
    for (const [m, d] of [[3, 7], [3, 28], [10, 24], [10, 31]] as const) expect(fullDays(at(m, d), at(m, d + 7))).toBe(7);
    expect(fullDays(at(3, 21), NOW)).toBe(0);
  });
});

describe("quietFor", () => {
  it("is for started cards only, from the chosen number of days on", () => {
    expect(days()).toBe(9);
    expect(days({ column: "review" })).toBe(9);
    for (const column of ["todo", "done", "gone"]) expect(days({ column })).toBeNull();
    expect(days({}, 14)).toBeNull();
    expect(days({ updatedAt: at(3, 13) })).toBe(7);
    expect(days({ updatedAt: at(3, 13, 9, 1) })).toBeNull();
    for (const updatedAt of [0, Number.NaN, NOW + 1]) expect(days({ updatedAt })).toBeNull();
  });
  it("leaves out a task a bot has in hand, until its claim is a day old", () => {
    expect(days({ work: { state: "running", claimedAt: NOW - 60_000 } })).toBeNull();
    expect(days({ work: { state: "claimed" } })).toBeNull();
    expect(days({ work: { state: "running", claimedAt: at(3, 18) } })).toBe(9);
    for (const state of ["queued", "waiting_owner", "failed", "done"] as const) expect(days({ work: { state } })).toBe(9);
  });
  it("lets a decision with a review date rest, and not one without", () => {
    expect(days({ labels: ["decision"], notes: "## Review date\n2026-06-01" })).toBeNull();
    expect(days({ labels: ["Decision"], notes: "## Review date\n" })).toBe(9);
    expect(days({ notes: "Review date: 2026-06-01" })).toBe(9);
  });
  it("has no quiet cards on a board with nothing between its first and last column", () => {
    const two = [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }];
    expect(quietCards([task({ column: "todo" }), task({ column: "done" })], { columns: two, doneColumn: "done", now: NOW, after: 3 }).size).toBe(0);
  });
});

describe("the words and the choice", () => {
  it("says that comments are not counted on a card that has some", () => {
    expect(quietLine(9, 0)).toBe("No change in 9 days");
    expect(quietLine(9, 2)).toBe("No change in 9 days, comments aside");
  });
  it("reads back only a choice it offers", () => {
    expect([{ days: 3 }, { days: 14 }, { days: 4 }, { days: "3" }, null, 7, undefined].map(parseQuietAfter)).toEqual([3, 14, 7, 7, 7, 7, 7]);
  });
});

describe("applyQuiet", () => {
  const [a, b, c] = ["a", "b", "c"].map((id) => task({ id }));
  const all = [a, b, c].filter((t): t is Task => !!t);
  it("adds up with the quick filters and keeps the order", () => {
    const quiet = new Map([["c", 9], ["a", 8]]);
    const ids = (l: Task[]) => l.map((t) => t.id).join("");
    expect(applyQuiet(all, all, false, null)).toBe(all);
    expect(ids(applyQuiet(all, all, false, quiet))).toBe("ac");
    expect(ids(applyQuiet(all, all.slice(1, 2), true, quiet))).toBe("abc");
    expect(ids(applyQuiet(all, [], true, new Map()))).toBe("");
  });
});

it("is named in a shared snapshot's words", () => {
  const filter = { who: "everyone" as const, query: "", quick: ["overdue" as const], field: null };
  expect(describeFilter({ ...filter, quiet: 7 })).toBe("Overdue, Gone quiet for 7 days");
  expect(describeFilter(filter)).toBe("Overdue");
  expect(snapshotTitle({ workspace: { id: "w", name: "Team" }, project: null }, { ...filter, quick: [], quiet: 3 }, 1, 4)).toBe("Team board: Gone quiet for 3 days (1 of 4)");
});
