import { expect, it } from "vitest";
import { changedAt, taskNow, untouched } from "../src/taskStanding";

const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const answer = (columnId: string, board: object = {}, more: object = {}) => ({ board: { columns, ...board }, tasks: [{ id: "tsk_1", title: "T", columnId, updatedAt: 5, ...more }] });

it("knows where a task stands and which column is done", () => {
  expect(taskNow(answer("doing"), "tsk_1")).toEqual({ is: "open", from: columns[1], done: columns[2], updatedAt: 5 });
  expect(taskNow(answer("done"), "tsk_1")).toEqual({ is: "done", done: columns[2], updatedAt: 5 });
  expect(taskNow({ board: { columns }, tasks: [{ id: "tsk_1", column: "To do" }] }, "tsk_1")).toEqual({ is: "open", from: columns[0], done: columns[2] });
});
it("leaves a board with a review to the board, and still says when the task is done there", () => {
  expect(taskNow(answer("doing", { doneColumn: "done" }), "tsk_1")).toEqual({ is: "review" });
  expect(taskNow(answer("done", { doneColumn: "done" }), "tsk_1").is).toBe("done");
});
it("says a task is gone only when the whole board was read", () => {
  expect(taskNow(answer("doing"), "tsk_9").is).toBe("gone");
  expect(taskNow({ board: { columns }, tasks: Array.from({ length: 500 }, (_, i) => ({ id: `tsk_${i + 10}` })) }, "tsk_9").is).toBe("unknown");
});
it("offers nothing it cannot be sure of", () => {
  for (const bad of [undefined, {}, { tasks: [] }, { board: {}, tasks: [{ id: "tsk_1" }] }, answer("elsewhere"), { board: { columns: [columns[0]] }, tasks: [{ id: "tsk_1", columnId: "todo" }] }]) expect(taskNow(bad, "tsk_1").is).toBe("unknown");
});
it("takes a move back only when nothing has changed since", () => {
  const done = taskNow(answer("done"), "tsk_1");
  expect([untouched(done, 5), untouched(done, 4), untouched(done, undefined), untouched(taskNow(answer("doing"), "tsk_1"), 5)]).toEqual([true, false, false, false]);
  expect([changedAt({ task: { updatedAt: 7 } }), changedAt({}), changedAt(null)]).toEqual([7, undefined, undefined]);
});
