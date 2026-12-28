// A copy keeps what describes the work and leaves what happened to the first one.
import { describe, expect, it } from "vitest";
import type { BoardData, Milestone, Task } from "../src/core";
import { copyNote, copyOf, type CopyFrom } from "../src/duplicate";

const task: Task = {
  id: "t1", boardId: "b1", workspaceId: "w1", projectId: null, title: "Send the report", notes: "Use the sheet\n- [x] Numbers\n- [ ] Send", column: "done", order: 3, assignee: "user:ana", assigneeLabel: null, due: "2026-12-01", labels: ["Money"], fields: { size: "M", old: "x", hid: "y" },
  createdBy: { id: "ana", name: "Ana" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 4, milestoneId: "m1", risk: "high", approvalStatus: "approved", blockedBy: [{ id: "t0", title: "First", done: false }],
} as unknown as Task;
const from: CopyFrom = {
  board: { id: "b1", columns: [], fields: [{ id: "size", name: "Size", type: "select", options: [] }, { id: "hid", name: "Hidden", type: "text", hidden: true }] } as unknown as BoardData["board"],
  people: [{ id: "ana", name: "Ana", email: "", role: "member" }] as BoardData["people"], milestones: [{ id: "m1", title: "Launch", status: "open" }] as unknown as Milestone[],
  meId: "me", today: "2026-12-24", doneColumn: "done", firstColumn: "todo",
};

describe("a copy of a task", () => {
  it("starts over from the first column, with its steps open and no past date", () => {
    expect(copyOf(task, from)).toEqual({ title: "Send the report", column: "todo", notes: "Use the sheet\n- [ ] Numbers\n- [ ] Send", assignee: "user:ana", labels: ["Money"], milestoneId: "m1", risk: "high", fields: { size: "M" } });
    expect(copyNote(task, copyOf(task, from))).toBe("Task duplicated. Give the copy a date if it needs one.");
  });
  it("is no request, whoever asked for the first one", () => {
    expect(copyOf({ ...task, notes: "Where?\nOn the site\n\nAsked with the form “Design request”." }, from).notes).toBe("Where?\nOn the site");
    expect("notes" in copyOf({ ...task, notes: "Asked with the form “Design request”." }, from)).toBe(false);
  });
  it("keeps a date still to come and the column of open work", () => {
    const copy = copyOf({ ...task, column: "doing", due: "2026-12-24" }, from);
    expect([copy.column, copy.due]).toEqual(["doing", "2026-12-24"]);
    expect(copyNote({ ...task, due: "2026-12-24" }, copy)).toBe("Task duplicated. This is the copy.");
  });
  it("never puts a bot to work, and drops a person who left and a milestone that closed", () => {
    const bot = { ...task, assignee: "bot:me/b1", due: null } as unknown as Task;
    expect(copyOf(bot, from).assignee).toBeUndefined();
    expect(copyNote(bot, copyOf(bot, from))).toBe("Task duplicated. Give the copy an assignee if it needs one.");
    const gone = copyOf(task, { ...from, people: [], milestones: [{ ...from.milestones[0], status: "done" } as unknown as Milestone] });
    expect([gone.assignee, gone.milestoneId]).toEqual([undefined, undefined]);
  });
});
