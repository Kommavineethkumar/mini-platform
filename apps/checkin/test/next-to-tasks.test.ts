import { describe, expect, it, vi } from "vitest";
import type { Task, Update } from "../src/core";
import type { BoardTasks } from "../src/boardTasks";
import { addLine, createInput, linesToAdd, readAnswer, type AddWays, type NextLine } from "../src/linesToTasks";
import { saidAndDone, saidSentence } from "../src/saidDone";

const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const task = (id: string, title: string, column = "todo", rest: Partial<Task> = {}): Task => ({ id, title, column, columnId: column, updatedAt: 2000, ...rest });
const board = (...tasks: Task[]): BoardTasks => ({ tasks, columns, doneColumn: "done" });
const posted = (next: string): Update => ({ id: "u1", health: "on_track", createdAt: 1000, body: `## Completed\nNone\n\n## Up next\n${next}\n\n## Blockers\nNone` });
const line: NextLine = { id: "u1:0", title: "Call the venue", attempt: 0 };

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

describe("which lines are offered", () => {
  it("those that match no open task, each once, as clean titles", () => {
    const got = linesToAdd(posted("- Fix the form\n- Call the venue (was due Dec 20)\n  - ask about parking\n- call the venue\n- Renew the domain"), board(task("1", "Fix the form"), task("2", "Renew the domain", "done")));
    expect(got).toEqual([{ id: "u1:1", title: "Call the venue", notes: "ask about parking", attempt: 0 }, { id: "u1:2", title: "Renew the domain", attempt: 0 }]);
    expect(linesToAdd(posted("None"), board())).toEqual([]);
    expect(linesToAdd({ ...posted(""), body: "Free text" }, board())).toEqual([]);
  });
  it("keeps the whole text of a long line in the notes", () => {
    const [long] = linesToAdd(posted(`- ${"word ".repeat(60)}`), board());
    expect([...must(long).title].length).toBeLessThanOrEqual(200);
    expect(createInput(must(long), "2026-12-30")).toMatchObject({ assignee: "me", due: "2026-12-30", notes: "word ".repeat(60).trim() });
  });
});

/** A Board that keeps its tasks and Mini's receipts, with answers that can be lost. */
function mini(start: Task[] = []) {
  const tasks = [...start], keys = new Map<string, "ok" | "timeout" | "error">();
  let lose: "" | "after" | "before" = "", down = false, front = true;
  const ways: AddWays = {
    send: vi.fn(async (input, key) => {
      const ran = keys.get(key);
      if (ran) return { status: "denied", error: { code: "conflict", detail: { reason: "already_ran", outcome: ran === "ok" ? "ok" : "error", errorCode: ran } } };
      if (lose === "before") throw Object.assign(new Error("lost"), { code: "network_error" });
      keys.set(key, "ok");
      tasks.push(task(`t${tasks.length}`, String(input.title)));
      if (lose === "after") throw new Error("lost");
      return { status: "ok", output: { task: { id: must(tasks.at(-1)).id } } };
    }),
    read: async () => { if (down) throw new Error("down"); return board(...tasks); },
    answered: async () => "allowed", still: () => front,
  };
  return { ways, tasks, keys, set: (o: { lose?: typeof lose; down?: boolean; front?: boolean }) => { lose = o.lose ?? lose; down = o.down ?? down; front = o.front ?? front; } };
}

describe("a line never becomes two tasks", () => {
  it("adds it, and an added or hand-made one is only found again", async () => {
    const m = mini();
    expect(await addLine(line, "", false, m.ways)).toEqual({ is: "added", task: "t0" });
    expect(await addLine(line, "", false, m.ways)).toEqual({ is: "added", task: "t0" });
    expect(m.ways.send).toHaveBeenCalledTimes(1);
  });
  it("finds the task when only the answer was lost", async () => {
    const m = mini(); m.set({ lose: "after" });
    expect(await addLine(line, "", false, m.ways)).toEqual({ is: "added", task: "t0" });
    expect(m.tasks).toHaveLength(1);
  });
  it("lost answer and unreadable board: unsure, then the next press settles it without a second task", async () => {
    const m = mini();
    const send = m.ways.send; m.ways.send = async (...a) => { m.set({ down: true }); return send(...a); };
    m.set({ lose: "after" });
    expect(await addLine(line, "", false, m.ways)).toEqual({ is: "unsure" });
    expect(await addLine(line, "", true, m.ways)).toEqual({ is: "unsure" });
    m.set({ down: false, lose: "" });
    expect(await addLine(line, "", true, m.ways)).toEqual({ is: "added", task: "t0" });
    expect(m.tasks).toHaveLength(1);
  });
  it("a renamed or finished task is not made again: Mini's receipt knows the call ran", async () => {
    const m = mini();
    await addLine(line, "", false, m.ways);
    m.tasks[0] = task("t0", "Phone the venue");
    expect(await addLine(line, "", true, m.ways)).toEqual({ is: "added" });
    expect(m.tasks).toHaveLength(1);
  });
  it("never arrived: the same key is sent again; an attempt that ended with nothing on the board gets a new one", async () => {
    const m = mini(); m.set({ lose: "before" });
    expect(await addLine(line, "", false, m.ways)).toEqual({ is: "unsure" });
    m.set({ lose: "" });
    expect(await addLine(line, "", true, m.ways)).toEqual({ is: "added", task: "t0" });
    expect([...m.keys.keys()]).toEqual(["checkin.next:u1:0:0"]);
    const late = mini(); late.keys.set("checkin.next:u1:0:0", "timeout");
    expect(await addLine(line, "", true, late.ways)).toEqual({ is: "refused", why: "It did not reach the board.", attempt: 1 });
    late.keys.set("checkin.next:u1:0:1", "error");
    expect(await addLine({ ...line, attempt: 1 }, "", false, late.ways)).toMatchObject({ is: "added" });
    expect(late.tasks).toHaveLength(1);
  });
  it("sends nothing when the board cannot be read or another project is in front", async () => {
    const m = mini(); m.set({ down: true });
    expect(await addLine(line, "", false, m.ways)).toMatchObject({ is: "refused", attempt: 0 });
    m.set({ down: false, front: false });
    expect(await addLine(line, "", false, m.ways)).toEqual({ is: "stopped" });
    expect(m.ways.send).not.toHaveBeenCalled();
  });
  it("reads a plain refusal in the Board's words", () => {
    expect(readAnswer({ status: "denied", error: { code: "forbidden", message: "You can only read this board." } })).toEqual({ is: "refused", why: "You can only read this board." });
    expect(readAnswer(null)).toEqual({ is: "unsure" });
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
