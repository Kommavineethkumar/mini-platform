// Since you last looked (Labs), the pure part: the picture kept on this device, what counts as news, and the words.
import { describe, expect, it } from "vitest";
import type { Task } from "../src/core";
import { AWAY_MS, SEEN_CAP, STALE_MS, comparable, newsIds, newsOf, ownChange, ownRemoval, parseSeen, seenKey, takeSeen, whenWords } from "../src/since";
import type { Seen } from "../src/since";

const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: id, order: 0, boardId: "b1", workspaceId: "w", projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "x", name: "X" }, via: null, createdAt: 100, updatedAt: 100, commentCount: 0, ...o,
});
const zoe = { assignee: "user:zoe" as Task["assignee"], assigneeLabel: "Zoe" };
const ana = { assignee: "user:ana" as Task["assignee"], assigneeLabel: "Ana" };
const news = (seen: Seen, tasks: Task[], meId = "ana") => newsOf(seen, { tasks, columns, doneColumn: "done", meId, ...newsIds(seen, tasks, columns) });

describe("what changed", () => {
  it("says it in one line and on each card", () => {
    const before = [task("a", { column: "doing" }), task("b", { column: "doing" }), task("c"), task("d", { due: "2026-03-02" }), task("e", ana), task("f"), task("g"), task("same")];
    const seen = takeSeen("b1", before, "done", 1000);
    const n = news(seen, [task("a", { column: "done" }), task("b", { column: "done" }), task("c", { ...ana, column: "doing" }), task("d", { due: "2026-03-05" }), task("e", zoe),
      task("f", { due: "2026-03-05" }), task("same", { updatedAt: 9999, notes: "edited", commentCount: 3, order: 4 }), task("n1"), task("n2", ana), task("n3", zoe)]);
    expect(n.line).toBe("3 new tasks, 2 moved to Done, 1 moved to Doing, 2 now yours, 3 other changes, 1 no longer here");
    expect(Object.fromEntries(n.cards)).toEqual({
      a: "Moved from Doing to Done", b: "Moved from Doing to Done", c: "Moved from To do to Doing, now yours", d: "Due Mar 5, was Mar 2", e: "Was yours, now with Zoe",
      f: "Due Mar 5, had no date", n1: "New", n2: "New, yours", n3: "New",
    });
  });

  it("uses the singular, says a removed date and an unassigned task, and is empty when nothing changed", () => {
    const before = [task("a", { due: "2026-03-02" }), task("b", zoe), task("c", { column: "done" })];
    const seen = takeSeen("b1", before, "done", 0);
    const n = news(seen, [task("a"), task("b"), task("c", { column: "done" }), task("n")]);
    expect(n.line).toBe("1 new task, 2 other changes");
    expect([n.cards.get("a"), n.cards.get("b")]).toEqual(["Due date removed", "Now unassigned"]);
    expect(news(seen, before)).toEqual({ cards: new Map(), line: "" });
  });

  it("does not call it a move when the column itself left the board", () => {
    const seen = takeSeen("b1", [task("a", { column: "old" })], "done", 0);
    expect(news(seen, [task("a", { column: "doing" })]).line).toBe("");
  });

  it("knows nobody as the reader until the board says who that is", () => {
    const seen = takeSeen("b1", [task("a")], "done", 0);
    expect(news(seen, [task("a", ana)], "").cards.get("a")).toBe("Now with Ana");
  });

  it("is about the tasks found on the return: a later one is left out, and one put back is no news", () => {
    const seen = takeSeen("b1", [task("a"), task("b")], "done", 0);
    const ids = newsIds(seen, [task("a", { column: "doing" }), task("b")], columns);
    const later = (tasks: Task[]) => newsOf(seen, { tasks, columns, doneColumn: "done", meId: "ana", ...ids }).line;
    expect(later([task("a", { column: "done" }), task("b", { column: "doing" }), task("n")])).toBe("1 moved to Done");
    expect(later([task("a"), task("b")])).toBe("");
  });
});

describe("the person's own changes", () => {
  it("count for the part they changed only", () => {
    const seen = takeSeen("b1", [task("a"), task("gone")], "done", 0);
    const theirs = task("a", { column: "doing" }); // a teammate moved it
    const mine = { ...theirs, due: "2026-03-05" };
    const patched = ownRemoval(ownChange(ownChange(seen, theirs, mine), undefined, task("made")), "gone");
    expect(news(patched, [mine, task("made")]).line).toBe("1 moved to Doing");
    expect(news(ownChange(patched, mine, { ...mine, column: "done" }), [{ ...mine, column: "done" }, task("made")]).line).toBe("");
  });
  it("leave a teammate's new task new", () => {
    const seen = takeSeen("b1", [], "done", 0);
    expect(ownChange(seen, task("n"), task("n", { column: "doing" }))).toBe(seen);
    expect(ownRemoval(seen, "n")).toBe(seen);
  });
});

describe("the picture on this device", () => {
  it("is cut on a big board, keeps the open and latest, and does not call the rest new", () => {
    const many = Array.from({ length: SEEN_CAP + 5 }, (_, i) => task(`t${i}`, { createdAt: i, updatedAt: i, column: i > SEEN_CAP ? "done" : "todo" }));
    const seen = takeSeen("b1", many, "done", 0);
    expect(seen.cut).toBe(true);
    expect(Object.keys(seen.rows)).toHaveLength(SEEN_CAP);
    expect(seen.rows[`t${SEEN_CAP + 4}`]).toBeUndefined();
    expect(news(seen, [...many, task("n", { createdAt: SEEN_CAP + 50 })]).line).toBe("1 new task");
  });
  it("reads back what it wrote and nothing else", () => {
    const seen = takeSeen("b1", [task("a", ana)], "done", 5);
    expect(parseSeen(JSON.parse(JSON.stringify(seen)))).toEqual(seen);
    for (const bad of [null, undefined, 3, "x", [], {}, { ...seen, v: 2 }, { ...seen, at: "5" }, { ...seen, rows: null }, { ...seen, rows: [] }, { ...seen, rows: { a: ["todo", ""] } }, { ...seen, rows: { a: ["todo", 1, ""] } }]) expect(parseSeen(bad)).toBeNull();
  });
  it("is compared with after half an hour, on the same board, and not after two months", () => {
    const seen = takeSeen("b1", [], "done", 1_000_000);
    expect(comparable(seen, "b1", 1_000_000 + AWAY_MS)).toBe(true);
    expect(comparable(seen, "b1", 1_000_000 + AWAY_MS - 1)).toBe(false);
    expect(comparable(seen, "b2", 1_000_000 + AWAY_MS)).toBe(false);
    expect(comparable(seen, "b1", 1_000_001 + STALE_MS)).toBe(false);
    expect(comparable(seen, "b1", 0)).toBe(false); // the clock was set back
  });
  it("has one key per board", () => { expect([seenKey({}), seenKey({ project: "acct/prj_1" })]).toEqual(["teamboard.seen.workspace", "teamboard.seen.prj_1"]); });
});

it("says when in words, over midnight and a clock change", () => {
  const now = new Date(2026, 2, 30, 9).getTime();
  const words = (...d: [number, number, number, number]) => whenWords(new Date(...d).getTime(), now);
  expect(words(2026, 2, 30, 8)).toMatch(/^today at .*8.*00/);
  expect(words(2026, 2, 29, 23)).toMatch(/^yesterday at /); // the clocks change on this night in much of Europe
  expect(words(2026, 2, 25, 10)).toMatch(/^on Wednesday at /);
  expect(words(2026, 2, 23, 10)).toBe("on Mar 23");
});
