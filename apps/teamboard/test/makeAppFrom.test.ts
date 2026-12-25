// What Builder is handed of a task and of a board: what they hold, and nobody's name.
import { makeAppRequest } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import type { Board, Task } from "../src/core";
import { boardSeed, taskSeed } from "../src/makeAppFrom";

let made = 0;
const task = (over: Partial<Task> = {}): Task => ({
  id: `t${++made}`, boardId: "b1", workspaceId: "w1", projectId: "p1", title: `Task ${made}`, notes: "", column: "todo", order: made, assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "u1", name: "Priya Rao" }, via: null, createdAt: made, updatedAt: made, commentCount: 0, ...over,
});
const board = (over: Partial<Board> = {}): Board => ({
  id: "b1", workspace: { id: "w1", name: "Engineering" }, project: { id: "p1", name: "Website" }, fields: [], cardFields: [],
  columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], ...over,
});
const people = [{ id: "u1", name: "Priya Rao", email: "p@a.co", role: "member" }];
const names = (b: Board, tasks: Task[]) => boardSeed({ board: b, tasks, people })?.table?.columns.map((c) => c.name);

describe("a task", () => {
  it("goes as its title, its notes and its steps, with the way back", () => {
    const notes = "For the spring fair.\n\n- [x] Book the hall\n  Ask for the small one.\n- [ ] Print the posters";
    const out = taskSeed(task({ id: "t_1", title: "Plan the fair", notes, assignee: "user:u1" as never, assigneeLabel: "Priya Rao", commentCount: 3 }));
    expect(out).toEqual({
      kind: "task", title: "Plan the fair", text: notes, list: [{ text: "Book the hall", done: true }, { text: "Print the posters", done: false }],
      back: { view: "main", params: { task: "t_1" } },
    });
    expect(makeAppRequest(out).data).toMatchObject(out);
  });
  it("is its title alone when it holds nothing else", () => {
    expect(taskSeed(task({ id: "t_2", title: "Call the bank", notes: " \n" }))).toEqual({ kind: "task", title: "Call the bank", back: { view: "main", params: { task: "t_2" } } });
  });
});

describe("a board", () => {
  it("goes as a list when its open tasks hold only titles", () => {
    expect(boardSeed({ board: board(), tasks: [task({ title: "One" }), task({ title: "Old", column: "done", due: "2026-01-01" }), task({ title: "Two" })], people }))
      .toEqual({
        kind: "tasks", title: "Website", list: [{ text: "One", done: false }, { text: "Two", done: false }],
        sheet: { columns: [{ name: "Task", type: "text", known: true }, { name: "Done", type: "yesno", known: true }], rows: [["One", "No"], ["Two", "No"]], count: 2 },
      });
  });
  it("goes as a table with the columns that hold something, and choices from its own names", () => {
    const fields: Board["fields"] = [
      { id: "pr", name: "Priority", type: "select", options: [{ id: "l", label: "Low", color: "gray" }, { id: "h", label: "High", color: "red" }] },
      { id: "est", name: "Estimate", type: "number" }, { id: "ok", name: "Signed off", type: "checkbox" }, { id: "spec", name: "Spec", type: "url" },
      { id: "empty", name: "Budget", type: "number" }, { id: "secret", name: "Internal", type: "text", hidden: true },
    ];
    const tasks = [
      task({ title: "Second", column: "doing", labels: ["Web", "Copy"], fields: { est: 0, ok: true } }),
      task({ title: "First", due: "2026-12-30", fields: { pr: "h", est: 3, spec: "https://a.co/spec/1", secret: "x" } }),
      task({ title: "Finished", column: "done", fields: { empty: 9 } }),
    ];
    const out = boardSeed({ board: board({ fields }), tasks, people });
    expect(out).toEqual({
      kind: "tasks", title: "Website",
      table: {
        columns: [
          { name: "Task", type: "text", known: true }, { name: "Status", type: "choice", known: true, choices: ["To do", "Doing", "Done"] }, { name: "Due", type: "date", known: true }, { name: "Priority", type: "choice", known: true, choices: ["Low", "High"] },
          { name: "Estimate", type: "number", known: true }, { name: "Signed off", type: "yesno", known: true }, { name: "Spec", type: "link", known: true }, { name: "Labels", type: "text", known: true },
        ],
        rows: [["First", "To do", "2026-12-30", "High", "3", "", "https://a.co/spec/1", ""], ["Second", "Doing", "", "", "0", "Yes", "", "Web, Copy"]],
        count: 2,
      },
    });
    if (out) expect(makeAppRequest(out).data.sheet).toEqual(out.table);
  });
  it("names nobody: not who a task is given to, and no field or label that holds a person's name", () => {
    const fields: Board["fields"] = [
      { id: "rev", name: "Reviewer", type: "person" }, { id: "ag", name: "Helper", type: "agent" }, { id: "own", name: "Owner", type: "text" },
      { id: "lead", name: "Lead", type: "select", options: [{ id: "a", label: "Priya Rao", color: "gray" }, { id: "b", label: "Nobody", color: "gray" }] },
    ];
    const tasks = [
      task({ due: "2026-12-30", assigneeLabel: "Sam Left", labels: ["priya rao", "Web"], fields: { rev: "u1", ag: "Scout", own: " sam left ", lead: "b" } }),
      task({ createdBy: { id: "u9", name: "Lin Ode" }, labels: ["Lin Ode"], fields: { own: "The shop" } }),
    ];
    expect(names(board({ fields }), tasks)).toEqual(["Task", "Status", "Due", "Labels"]);
    expect(JSON.stringify(boardSeed({ board: board({ fields }), tasks, people }))).not.toMatch(/priya|sam left|scout|lin ode/i);
  });
  it("sends every open task", () => {
    const table = boardSeed({ board: board(), tasks: Array.from({ length: 9 }, () => task({ due: "2026-12-30" })), people })?.table;
    expect([table?.rows.length, table?.count]).toEqual([9, 9]);
  });
  it("sends finished tasks only when nothing is open, and nothing for an empty board", () => {
    expect(boardSeed({ board: board(), tasks: [task({ title: "Old", column: "done" })], people })?.list).toEqual([{ text: "Old", done: true }]);
    expect(boardSeed({ board: board(), tasks: [], people })).toBeNull();
  });
  it("is named as the person sees it, and only the personal board has a way back", () => {
    const at = (b: Board) => { const { title, back } = boardSeed({ board: b, tasks: [task()], people }) ?? {}; return { title, back }; };
    expect(at(board({ personal: true, workspace: null, project: null }))).toEqual({ title: "Personal board", back: { view: "main", params: {} } });
    expect(at(board({ project: null }))).toEqual({ title: "Engineering", back: undefined });
  });
});
