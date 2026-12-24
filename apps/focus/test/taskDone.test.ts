import { describe, expect, it } from "vitest";
import { handedTask } from "../src/focusTasks";
import { isDone, refusalWords, standingOf } from "../src/taskDone";

const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const task = (columnId: string) => ({ id: "tsk_1", title: "Write the launch post", columnId });

it("says where a task stands, against the column the board calls done or else its last", () => {
  const open = standingOf({ board: { columns }, tasks: [task("doing")] }, "tsk_1");
  expect(open).toEqual({ at: columns[1], done: columns[2] });
  expect(open && isDone(open)).toBe(false);
  const named = standingOf({ board: { columns, doneColumn: "doing" }, tasks: [task("doing")] }, "tsk_1");
  expect(named && isDone(named)).toBe(true);
  expect(standingOf({ board: { columns }, tasks: [task("doing")] }, "tsk_2")).toBeNull();
  expect(standingOf({ board: { columns: [columns[0]] }, tasks: [task("todo")] }, "tsk_1")).toBeNull();
  for (const bad of [null, {}, { tasks: "x" }]) expect(standingOf(bad, "tsk_1")).toBeNull();
  // Somebody who may only look at the board is not asked to move it.
  expect(standingOf({ board: { columns, readOnly: true }, tasks: [task("doing")] }, "tsk_1")).toBeNull();
});

it("says a refusal plainly, never with the action's id", () => {
  expect(refusalWords({ code: "request_denied", message: "x" })).toBe("The task was not moved. You did not allow it.");
  expect(refusalWords({ code: "timeout" }, true)).toBe("The task was not moved. The request was not answered in time.");
  expect(refusalWords({ code: "timeout" })).toBe("The task was not moved. Board did not answer. Try again.");
  expect(refusalWords({ code: "denied_by_rule", message: "A rule blocks teamboard.task.update.v1." })).not.toContain("teamboard");
  expect(refusalWords(new Error("Only the board's designated reviewer can mark this task done."), false, true)).toBe("The task was not moved back. Only the board's designated reviewer can mark this task done.");
  expect(refusalWords(undefined)).toBe("The task was not moved. Board did not say why.");
});

describe("a block handed over from a task", () => {
  const here = { workspace: "ws1", account: "a", project: "p1" }, now = 1_000_000_000;
  const read = (params: unknown) => handedTask(params, here, now);
  it("reads the id, the title and the place, and nothing else", () => {
    expect(read({ task: { id: "tsk_1", title: " Write\nthe post ", notes: "secret", place: { ...here, project: "p2", extra: 1 } }, start: true }))
      .toEqual({ taskId: "tsk_1", title: "Write the post", place: { ...here, project: "p2" } });
    expect(read({ task: { id: "tsk_1", title: "Post" } })).toEqual({ taskId: "tsk_1", title: "Post", place: here });
    expect(read({ task: { id: "tsk_1", title: "x".repeat(500) } })?.title).toHaveLength(200);
  });
  it("gives no link for a board of another workspace", () => {
    expect(read({ task: { id: "tsk_1", title: "Post", place: { workspace: "ws2" } } })).toEqual({ taskId: "tsk_1", title: "Post" });
  });
  it("refuses anything else, and one that came back with a restored window", () => {
    for (const bad of [null, "x", {}, { task: "tsk_1" }, { task: { id: "tsk_1" } }, { task: { id: "tsk_1", title: " " } }, { task: { id: "../x", title: "Post" } }, { task: { id: 4, title: "Post" } }, { task: { id: "tsk_1", title: "Post", place: "ws1" } }]) expect(read(bad)).toBeNull();
    const task = { id: "tsk_1", title: "Post" };
    expect(read({ task, at: now - 60_000 })).not.toBeNull();
    expect(read({ task, at: now - 11 * 60_000 })).toBeNull();
    expect(read({ task, at: "now" })).toBeNull();
    expect(handedTask({ task }, undefined, now)).toBeNull();
  });
});
