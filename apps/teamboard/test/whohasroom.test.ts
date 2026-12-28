// Who has room (Labs), the pure part: a row for everyone on the board, by name, and only what the board can count.
import { describe, expect, it, vi } from "vitest";
import type { Person, Task } from "../src/core";
import { firstWords, handOver, loadWords, roomOf, sliceWords } from "../src/room";

const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const people: Person[] = [["z", "Zoe"], ["a", "Ana"], ["me", "Mo"]].map(([id = "", name = ""]) => ({ id, name, email: `${id}@x.test`, role: "member" }));
let n = 0;
const task = (who: string | null, o: Partial<Task> = {}): Task => ({
  id: `t${++n}`, title: `Task ${n}`, order: n, boardId: "b", workspaceId: "w", projectId: null, column: "todo", notes: "", assignee: who as Task["assignee"], assigneeLabel: who ? who.split(/[:/]/).pop() ?? null : null,
  due: null, labels: [], fields: {}, createdBy: { id: "u", name: "U" }, via: null, createdAt: n, updatedAt: 1, commentCount: 0, ...o,
});
const room = (tasks: Task[]) => roomOf({ tasks, columns, doneColumn: "done", people, meId: "me", today: "2026-03-28" });

describe("roomOf", () => {
  it("lists everyone by name, however much they have, with bots apart", () => {
    const r = room([task("user:z"), task("user:z"), task("bot:me/scout"), task(null, { assigneeLabel: "Release agent" }), task("user:gone", { assigneeLabel: "Lee" })]);
    expect(r.people.map((x) => [x.name, x.open.length, x.here])).toEqual([["Ana", 0, true], ["Lee (no longer on this board)", 1, false], ["Mo (you)", 0, true], ["Zoe", 2, true]]);
    expect(r.bots.map((x) => x.name)).toEqual(["Release agent", "scout"]);
  });
  it("counts open tasks only, each in every slice it belongs to", () => {
    const r = room([
      task("user:a", { column: "doing", due: "2026-03-27", labels: ["blocked"] }), task("user:a", { due: "2026-03-28" }), task("user:a", { due: "2026-04-03" }),
      task("user:a", { due: "2026-04-04" }), task("user:a", { column: "done", due: "2026-01-01" }), task("user:a", { column: "gone" }),
    ]);
    const a = r.people[0];
    expect(a && [a.open, a.progress, a.due, a.overdue, a.blocked].map((l) => l.length)).toEqual([4, 1, 2, 1, 1]); // seven days, today included, over the clocks changing
    expect(a && loadWords(a)).toBe("4 open, 1 in progress");
    expect(r.people[1] && loadWords(r.people[1])).toBe("Nothing open on this board");
    expect(sliceWords("due", 2)).toBe("2 due in 7 days");
  });
  it("keeps tasks nobody has in the board's own order, finished ones left out", () => {
    const r = room([task(null, { id: "late", column: "doing", order: 0 }), task(null, { id: "b", order: 5 }), task(null, { id: "a", order: 1 }), task(null, { column: "done" })]);
    expect(r.unassigned.map((t) => t.id)).toEqual(["a", "b", "late"]);
  });
});

describe("firstWords", () => {
  const t = task(null, { title: "Poster" });
  const no = (current: unknown, more = {}) => Object.assign(new Error("A teammate changed assignee."), { code: "conflict", detail: { reason: "field_conflict", field: "assignee", current, ...more } });
  it("names who has the task when a teammate was first", () => {
    expect(firstWords(no("user:a"), t, people, "me")).toBe("Ana was first: “Poster” is with them now.");
    expect(firstWords(no("user:me"), t, people, "me")).toBe("“Poster” is with you already.");
    expect(firstWords(no("user:gone"), t, people, "me")).toBe("A teammate was first: “Poster” is with somebody else now.");
    expect(firstWords(no(null), t, people, "me")).toBe("A teammate changed who has “Poster”. Nobody has it now.");
  });
  it("leaves every other refusal to its own words", () => {
    expect(firstWords(no("x", { field: "notes" }), t, people, "me")).toBeNull();
    expect(firstWords(new Error("offline"), t, people, "me")).toBeNull();
  });
});

describe("handOver", () => {
  it("says who had it when it was read, and wants the same task and person back", async () => {
    const t = task(null, { id: "x" });
    const updateTask = vi.fn(async () => ({ ...t, assignee: "user:a" as const, assigneeLabel: "Ana" }));
    await expect(handOver({ updateTask }, t, "user:a")).resolves.toMatchObject({ assigneeLabel: "Ana" });
    expect(updateTask).toHaveBeenCalledExactlyOnceWith("x", { assignee: "user:a", base: t });
    await expect(handOver({ updateTask }, t, "user:z")).rejects.toThrow("could not confirm who has this task");
    await expect(handOver({ updateTask }, { ...t, id: "y" }, "user:a")).rejects.toThrow("could not confirm");
    await expect(handOver({ updateTask: async () => ({ ...t, assignee: null }) }, t, null)).resolves.toMatchObject({ id: "x" });
  });
});
