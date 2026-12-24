import { describe, expect, it, vi } from "vitest";
import { activityId } from "@mini/types/teamActivity";
import { CHANGE_DAYS, CHANGE_MAX, projectChanges, readFeed, type ChangeInput, type FeedPage } from "./projectChanges";
import type { OrgTask, SnapshotMeta } from "./types";

const NOW = Date.UTC(2026, 11, 24, 12), MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const NAMES: Record<string, string> = { me: "Asha", ben: "Ben", priya: "Priya" };
const task = (id: string, o: Partial<OrgTask> = {}): OrgTask => ({ id, title: `Task ${id}`, workspaceId: "ws1", projectId: "p1", columnName: "To do", createdAt: NOW - 60 * DAY, createdBy: { id: "ben", name: "Ben" }, ...o } as OrgTask);
const ev = (type: string, id: string, ago: number, o: { by?: string | null; data?: object; project?: string } = {}) => ({
  type, at: NOW - ago, actorId: o.by === undefined ? "priya" : o.by, target: { kind: "task", id }, scope: { kind: "project", workspaceId: "ws1", projectId: o.project ?? "p1" }, data: { title: "as it was called then", ...o.data },
});
const told = (app: string, key: string, by: string, ago: number, did: string[], o: object = {}) => [activityId(app, key, by), { seq: 1, by, at: NOW - ago, value: { v: 1, app, key, title: `Name of ${key}`, by, byName: NAMES[by], did, ...o } }] as const;
const room = (...all: (readonly [string, unknown])[]) => ({ head: 1, entries: Object.fromEntries(all) });
const list = (o: Partial<ChangeInput>) => projectChanges({ room: null, events: [], tasks: [], shared: [], projectId: "acct/p1", me: "me", nameOf: (id) => NAMES[id] ?? "Someone", now: NOW, ...o });
const said = (o: Partial<ChangeInput>) => list(o).map((c) => `${c.title}: ${c.words}`);

describe("tasks", () => {
  it("says who did what to a task, by the name it has now", () => {
    const tasks = [task("a"), task("b", { done: true, columnName: "Done" }), task("c", { columnName: "Review" }), task("d"), task("e")];
    expect(said({ tasks, events: [
      ev("task.commented", "a", 5 * HOUR, { by: "ben" }),
      ev("task.moved", "b", 4 * HOUR, { data: { from: "Doing", to: "Done" } }),
      ev("task.moved", "c", 3 * HOUR, { by: "me", data: { from: "Doing", to: "Review" } }),
      ev("task.assigned", "d", 2 * HOUR, { data: { assigneeLabel: "Ben" } }),
      ev("task.updated", "e", HOUR, { data: { fields: ["due", "order"] } }),
    ] })).toEqual(["Task e: Priya changed it", "Task d: Priya assigned it to Ben", "Task c: You moved it to Review", "Task b: Priya finished it", "Task a: Ben commented on it"]);
  });

  it("puts the same thing done to several tasks on one row, which opens the board", () => {
    const tasks = ["a", "b", "c", "d"].map((id) => task(id));
    const rows = list({ tasks, events: [ev("task.commented", "d", 9 * HOUR), ev("task.commented", "a", 3 * HOUR), ev("task.commented", "b", 2 * HOUR), ev("task.commented", "c", HOUR), ev("task.commented", "c", MIN)] });
    expect(rows.map((c) => [c.title, c.words, c.at, c.opens])).toEqual([
      ["Task c and 2 more", "Priya commented on 3 tasks", NOW - MIN, { to: "board" }],
      ["Task d", "Priya commented on it", NOW - 9 * HOUR, { to: "task", id: "d" }],
    ]);
  });

  it("tells one thing of several one person did to a task together: the one worth most", () => {
    const tasks = [task("a", { done: true, columnName: "Done" })];
    expect(said({ tasks, events: [ev("task.updated", "a", 50 * MIN, { data: { fields: ["title"] } }), ev("task.moved", "a", 40 * MIN, { data: { from: "Doing", to: "Done" } }), ev("task.commented", "a", 30 * MIN)] })).toEqual(["Task a: Priya finished it"]);
    expect(said({ tasks, events: [ev("task.commented", "a", 50 * MIN, { by: "ben" }), ev("task.commented", "a", 30 * MIN)] })).toHaveLength(2);
  });

  it("knows who added a task from the task when the feed has forgotten, once and not when it is old", () => {
    const tasks = [task("a", { createdAt: NOW - DAY }), task("b", { createdAt: NOW - DAY - HOUR }), task("c", { createdAt: NOW - (CHANGE_DAYS + 1) * DAY }), task("d", { createdAt: NOW - 3 * DAY, createdBy: { id: "gone", name: "Lee" } } as Partial<OrgTask>)];
    expect(said({ tasks, events: [ev("task.created", "a", DAY, { by: "ben" })] })).toEqual(["Task a and 1 more: Ben added 2 tasks", "Task d: Lee added it"]);
  });

  it("leaves out a new order, another project, a task that is gone, someone who may not be named and what is no event", () => {
    const tasks = [task("a")];
    expect(list({ tasks, events: [
      ev("task.moved", "a", HOUR, { data: { from: "To do", to: "To do" } }), ev("task.updated", "a", HOUR, { data: { fields: ["order"] } }), ev("task.commented", "a", HOUR, { project: "p2" }),
      ev("task.commented", "zz", HOUR), ev("task.commented", "a", HOUR, { by: null }), ev("task.work", "a", HOUR), null, "x", { type: "task.commented" },
    ] })).toEqual([]);
  });
});

describe("what apps told", () => {
  it("names the thing, who and what, and opens it in its app", () => {
    const [c] = list({ room: room(told("dev.mini.notes", "note:1", "priya", HOUR, ["renamed it", "added a table"])) });
    expect(c).toMatchObject({ app: "dev.mini.notes", title: "Name of note:1", words: "Priya renamed it and added a table", opens: { to: "item", key: "note:1" } });
  });

  it("says what was done to the project itself instead of its name, and goes to that part of the page", () => {
    const rows = list({ room: room(told("dev.mini.portal", "project:p1", "ben", HOUR, ["posted a check-in"]), told("dev.mini.portal", "project:p1", "me", 2 * HOUR, ["added a milestone"]), told("dev.mini.portal", "project:p2", "me", 3 * HOUR, [])) });
    expect(rows.map((c) => [c.title, c.words, c.opens])).toEqual([
      ["Posted a check-in", "Ben", { to: "tab", tab: "updates" }], ["Added a milestone", "You", { to: "tab", tab: "milestones" }], ["Name of project:p2", "You changed it", { to: "item", key: "project:p2" }],
    ]);
  });

  it("does not believe an entry in another person's name, nor one that is old", () => {
    const [id, e] = told("dev.mini.notes", "note:1", "priya", HOUR, []);
    expect(list({ room: room([id, { ...e, by: "ben" }], told("dev.mini.notes", "note:2", "priya", (CHANGE_DAYS + 1) * DAY, [])) })).toEqual([]);
  });
});

describe("all of it", () => {
  const snap = (id: string, ago: number, o: Partial<SnapshotMeta> = {}): SnapshotMeta => ({ id, kind: "board", title: "Launch board", authorId: "ben", authorName: "Ben", createdAt: NOW - ago, ...o });
  it("is one list, the newest first, with what was shared", () => {
    expect(said({ tasks: [task("a")], events: [ev("task.commented", "a", 2 * HOUR)], shared: [snap("s1", HOUR), snap("s2", 20 * DAY)], room: room(told("dev.mini.notes", "n", "me", 3 * HOUR, ["added a table"])) }))
      .toEqual(["Launch board: Ben shared this board", "Task a: Priya commented on it", "Name of n: You added a table"]);
  });
  it("ends somewhere, and a time ahead of ours reads as now", () => {
    const rows = list({ shared: Array.from({ length: CHANGE_MAX + 5 }, (_, i) => snap(`s${i}`, i ? i * MIN : -DAY)) });
    expect(rows).toHaveLength(CHANGE_MAX);
    expect(rows[0]?.at).toBe(NOW);
  });
});

describe("the feed", () => {
  it("reads all its pages from the start", async () => {
    const get = vi.fn(async (since: number): Promise<FeedPage> => (since === 0 ? { events: [1, 2], cursor: 2, hasMore: true } : { events: [3], cursor: 3 }));
    expect(await readFeed(get)).toEqual([1, 2, 3]);
    expect(get.mock.calls.map(([n]) => n)).toEqual([0, 2]);
  });
  it("goes back from the head when the start is no longer held", async () => {
    const get = vi.fn(async (since: number): Promise<FeedPage> => (since < 4900 ? { events: [], cursor: 5000, resync: true } : { events: ["late"], cursor: 5000 }));
    expect(await readFeed(get)).toEqual(["late"]);
    expect(get.mock.calls.map(([n]) => n)).toEqual([0, 4000, 4800, 4960]);
  });
  it("has nothing from a Portal without one", async () => { expect(await readFeed(async () => null)).toEqual([]); });
});
