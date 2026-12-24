// Change several tasks (Labs), the pure part: a range, which tasks take a change and why one does not, and the words.
import { describe, expect, it } from "vitest";
import type { Task } from "../src/core";
import { before, changeBack, confirms, failure, mayHaveSaved, patchOf, progressWords, rangeOf, resultWords, undoneWords, whyNot, whyNotBack, withSaved } from "../src/severalTasks";
import type { Change } from "../src/severalTasks";

const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: id.toUpperCase(), order: 0, boardId: "b", workspaceId: "w", projectId: "p", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u", name: "U" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }];
const board = { columns, reviewWorkflow: { reviewColumn: "review", doneColumn: "done", reviewerId: "u", revision: "r" } };
const to = (column: string): Change => ({ kind: "move", to: column });

describe("rangeOf", () => {
  it("takes everything between, either way round, and one task without a start on screen", () => {
    expect([rangeOf(["a", "b", "c", "d"], "b", "d"), rangeOf(["a", "b", "c", "d"], "c", "a")]).toEqual([["b", "c", "d"], ["a", "b", "c"]]);
    expect([rangeOf(["a", "b"], null, "b"), rangeOf(["a", "b"], "gone", "a")]).toEqual([["b"], ["a"]]);
  });
});

describe("whyNot", () => {
  it("lets a change through, and says when it already is so", () => {
    const t = task("a");
    expect([whyNot(t, t, to("doing"), board), whyNot(t, t, to("todo"), board), whyNot(t, t, { kind: "due", to: null }, board), whyNot(t, t, { kind: "hand", to: "" }, board)]).toEqual([null, "same", "same", "same"]);
  });
  it("names a task that needs a review, is waiting, has gone or was changed", () => {
    const seen = task("a"), waiting = task("a", { blockedBy: [{ id: "x", title: "Sign" }, { id: "y", title: "Pay" }, { id: "z", title: "Old", done: true }] });
    expect(whyNot(seen, seen, to("done"), board)).toBe("“A” needs a review first. Move it to Review.");
    const r = task("a", { column: "review" });
    expect(whyNot(r, r, to("done"), board)).toBe("“A” needs its own review. Move its card to mark it done.");
    expect(whyNot(waiting, waiting, to("doing"), board)).toBe("“A” waits for “Sign” and 1 more.");
    const hidden = task("a", { blocked: true, column: "doing" });
    expect([whyNot(hidden, hidden, to("review"), board), whyNot(hidden, hidden, to("todo"), board)]).toEqual(["“A” waits for work you cannot see.", null]);
    expect(whyNot(waiting, waiting, { kind: "due", to: "2026-03-01" }, board)).toBeNull();
    expect(whyNot(seen, undefined, to("doing"), board)).toBe("“A” is no longer on this board.");
    expect(whyNot(seen, task("a", { column: "review" }), to("doing"), board)).toContain("was changed a moment ago");
    expect(whyNot(seen, seen, to("gone"), board)).toContain("no longer on this board");
  });
});

it("puts a task back only when nobody touched it since, to the place it had", () => {
  const tasks = [task("a"), task("b", { order: 1, due: "2026-01-02", assignee: "bot:u/helper" as Task["assignee"], assigneeLabel: "Helper" })];
  const was = { ...before(tasks, tasks[1] ?? task("b"), board), stamp: 5 };
  expect(was).toMatchObject({ column: "todo", index: 1, due: "2026-01-02" });
  expect([changeBack(was, "move"), changeBack(was, "hand"), changeBack(was, "due")]).toEqual([to("todo"), { kind: "hand", to: "bot:u/helper" }, { kind: "due", to: "2026-01-02" }]);
  expect([whyNotBack(was, task("b", { updatedAt: 5, column: "doing" }), to("doing")), whyNotBack(was, task("b", { updatedAt: 6, column: "doing" }), to("doing")), whyNotBack(was, undefined, to("doing"))]).toEqual([null, "“B” has changed since, so it was left as it is.", "“B” is no longer on this board."]);
});

it("goes by what a task was changed to when the answer was lost", () => {
  const was = { ...before([task("a")], task("a"), board), stamp: null };
  const back = (column: string) => whyNotBack(was, task("a", { column, updatedAt: 9 }), to("doing"));
  expect([back("doing"), back("todo"), back("review")]).toEqual([null, "same", "“A” has changed since, so it was left as it is."]);
  expect([mayHaveSaved({ code: "upstream_error" }), mayHaveSaved({ code: "timeout" }), mayHaveSaved(new Error("x")), mayHaveSaved({ code: "conflict" }), mayHaveSaved({ code: "forbidden" })]).toEqual([true, true, true, false, false]);
  expect(failure("A", { code: "conflict", detail: { reason: "field_conflict" } })).toEqual({ text: "“A” was changed a moment ago, so it was left as it is.", goOn: true });
});

it("sends what the board's own save takes, and believes only an answer that says so", () => {
  expect([patchOf({ kind: "hand", to: "" }), patchOf({ kind: "hand", to: "user:z" }), patchOf({ kind: "hand", to: "bot:u/h" }, "Helper"), patchOf({ kind: "due", to: null })])
    .toEqual([{ assignee: null }, { assignee: "user:z" }, { assignee: "bot:u/h", assigneeLabel: "Helper" }, { due: null }]);
  const a = task("a");
  expect([confirms(task("a", { column: "doing" }), a, to("doing")), confirms(a, a, to("doing")), confirms(task("b", { column: "doing" }), a, to("doing")), confirms(null, a, to("doing"))]).toEqual([true, false, false, false]);
  const after = withSaved([task("a"), task("b", { column: "doing", order: 0 })], task("a", { column: "doing", order: 1, updatedAt: 3 }), to("doing"));
  expect(after.map((t) => [t.id, t.column, t.order])).toEqual([["a", "doing", 1], ["b", "doing", 0]]);
});

it("goes on after a refusal about one task and stops after one about all", () => {
  expect(failure("A", { code: "conflict", detail: { reason: "blocked_by_dependencies", blockers: [{ id: "x", title: "Sign" }] } })).toEqual({ text: "“A” waits for “Sign”.", goOn: true });
  expect(failure("A", { code: "conflict", message: "Zoe changed this." })).toEqual({ text: "“A”: Zoe changed this.", goOn: true });
  expect(failure("A", { code: "network_error" }).goOn).toBe(false);
});

it("says what happened in one line", () => {
  const t = { done: 3, same: 1, not: 2, left: 4, stopped: true };
  expect(resultWords(to("doing"), "Doing", t)).toBe("3 tasks moved to Doing. 1 already was. 2 were not. 4 were not tried, because you stopped.");
  const one = { done: 1, same: 0, not: 0, left: 0, stopped: false };
  expect([resultWords({ kind: "hand", to: "user:z" }, "Zoe", one), resultWords({ kind: "hand", to: "" }, "nobody", one), resultWords({ kind: "due", to: "2026-03-01" }, "", one), resultWords({ kind: "due", to: null }, "", one)])
    .toEqual(["1 task is with Zoe now.", "1 task is unassigned now.", "1 task is due Mar 1 now.", "1 task has no due date now."]);
  expect([resultWords(to("doing"), "Doing", { ...one, done: 0, not: 1 }), undoneWords(one), undoneWords({ ...one, done: 0, not: 1 }), undoneWords({ ...one, done: 0, same: 1 }), resultWords(to("doing"), "Doing", { ...one, done: 0, maybe: 1 })])
    .toEqual(["Nothing was changed. 1 was not.", "1 task put back.", "Nothing was put back. 1 was not.", "1 already was back.", "1 may have changed."]);
  expect(progressWords("undo", 1, 3)).toBe("Putting back 1 of 3");
});
