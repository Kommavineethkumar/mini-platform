import { describe, expect, it } from "vitest";
import type { Task, Update } from "../src/core";
import type { BoardTasks } from "../src/boardTasks";
import { taskInput } from "../src/blockerTasks";
import { linesToAdd } from "../src/linesToTasks";
import { saidAndDone, saidSentence } from "../src/saidDone";

const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const task = (id: string, title: string, column = "todo", rest: Partial<Task> = {}): Task => ({ id, title, column, columnId: column, updatedAt: 2000, ...rest });
const board = (...tasks: Task[]): BoardTasks => ({ tasks, columns, doneColumn: "done" });
const posted = (next: string): Update => ({ id: "u1", health: "on_track", createdAt: 1000, body: `## Completed\nNone\n\n## Up next\n${next}\n\n## Blockers\nNone` });

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

describe("which lines are offered", () => {
  it("those that match no open task, each once, without the note a draft adds", () => {
    const got = linesToAdd(posted("- Fix the form\n- Call the venue (was due Dec 20)\n  - ask about parking\n- call the venue\n- Renew the domain").body, board(task("1", "Fix the form"), task("2", "Renew the domain", "done")));
    expect(got.map(taskInput)).toEqual([{ title: "Call the venue", notes: "ask about parking" }, { title: "Renew the domain" }]);
    expect(linesToAdd(posted("None").body, board())).toEqual([]);
    expect(linesToAdd("Free text", board())).toEqual([]);
  });
});

describe("what you said, what happened", () => {
  const now = new Date(2026, 11, 23, 10).getTime();
  it("says what became of each line, and never counts a task finished before it was planned", () => {
    const last = { ...posted("- Fix the form\n- Weekly report\n- Write the guide (was due Dec 1)\n- Launch\n- Ring Theo"), createdAt: 1500 };
    const list = saidAndDone(last, board(task("1", "Fix the form", "done"), task("2", "Weekly report", "done", { updatedAt: 1000 }), task("3", "Weekly report", "doing"), task("4", "Write the guide", "todo", { due: "2026-12-20" }), task("5", "Launch", "todo", { blocked: true })), now);
    expect(list.map(s => [s.text, s.became, s.task])).toEqual([["Fix the form", "done", "1"], ["Weekly report", "underway", "3"], ["Write the guide", "todo", "4"], ["Launch", "blocked", "5"], ["Ring Theo", "missing", undefined]]);
    expect(list[2]?.words).toMatch(/^Not started, was due /);
    expect(saidSentence(list)).toBe("Last time you planned 5 things: 1 done, 1 under way, 1 blocked, 1 not started, 1 not on the board.");
    expect(saidSentence(list.slice(0, 1))).toBe("Last time you planned 1 thing: done.");
    expect(saidSentence([must(list[0]), must(list[0])])).toBe("Last time you planned 2 things: all done.");
  });
});
